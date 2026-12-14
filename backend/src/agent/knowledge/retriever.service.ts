/**
 * KAP-1 — NestJS Knowledge Retriever Service.
 *
 * Wraps the pure logic in retriever-logic.ts with a Prisma database query.
 * The query uses PostgreSQL array overlap (&&) for tag matching, which is
 * backed by the GIN index created in the migration.
 */

import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../common/prisma/prisma.service';
import {
  tagsForIntent,
  selectBest,
  type RetrievalQuery,
  type RetrievedEntry,
  type KnowledgeEntry,
} from './retriever-logic';

@Injectable()
export class KnowledgeRetriever {
  private readonly logger = new Logger(KnowledgeRetriever.name);

  constructor(private readonly prisma: PrismaService) {}

  async retrieve(query: RetrievalQuery): Promise<RetrievedEntry[]> {
    const tags = tagsForIntent(query);
    if (tags.length === 0) return [];

    const limit = Math.min(query.limit ?? 3, 5);
    const language = query.language ?? 'fa';

    const rows = await this.prisma.$queryRaw<Array<Record<string, unknown>>>`
      SELECT id, category, title, summary, content, tags, language,
             source_type, source_ref, confidence, is_active,
             (SELECT count(*) FROM unnest(tags) t WHERE t = ANY(${tags}::text[])) as match_count
        FROM knowledge_entries
       WHERE is_active = true
         AND language = ${language}
         AND tags && ${tags}::text[]
       ORDER BY match_count DESC, confidence DESC
       LIMIT ${limit}
    `;

    if (rows.length === 0) {
      this.logger.debug(`no KB entries for tags: ${tags.join(', ')}`);
      return [];
    }

    return rows.map((row) => this.toRetrievedEntry(row));
  }

  /**
   * A pure version of retrieval for testing — takes a pre-fetched pool
   * and selects the best entries. Used by unit tests that don't have
   * a database.
   */
  static selectFromPool(pool: KnowledgeEntry[], query: RetrievalQuery): RetrievedEntry[] {
    const tags = tagsForIntent(query);
    const limit = Math.min(query.limit ?? 3, 5);
    return selectBest(pool, tags, limit);
  }

  private toRetrievedEntry(row: Record<string, unknown>): RetrievedEntry {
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
      match_count: Number(row.match_count ?? 0),
    };
  }
}
