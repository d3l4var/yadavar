import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../common/prisma/prisma.service';
import { AppError } from '../common/http/app-error';
import { AgentRunService } from './agent-run.service';
import { ToolRegistry } from './tool-registry';
import { ToolRouterService } from './tool-router.service';
import { ToolError, type ToolContext } from './tool-contract';
import type { WriteToolDefinition } from './agent-write-tools.service';

/**
 * A2 — proposals: the only door to a write.
 *
 * The flow is propose → decide → apply, and each step is a row transition:
 *
 *   * **propose** validates the input and scope (through the registry, so an
 *     unknown or read-only tool cannot be proposed) and stores the intent with a
 *     deadline. Nothing is written to the domain tables.
 *   * **approve** claims the row atomically (`updateMany` with `status = PENDING`
 *     and `expires_at > now`), then runs the tool with the proposal id as its
 *     authorization. Two concurrent approvals cannot both win, and an expired
 *     proposal cannot be revived by a slow click.
 *   * **reject** claims the same way and records the decision.
 *
 * Why the claim comes before the tool call: if the tool ran first and the claim
 * then failed, the user would see "already decided" on a change that did happen.
 * The reverse failure — claimed but the tool threw — is visible: the row goes to
 * APPROVED with an `error_code`, and the ledger has the failed call.
 */

export const PROPOSAL_TTL_MINUTES = 15;

export function isExpired(expiresAt: Date, now: Date): boolean {
  return expiresAt.getTime() <= now.getTime();
}

@Injectable()
export class AgentProposalsService {
  private readonly logger = new Logger(AgentProposalsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly registry: ToolRegistry,
    private readonly router: ToolRouterService,
    private readonly runs: AgentRunService,
  ) {}

  async propose(userId: string, scopes: string[], toolName: string, rawInput: unknown, version?: number) {
    const tool = this.registry.resolve(toolName, version) as WriteToolDefinition;

    if (tool.kind !== 'write') {
      throw new ToolError('INVALID_INPUT', `${tool.name} is a read tool; call it directly`, { tool: tool.name });
    }
    const missing = tool.scopes.filter((scope) => !scopes.includes(scope));
    if (missing.length) {
      throw new ToolError('SCOPE_DENIED', `Missing scope for ${tool.name}: ${missing.join(', ')}`, {
        tool: tool.name,
        missing,
      });
    }
    const parsed = tool.input.safeParse(rawInput ?? {});
    if (!parsed.success) {
      throw new ToolError('INVALID_INPUT', `Invalid input for ${tool.name}`, {
        tool: tool.name,
        issues: parsed.error.issues.map((issue) => ({ path: issue.path.join('.'), message: issue.message })),
      });
    }

    const now = new Date();
    const expiresAt = new Date(now.getTime() + PROPOSAL_TTL_MINUTES * 60_000);
    const summary = tool.summarize ? tool.summarize(parsed.data as Record<string, unknown>) : tool.description;

    const row = await this.prisma.agent_proposals.create({
      data: {
        user_id: userId,
        tool_name: tool.name,
        tool_version: tool.version,
        input: parsed.data as object,
        summary: summary.slice(0, 300),
        expires_at: expiresAt,
      },
      select: { id: true, tool_name: true, summary: true, status: true, created_at: true, expires_at: true },
    });

    return {
      id: row.id,
      tool: row.tool_name,
      summary: row.summary,
      status: row.status,
      created_at: row.created_at,
      expires_at: row.expires_at,
      /** Nothing has changed yet — say it, so the client cannot imply otherwise. */
      applied: false,
    };
  }

  async list(userId: string, status?: string) {
    const rows = await this.prisma.agent_proposals.findMany({
      where: { user_id: userId, ...(status ? { status: status as never } : {}) },
      orderBy: { created_at: 'desc' },
      take: 50,
    });
    const now = new Date();
    return rows.map((row) => ({
      id: row.id,
      tool: row.tool_name,
      summary: row.summary,
      status: row.status,
      expired: row.status === 'PENDING' && isExpired(row.expires_at, now),
      created_at: row.created_at,
      expires_at: row.expires_at,
      decided_at: row.decided_at,
      applied_at: row.applied_at,
      error_code: row.error_code,
    }));
  }

  async approve(userId: string, proposalId: string, scopes: string[]) {
    const now = new Date();
    const proposal = await this.prisma.agent_proposals.findFirst({
      where: { id: proposalId, user_id: userId },
    });
    // Someone else's proposal is a 404, so the response never confirms the id exists.
    if (!proposal) throw AppError.notFound('Proposal not found');

    if (proposal.status !== 'PENDING') {
      throw AppError.conflictTime(`Proposal is ${proposal.status.toLowerCase()}`, { status: proposal.status });
    }
    if (isExpired(proposal.expires_at, now)) {
      await this.prisma.agent_proposals.updateMany({
        where: { id: proposalId, status: 'PENDING' },
        data: { status: 'EXPIRED', decided_at: now },
      });
      throw AppError.conflictTime('Proposal expired', { status: 'EXPIRED' });
    }

    // Atomic claim: exactly one approval wins, and an expired row cannot be revived.
    const claimed = await this.prisma.agent_proposals.updateMany({
      where: { id: proposalId, user_id: userId, status: 'PENDING', expires_at: { gt: now } },
      data: { status: 'APPROVED', decided_at: now },
    });
    if (claimed.count === 0) {
      throw AppError.conflictTime('Proposal was already decided', { status: 'PENDING_MISS' });
    }

    const tool = this.registry.resolve(proposal.tool_name, proposal.tool_version);
    const ctx: ToolContext = await this.runs.begin(userId, scopes, undefined, `apply ${tool.name}`);

    try {
      const result = await this.router.invoke(tool.name, proposal.input, ctx, tool.version, { proposal_id: proposalId });
      await this.prisma.agent_proposals.update({
        where: { id: proposalId },
        data: { applied_at: new Date(), result: result.data as object, error_code: null },
      });
      await this.runs.finish(ctx.runId, 'COMPLETED');
      return { id: proposalId, status: 'APPROVED', applied: true, tool: tool.name, result: result.data, run_id: ctx.runId };
    } catch (error) {
      const code = error instanceof ToolError ? error.code : 'TOOL_FAILED';
      this.logger.warn(`proposal ${proposalId} approved but ${tool.name} failed: ${code}`);
      await this.prisma.agent_proposals.update({ where: { id: proposalId }, data: { error_code: code } });
      await this.runs.finish(ctx.runId, 'FAILED');
      throw error;
    }
  }

  async reject(userId: string, proposalId: string) {
    const now = new Date();
    const claimed = await this.prisma.agent_proposals.updateMany({
      where: { id: proposalId, user_id: userId, status: 'PENDING' },
      data: { status: 'REJECTED', decided_at: now },
    });
    if (claimed.count === 0) {
      const exists = await this.prisma.agent_proposals.findFirst({ where: { id: proposalId, user_id: userId }, select: { status: true } });
      if (!exists) throw AppError.notFound('Proposal not found');
      throw AppError.conflictTime(`Proposal is ${exists.status.toLowerCase()}`, { status: exists.status });
    }
    return { id: proposalId, status: 'REJECTED', applied: false };
  }
}