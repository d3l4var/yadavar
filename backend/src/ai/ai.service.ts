import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../common/prisma/prisma.service';
import { CryptoService } from '../common/crypto/crypto.service';
import { AppError } from '../common/http/app-error';
import { canProcess, denyMessage } from './privacy';
import { AI_MODULES, canUseModule, moduleDenyMessage, resolveModules, type AiModule } from './modules';
import { AiAuditService } from './audit.service';
import { LocalExtractiveProvider, type AiProvider, type AnalysisType } from './provider';
import { AiOrchestratorService } from './registry/orchestrator.service';
import { ModelCapabilityRegistryService } from './registry/registry.service';
import { dataClassForNote, type AiCapability } from './registry/resolver';

/**
 * P2.6 — the AI layer, on top of the three defences that already existed.
 *
 * Order matters and is the whole point: consent → privacy decision → read from
 * the `notes_ai_processable` view → provider. The database trigger stays as the
 * last line, so a future bug here cannot write analysis for a private note.
 */
@Injectable()
export class AiService {
  private readonly logger = new Logger(AiService.name);
  private readonly provider: AiProvider = new LocalExtractiveProvider();

  constructor(
    private readonly prisma: PrismaService,
    private readonly crypto: CryptoService,
    private readonly audit: AiAuditService,
    private readonly orchestrator: AiOrchestratorService,
    private readonly registry: ModelCapabilityRegistryService,
  ) {}

  /** Consent lives in `users.preferences.ai`; absent means off. */
  async settings(userId: string) {
    const user = await this.prisma.users.findUnique({ where: { id: userId }, select: { preferences: true } });
    if (!user) throw AppError.notFound('User', userId);
    const ai = ((user.preferences as Record<string, unknown> | null)?.ai ?? {}) as {
      enabled?: boolean;
      proactive?: boolean;
      updated_at?: string;
    };
    // PS1 — the settings view reports what the registry would actually pick, so
    // "which model sees my notes?" is answered by the catalogue and not by a
    // constant in this file. An empty catalogue falls back to the built-in name.
    const selected = await this.describeSelection();
    return {
      enabled: ai.enabled === true,
      // A3.1 — its own switch: "may the app nudge me without being asked?" is
      // a different question from "may AI read my notes?". Default off.
      proactive: ai.proactive === true,
      // P3.3 — one switch per module, resolved over the defaults so the client
      // never has to know which keys exist.
      modules: resolveModules(ai),
      provider: selected.provider,
      model: selected.model,
      updated_at: ai.updated_at ?? null,
    };
  }

  /**
   * `jsonb_set` instead of read-modify-write: a concurrent profile save must not
   * resurrect an old consent value.
   */
  async setSettings(userId: string, enabled: boolean) {
    const now = new Date().toISOString();
    // Merge into the existing `ai` object instead of replacing it: replacing
    // wiped `modules` (P3.3) and `proactive` (A3.1) whenever the master switch
    // was saved.
    await this.prisma.$executeRaw`
      UPDATE users
         SET preferences = jsonb_set(
               coalesce(preferences, '{}'::jsonb),
               '{ai}',
               coalesce(preferences -> 'ai', '{}'::jsonb) || jsonb_build_object('enabled', ${enabled}::boolean, 'updated_at', ${now}::text),
               true
             ),
             updated_at = now()
       WHERE id = ${userId}::uuid`;
    return this.settings(userId);
  }

  /**
   * A3.1 — proactive suggestions consent. `jsonb_set` on the single key so it
   * cannot clobber `enabled`/`modules` written by a concurrent save.
   */
  async setProactive(userId: string, proactive: boolean) {
    // `ai` may not exist yet; jsonb_set cannot create intermediate keys, so
    // merge into coalesce(preferences -> 'ai', '{}') as setSettings does.
    await this.prisma.$executeRaw`
      UPDATE users
         SET preferences = jsonb_set(
               coalesce(preferences, '{}'::jsonb),
               '{ai}',
               coalesce(preferences -> 'ai', '{}'::jsonb) || jsonb_build_object('proactive', ${proactive}::boolean),
               true
             ),
             updated_at = now()
       WHERE id = ${userId}::uuid`;
    return this.settings(userId);
  }

  /**
   * P3.3 — turn one module on or off. `jsonb_set` on the single key, so two
   * toggles saved at once cannot overwrite each other.
   */
  async setModule(userId: string, module: AiModule, enabled: boolean) {
    if (!AI_MODULES.includes(module)) throw AppError.validation(`Unknown AI module: ${module}`);
    await this.prisma.$executeRaw`
      UPDATE users
         SET preferences = jsonb_set(
               jsonb_set(
                 coalesce(preferences, '{}'::jsonb),
                 '{ai,modules}',
                 coalesce(preferences -> 'ai' -> 'modules', '{}'::jsonb),
                 true
               ),
               ARRAY['ai','modules', ${module}],
               ${JSON.stringify(enabled)}::jsonb,
               true
             ),
             updated_at = now()
       WHERE id = ${userId}::uuid`;
    return this.settings(userId);
  }

  /**
   * P3.3 — the privacy dashboard: what the AI can see, what it has done, and what
   * it was refused. Every number here is counted from the database rather than
   * remembered in memory, so it cannot drift from the audit trail.
   */
  async privacyDashboard(userId: string) {
    const settings = await this.settings(userId);
    const [notes, audit, denials] = await Promise.all([
      this.prisma.notes.groupBy({
        by: ['privacy_level'],
        where: { user_id: userId, archived_at: null },
        _count: { _all: true },
      }),
      this.prisma.ai_audit_log.groupBy({
        by: ['action'],
        where: { user_id: userId, timestamp: { gte: new Date(Date.now() - 30 * 24 * 3600 * 1000) } },
        _count: { _all: true },
      }),
      this.prisma.ai_audit_log.findMany({
        where: { user_id: userId, action: 'DENIED' },
        orderBy: { timestamp: 'desc' },
        take: 5,
        select: { timestamp: true, target_entity: true, reason: true, metadata: true },
      }),
    ]);

    const byLevel = (level: string) => notes.find((row) => row.privacy_level === level)?._count?._all ?? 0;
    const byAction = (action: string) => audit.find((row) => row.action === action)?._count?._all ?? 0;

    return {
      ai: { enabled: settings.enabled, modules: settings.modules, provider: settings.provider, model: settings.model },
      notes: {
        total: notes.reduce((sum, row) => sum + (row._count?._all ?? 0), 0),
        private: byLevel('PRIVATE'),
        standard: byLevel('STANDARD'),
        public: byLevel('PUBLIC'),
      },
      audit_30d: {
        reads: byAction('READ'),
        writes: byAction('WRITE'),
        denials: byAction('DENIED'),
      },
      recent_denials: denials.map((row) => ({
        at: row.timestamp,
        target: row.target_entity,
        reason: row.reason,
        code: (row.metadata as { reason_code?: string } | null)?.reason_code ?? null,
      })),
    };
  }

  async analyze(userId: string, noteId: string, type: AnalysisType = 'SUMMARY') {
    const consent = await this.settings(userId);
    const note = await this.prisma.notes.findFirst({
      where: { id: noteId, user_id: userId },
      select: { id: true, privacy_level: true, ai_analysis_enabled: true, archived_at: true },
    });
    // A note that belongs to someone else is a 404, never a policy answer: the
    // response must not reveal that the id exists.
    if (!note) throw AppError.notFound('Note', noteId);

    const decision = canProcess(note, { enabled: consent.enabled });
    if (!decision.allowed) {
      // A refusal is the most important thing to record: it is the proof that the
      // gate ran, and the user can see it in their own trail.
      await this.audit.record({
        user_id: userId,
        actor_type: 'AI_ENHANCEMENT',
        action: 'DENIED',
        target_entity: 'notes',
        target_id: noteId,
        privacy_level: note.privacy_level as 'PUBLIC' | 'STANDARD' | 'PRIVATE',
        reason: denyMessage(decision.reason),
        metadata: { reason_code: decision.reason, analysis_type: type },
      });
      throw AppError.privacy(denyMessage(decision.reason), { reason: decision.reason, note_id: noteId });
    }

    const user = await this.prisma.users.findUnique({ where: { id: userId }, select: { preferences: true } });
    // P3.3 — per-module switch. It runs *after* the note-level gate so the reason
    // the user sees is the strongest one (consent, privacy) rather than the
    // narrowest (one module).
    const prefs = ((user?.preferences as Record<string, unknown> | null)?.ai ?? null) as Parameters<typeof canUseModule>[0];
    const moduleDecision = canUseModule(prefs, 'NOTES_ANALYSIS');
    if (!moduleDecision.allowed) {
      await this.audit.record({
        user_id: userId,
        actor_type: 'AI_ENHANCEMENT',
        action: 'DENIED',
        target_entity: 'notes',
        target_id: noteId,
        privacy_level: note.privacy_level as 'PUBLIC' | 'STANDARD' | 'PRIVATE',
        reason: moduleDenyMessage('NOTES_ANALYSIS'),
        metadata: { reason_code: 'MODULE_DISABLED', module: 'NOTES_ANALYSIS', analysis_type: type },
      });
      throw AppError.privacy(moduleDenyMessage('NOTES_ANALYSIS'), { reason: 'MODULE_DISABLED', module: 'NOTES_ANALYSIS' });
    }

    // Defence in depth: the text is read from the view, so even if the decision
    // above were wrong the row would not come back.
    const rows = await this.prisma.$queryRaw<Array<{ content: string; title: string | null }>>(Prisma.sql`
      SELECT content, title
        FROM notes_ai_processable
       WHERE id = ${noteId}::uuid
         AND user_id = ${userId}::uuid`);
    const row = rows[0];
    if (!row || this.crypto.isEncrypted(row.content)) {
      throw AppError.privacy(denyMessage('NOTE_PRIVATE'), { reason: 'NOTE_PRIVATE', note_id: noteId });
    }

    await this.audit.record({
      user_id: userId,
      actor_type: 'AI_ENHANCEMENT',
      action: 'READ',
      target_entity: 'notes',
      target_id: noteId,
      privacy_level: note.privacy_level as 'PUBLIC' | 'STANDARD' | 'PRIVATE',
      autonomy_level: 'NA',
      reason: `analysis ${type} by ${this.provider.name}`,
      metadata: { analysis_type: type, provider: this.provider.name },
    });

    const invocation = await this.invoke(userId, type, note.privacy_level, row.content, row.title);
    const saved = await this.prisma.note_ai_analysis.create({
      data: {
        note_id: noteId,
        analysis_type: type,
        result: invocation.result as Prisma.InputJsonValue,
        confidence: invocation.confidence,
      },
    });

    return {
      analysis_id: saved.id,
      analysis_type: type,
      result: invocation.result,
      confidence: invocation.confidence,
      provider: invocation.provider,
      model: invocation.model,
      created_at: saved.created_at,
    };
  }

  /**
   * PS1 — the single call site. The capability and the data class are the whole
   * input: which model answers, whether it may leave the machine and what it
   * costs are the registry's business, not this service's.
   */
  private async invoke(
    userId: string,
    type: AnalysisType,
    privacyLevel: string,
    text: string,
    title: string | null,
  ): Promise<{ result: Record<string, unknown>; confidence: number; provider: string; model: string }> {
    try {
      const run = await this.orchestrator.run(userId, {
        capability: type as AiCapability,
        data_class: dataClassForNote(privacyLevel),
        input: { text, title },
      });
      return { result: run.output, confidence: run.confidence, provider: run.provider_code, model: run.model_code };
    } catch (error) {
      // A catalogue that cannot answer at all (database not migrated yet, no
      // plan configured) must not take the feature down. The built-in provider
      // is the same code the local adapter wraps, so the fallback is behaviour-
      // preserving — and it is logged, because it means the registry is broken.
      //
      // The fallback is deliberately narrow: a model that *was* selected and
      // then failed (no adapter, provider error, timeout) must surface, not be
      // silently replaced by a different model. Found by the entitlement probe,
      // which turned a 503 into a 201 from the wrong model.
      const registryUnavailable =
        error instanceof AppError &&
        error.code === 'MODEL_UNAVAILABLE' &&
        ['NO_CAPABLE_MODEL', 'NO_PLAN'].includes(String((error.details ?? {}).reason));
      if (registryUnavailable) {
        this.logger.warn(`model registry unavailable (${JSON.stringify(error.details)}); using the built-in provider`);
        const output = this.provider.analyze({ text, title, type });
        return { result: output.result, confidence: output.confidence, provider: this.provider.name, model: 'builtin' };
      }
      throw error;
    }
  }

  /** The model the registry would pick for a summary — used by the settings view. */
  private async describeSelection(): Promise<{ provider: string; model: string }> {
    try {
      const [chosen] = await this.registry.candidatesFor('SUMMARY', 'PUBLIC');
      if (chosen) return { provider: chosen.provider_code, model: chosen.model_code };
    } catch {
      // An unreadable catalogue is not an error for a settings read.
    }
    return { provider: this.provider.name, model: 'builtin' };
  }

  async listAnalysis(userId: string, noteId: string) {
    const note = await this.prisma.notes.findFirst({ where: { id: noteId, user_id: userId }, select: { id: true } });
    if (!note) throw AppError.notFound('Note', noteId);
    return this.prisma.note_ai_analysis.findMany({
      where: { note_id: noteId },
      orderBy: { created_at: 'desc' },
      select: { id: true, analysis_type: true, result: true, confidence: true, created_at: true },
    });
  }

  /** The right to be forgotten, without deleting the note. */
  async purge(userId: string, noteId: string) {
    const note = await this.prisma.notes.findFirst({ where: { id: noteId, user_id: userId }, select: { id: true } });
    if (!note) throw AppError.notFound('Note', noteId);
    const { count } = await this.prisma.note_ai_analysis.deleteMany({ where: { note_id: noteId } });
    return { deleted: count };
  }
}