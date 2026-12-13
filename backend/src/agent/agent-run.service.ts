import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { PrismaService } from '../common/prisma/prisma.service';
import { digest, ToolError, type ToolContext, type ToolDefinition } from './tool-contract';

/**
 * The run ledger — A0.
 *
 * A run groups the calls made for one agent turn; a call row records what was
 * asked, what came back (as a digest), how long it took, and whether policy let it
 * happen. Refusals are recorded too: a ledger of successes cannot distinguish
 * "nothing happened" from "the router said no".
 *
 * Writes are fire-and-forget by design. An agent turn must not fail because the
 * ledger is slow, and the audit trail already carries the security-relevant facts;
 * this table answers "what did the agent do", not "was it allowed".
 */
@Injectable()
export class AgentRunService {
  constructor(private readonly prisma: PrismaService) {}

  async start(userId: string, correlationId: string, intent?: string): Promise<string> {
    const run = await this.prisma.agent_runs.create({
      data: { user_id: userId, correlation_id: correlationId, intent: intent?.slice(0, 200) ?? null },
      select: { id: true },
    });
    return run.id;
  }

  async finish(runId: string, status: 'COMPLETED' | 'FAILED'): Promise<void> {
    await this.prisma.agent_runs
      .update({ where: { id: runId }, data: { status, finished_at: new Date() } })
      .catch(() => undefined);
  }

  async recordCall(input: {
    runId: string;
    tool: ToolDefinition;
    status: 'OK' | 'DENIED' | 'FAILED';
    input?: unknown;
    output?: unknown;
    errorCode?: string;
    durationMs: number;
  }): Promise<string> {
    const id = randomUUID();
    await this.prisma.agent_tool_calls
      .create({
        data: {
          id,
          run_id: input.runId,
          tool_name: input.tool.name,
          tool_version: input.tool.version,
          kind: input.tool.kind,
          input_digest: input.input === undefined ? null : digest(input.input),
          output_digest: input.output === undefined ? null : digest(input.output),
          status: input.status,
          error_code: input.errorCode ?? null,
          duration_ms: Math.max(0, Math.round(input.durationMs)),
        },
      })
      .catch(() => undefined);
    return id;
  }

  /** The user's own trail: runs with their calls, newest first. */
  async listRuns(userId: string, limit = 20) {
    const runs = await this.prisma.agent_runs.findMany({
      where: { user_id: userId },
      orderBy: { started_at: 'desc' },
      take: Math.min(Math.max(limit, 1), 100),
      include: {
        agent_tool_calls: {
          orderBy: { created_at: 'asc' },
          select: { tool_name: true, tool_version: true, kind: true, status: true, error_code: true, duration_ms: true, created_at: true },
        },
      },
    });
    return runs.map((run) => ({
      run_id: run.id,
      correlation_id: run.correlation_id,
      intent: run.intent,
      status: run.status,
      started_at: run.started_at,
      finished_at: run.finished_at,
      calls: run.agent_tool_calls,
    }));
  }

  /** Convenience for the router: start a run and hand back the context. */
  async begin(userId: string, scopes: string[], correlationId?: string, intent?: string): Promise<ToolContext> {
    const correlation = correlationId ?? randomUUID();
    const runId = await this.start(userId, correlation, intent);
    return { userId, scopes, runId, correlationId: correlation };
  }

  /** A tool that fails must not leave a run RUNNING forever. */
  static isToolError(error: unknown): error is ToolError {
    return error instanceof ToolError;
  }
}
