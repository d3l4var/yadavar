import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../common/prisma/prisma.service';
import { CryptoService } from '../common/crypto/crypto.service';
import { AppError } from '../common/http/app-error';
import { canProcess, denyMessage } from './privacy';
import { AiAuditService } from './audit.service';
import { LocalExtractiveProvider, type AiProvider, type AnalysisType } from './provider';

/**
 * P2.6 — the AI layer, on top of the three defences that already existed.
 *
 * Order matters and is the whole point: consent → privacy decision → read from
 * the `notes_ai_processable` view → provider. The database trigger stays as the
 * last line, so a future bug here cannot write analysis for a private note.
 */
@Injectable()
export class AiService {
  private readonly provider: AiProvider = new LocalExtractiveProvider();

  constructor(
    private readonly prisma: PrismaService,
    private readonly crypto: CryptoService,
    private readonly audit: AiAuditService,
  ) {}

  /** Consent lives in `users.preferences.ai`; absent means off. */
  async settings(userId: string) {
    const user = await this.prisma.users.findUnique({ where: { id: userId }, select: { preferences: true } });
    if (!user) throw AppError.notFound('User', userId);
    const ai = ((user.preferences as Record<string, unknown> | null)?.ai ?? {}) as { enabled?: boolean; updated_at?: string };
    return {
      enabled: ai.enabled === true,
      provider: this.provider.name,
      updated_at: ai.updated_at ?? null,
    };
  }

  /**
   * `jsonb_set` instead of read-modify-write: a concurrent profile save must not
   * resurrect an old consent value.
   */
  async setSettings(userId: string, enabled: boolean) {
    const value = { enabled, updated_at: new Date().toISOString() };
    await this.prisma.$executeRaw`
      UPDATE users
         SET preferences = jsonb_set(coalesce(preferences, '{}'::jsonb), '{ai}', ${JSON.stringify(value)}::jsonb, true),
             updated_at = now()
       WHERE id = ${userId}::uuid`;
    return this.settings(userId);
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

    const output = this.provider.analyze({ text: row.content, title: row.title, type });
    const saved = await this.prisma.note_ai_analysis.create({
      data: {
        note_id: noteId,
        analysis_type: type,
        result: output.result as Prisma.InputJsonValue,
        confidence: output.confidence,
      },
    });

    return {
      analysis_id: saved.id,
      analysis_type: type,
      result: output.result,
      confidence: output.confidence,
      provider: this.provider.name,
      created_at: saved.created_at,
    };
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
