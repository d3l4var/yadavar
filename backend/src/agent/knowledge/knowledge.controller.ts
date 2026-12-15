/**
 * KAP-2 — Knowledge Base admin controller.
 *
 * Reads (GET) are open to any authenticated user: the retriever and a curious
 * user should be able to see what the assistant knows.
 *
 * Writes (POST, PATCH, DELETE) are admin-only — the service checks
 * KNOWLEDGE_ADMIN_EMAILS before any mutation. This is the same pattern
 * RANKING_ADMIN_EMAILS uses for ranking weights.
 */

import { Body, Controller, Delete, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { z } from 'zod';
import { AuthUser, CurrentUser } from '../../common/auth/current-user.decorator';
import { ZodValidationPipe } from '../../common/http/zod.pipe';
import { scaled } from '../../common/http/throttle';
import { KnowledgeService } from './knowledge.service';
import { KnowledgeRetriever } from './retriever.service';
import { KnowledgeUsageService } from './knowledge-usage.service';

const CreateSchema = z.object({
  category: z.enum(['adhd_research', 'planning_method', 'counsel_pattern', 'task_decomposition', 'time_management', 'behavioral_nudge']),
  title: z.string().trim().min(1).max(200),
  summary: z.string().trim().min(1).max(500),
  content: z.string().trim().min(1),
  tags: z.array(z.string().min(1).max(50)).min(1).max(20),
  language: z.enum(['fa', 'en']).optional(),
  source_type: z.enum(['scientific_paper', 'clinical_guideline', 'product_research', 'expert_input']),
  source_ref: z.string().max(500).optional(),
  confidence: z.number().min(0).max(1).optional(),
});

const UpdateSchema = z.object({
  category: z.enum(['adhd_research', 'planning_method', 'counsel_pattern', 'task_decomposition', 'time_management', 'behavioral_nudge']).optional(),
  title: z.string().trim().min(1).max(200).optional(),
  summary: z.string().trim().min(1).max(500).optional(),
  content: z.string().trim().min(1).optional(),
  tags: z.array(z.string().min(1).max(50)).min(1).max(20).optional(),
  language: z.enum(['fa', 'en']).optional(),
  source_type: z.enum(['scientific_paper', 'clinical_guideline', 'product_research', 'expert_input']).optional(),
  source_ref: z.string().max(500).nullable().optional(),
  confidence: z.number().min(0).max(1).optional(),
});

@Controller('knowledge')
@Throttle({ minute: { limit: scaled(60), ttl: 60_000 }, hour: { limit: scaled(2_000), ttl: 3_600_000 } })
export class KnowledgeController {
  constructor(
    private readonly service: KnowledgeService,
    private readonly retriever: KnowledgeRetriever,
    private readonly usage: KnowledgeUsageService,
  ) {}

  /**
   * KAP-8 — the transparency panel's data: what the assistant knows, and how often it
   * was used for *this* user. Read-only, no admin needed: the corpus is public knowledge
   * and the usage counts are the user's own.
   */
  @Get('transparency')
  async transparency(@CurrentUser() user: AuthUser) {
    const [corpus, usage] = await Promise.all([this.service.corpusStats(), this.usage.summary(user.userId, 30)]);
    return {
      corpus,
      usage,
      /** Said here too, so the panel does not have to join two endpoints to be honest. */
      sent: {
        counsel: 'the question you typed',
        explain: 'reason codes, component values, free capacity',
        breakdown: 'the task’s shape (duration, priority, energy, age) — never its title',
        retrieval: 'nothing: embeddings are computed on this server',
      },
    };
  }

  /** List entries — open to any authenticated user. */
  @Get('entries')
  async list(
    @Query('category') category?: string,
    @Query('tags') tags?: string,
    @Query('language') language?: string,
    @Query('active') active?: string,
    @Query('limit') limit?: string,
    @Query('offset') offset?: string,
  ) {
    return this.service.list({
      ...(category ? { category } : {}),
      ...(tags ? { tags: tags.split(',').map((t) => t.trim()).filter(Boolean) } : {}),
      ...(language ? { language } : {}),
      ...(active !== undefined ? { is_active: active === 'true' } : {}),
      ...(limit ? { limit: Number(limit) } : {}),
      ...(offset ? { offset: Number(offset) } : {}),
    });
  }

  /** Get one entry — open to any authenticated user. */
  @Get('entries/:id')
  async getById(@Param('id') id: string) {
    return this.service.getById(id);
  }

  /** Create — admin only. */
  @Post('entries')
  async create(
    @CurrentUser() user: AuthUser,
    @Body(new ZodValidationPipe(CreateSchema)) body: z.infer<typeof CreateSchema>,
  ) {
    return this.service.create(user.email, body);
  }

  /** Update — admin only. Version increments automatically. */
  @Patch('entries/:id')
  async update(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(UpdateSchema)) body: z.infer<typeof UpdateSchema>,
  ) {
    return this.service.update(user.email, id, body);
  }

  /** Soft delete — admin only. Row stays for audit. */
  @Delete('entries/:id')
  async deactivate(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.service.deactivate(user.email, id);
  }

  /**
   * KAP-9 — backfill the vectors for entries that have none.
   *
   * Operator-only, idempotent, and bounded: it embeds what is missing and reports the
   * count. Run it after a seed, or after adding entries by hand. The model is local, so
   * this is the one place that pays the ~26s cold load.
   */
  @Post('embeddings/backfill')
  async backfillEmbeddings(@CurrentUser() user: AuthUser, @Query('limit') limit?: string) {
    this.service.assertKnowledgeAdmin(user.email);
    const bounded = Math.min(Math.max(Number(limit ?? 200) || 200, 1), 500);
    return this.retriever.backfillEmbeddings(bounded);
  }

  /** Mark as reviewed — admin only. Sets reviewed_at. */
  @Post('entries/:id/review')
  async markReviewed(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.service.markReviewed(user.email, id);
  }
}
