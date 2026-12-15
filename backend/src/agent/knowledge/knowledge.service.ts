/**
 * KAP-2 — Knowledge Base CRUD service.
 *
 * Admin-only: every write goes through assertKnowledgeAdmin(), which checks
 * KNOWLEDGE_ADMIN_EMAILS — the same env-driven allowlist pattern RANKING_ADMIN_EMAILS
 * uses. With the env unset, the endpoint refuses everyone and the KB stays at
 * the seeded version.
 *
 * Reads (list, getById) are open to any authenticated user: the retriever (KAP-1)
 * needs to query entries, and a curious user should be able to see what the
 * assistant knows. Writes are operator-only because KB entries are product-wide.
 */

import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../common/prisma/prisma.service';
import { AppError } from '../../common/http/app-error';

export interface KnowledgeEntry {
  id: string;
  category: string;
  title: string;
  summary: string;
  content: string;
  tags: string[];
  language: string;
  source_type: string;
  source_ref: string | null;
  confidence: number;
  is_active: boolean;
  version: number;
  created_at: Date;
  updated_at: Date;
  reviewed_at: Date | null;
}

export interface CreateEntryInput {
  category: string;
  title: string;
  summary: string;
  content: string;
  tags: string[];
  language?: string;
  source_type: string;
  source_ref?: string | null;
  confidence?: number;
}

export interface ListEntriesFilter {
  category?: string;
  tags?: string[];
  language?: string;
  is_active?: boolean;
  limit?: number;
  offset?: number;
}

const VALID_CATEGORIES = [
  'adhd_research',
  'planning_method',
  'counsel_pattern',
  'task_decomposition',
  'time_management',
  'behavioral_nudge',
] as const;

const VALID_SOURCE_TYPES = [
  'scientific_paper',
  'clinical_guideline',
  'product_research',
  'expert_input',
] as const;

@Injectable()
export class KnowledgeService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Admin allowlist — same pattern as RANKING_ADMIN_EMAILS.
   * With KNOWLEDGE_ADMIN_EMAILS unset, everyone is refused and the KB is read-only.
   */
  assertKnowledgeAdmin(email: string): void {
    const allowlist = (process.env.KNOWLEDGE_ADMIN_EMAILS ?? '')
      .split(',')
      .map((entry) => entry.trim().toLowerCase())
      .filter(Boolean);
    if (!allowlist.includes(email.toLowerCase())) {
      throw AppError.forbidden('Managing knowledge entries requires operator access');
    }
  }

  /**
   * KAP-8 — what the assistant knows, counted rather than claimed.
   *
   * The AI page already says which model answers; this says what it answers *from*:
   * how many entries, in which categories, and how many of them can be searched
   * semantically. Numbers the server computes beat a sentence the UI asserts.
   */
  async corpusStats(): Promise<{
    total: number;
    by_category: Array<{ category: string; count: number }>;
    embedded: number;
    embedding_model: string | null;
  }> {
    const [grouped, embedded] = await Promise.all([
      this.prisma.knowledge_entries.groupBy({
        by: ['category'],
        where: { is_active: true },
        _count: { _all: true },
      }),
      this.prisma.knowledge_entries.count({ where: { is_active: true, embedding: { isEmpty: false } } }),
    ]);

    const by_category = grouped
      .map((row) => ({ category: row.category, count: row._count._all }))
      .sort((a, b) => b.count - a.count);

    return {
      total: by_category.reduce((sum, row) => sum + row.count, 0),
      by_category,
      embedded,
      embedding_model: embedded > 0 ? 'Xenova/all-MiniLM-L6-v2' : null,
    };
  }

  async create(email: string, input: CreateEntryInput): Promise<KnowledgeEntry> {
    this.assertKnowledgeAdmin(email);
    this.validateCategory(input.category);
    this.validateSourceType(input.source_type);
    const confidence = input.confidence ?? 0.5;
    if (confidence < 0 || confidence > 1) {
      throw AppError.validation('confidence must be between 0 and 1');
    }

    const row = await this.prisma.knowledge_entries.create({
      data: {
        category: input.category,
        title: input.title.trim().slice(0, 200),
        summary: input.summary.trim().slice(0, 500),
        content: input.content.trim(),
        tags: input.tags,
        language: input.language ?? 'fa',
        source_type: input.source_type,
        source_ref: input.source_ref ?? null,
        confidence,
      },
    });
    return this.toEntry(row);
  }

  async list(filter: ListEntriesFilter): Promise<{ entries: KnowledgeEntry[]; total: number }> {
    const limit = Math.min(filter.limit ?? 50, 100);
    const offset = filter.offset ?? 0;

    const where: Record<string, unknown> = {};
    if (filter.category) where.category = filter.category;
    if (filter.language) where.language = filter.language;
    if (filter.is_active !== undefined) where.is_active = filter.is_active;
    if (filter.tags && filter.tags.length > 0) {
      where.tags = { hasSome: filter.tags };
    }

    const [rows, total] = await Promise.all([
      this.prisma.knowledge_entries.findMany({
        where,
        orderBy: { confidence: 'desc' },
        take: limit,
        skip: offset,
      }),
      this.prisma.knowledge_entries.count({ where }),
    ]);

    return { entries: rows.map((row) => this.toEntry(row)), total };
  }

  async getById(id: string): Promise<KnowledgeEntry> {
    const row = await this.prisma.knowledge_entries.findUnique({ where: { id } });
    if (!row) throw AppError.notFound('KnowledgeEntry', id);
    return this.toEntry(row);
  }

  async update(email: string, id: string, patch: Partial<CreateEntryInput>): Promise<KnowledgeEntry> {
    this.assertKnowledgeAdmin(email);
    // getById throws NOT_FOUND if the row is missing — don't leak existence.
    const existing = await this.getById(id);
    if (patch.category) this.validateCategory(patch.category);
    if (patch.source_type) this.validateSourceType(patch.source_type);
    if (patch.confidence !== undefined && (patch.confidence < 0 || patch.confidence > 1)) {
      throw AppError.validation('confidence must be between 0 and 1');
    }

    const row = await this.prisma.knowledge_entries.update({
      where: { id },
      data: {
        ...(patch.category ? { category: patch.category } : {}),
        ...(patch.title ? { title: patch.title.trim().slice(0, 200) } : {}),
        ...(patch.summary ? { summary: patch.summary.trim().slice(0, 500) } : {}),
        ...(patch.content ? { content: patch.content.trim() } : {}),
        ...(patch.tags ? { tags: patch.tags } : {}),
        ...(patch.language ? { language: patch.language } : {}),
        ...(patch.source_type ? { source_type: patch.source_type } : {}),
        ...(patch.source_ref !== undefined ? { source_ref: patch.source_ref } : {}),
        ...(patch.confidence !== undefined ? { confidence: patch.confidence } : {}),
        version: existing.version + 1,
      },
    });
    return this.toEntry(row);
  }

  /** Soft delete: is_active = false, row stays for audit. */
  async deactivate(email: string, id: string): Promise<KnowledgeEntry> {
    this.assertKnowledgeAdmin(email);
    await this.getById(id); // existence check
    const row = await this.prisma.knowledge_entries.update({
      where: { id },
      data: { is_active: false },
    });
    return this.toEntry(row);
  }

  async markReviewed(email: string, id: string): Promise<KnowledgeEntry> {
    this.assertKnowledgeAdmin(email);
    await this.getById(id);
    const row = await this.prisma.knowledge_entries.update({
      where: { id },
      data: { reviewed_at: new Date() },
    });
    return this.toEntry(row);
  }

  private validateCategory(category: string): void {
    if (!VALID_CATEGORIES.includes(category as (typeof VALID_CATEGORIES)[number])) {
      throw AppError.validation(`Unknown category: ${category}. Valid: ${VALID_CATEGORIES.join(', ')}`);
    }
  }

  private validateSourceType(type: string): void {
    if (!VALID_SOURCE_TYPES.includes(type as (typeof VALID_SOURCE_TYPES)[number])) {
      throw AppError.validation(`Unknown source_type: ${type}. Valid: ${VALID_SOURCE_TYPES.join(', ')}`);
    }
  }

  private toEntry(row: Record<string, unknown>): KnowledgeEntry {
    return {
      id: String(row.id),
      category: String(row.category),
      title: String(row.title),
      summary: String(row.summary),
      content: String(row.content),
      tags: (row.tags as string[]) ?? [],
      language: String(row.language),
      source_type: String(row.source_type),
      source_ref: (row.source_ref as string | null) ?? null,
      confidence: Number(row.confidence),
      is_active: Boolean(row.is_active),
      version: Number(row.version),
      created_at: new Date(row.created_at as string),
      updated_at: new Date(row.updated_at as string),
      reviewed_at: row.reviewed_at ? new Date(row.reviewed_at as string) : null,
    };
  }
}
