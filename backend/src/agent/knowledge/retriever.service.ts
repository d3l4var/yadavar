/**
 * KAP-1 + KAP-9 — NestJS Knowledge Retriever Service.
 *
 * Two paths, one contract:
 *
 *   * **semantic** (KAP-9) — when the caller passes the user's sentence and the corpus
 *     has vectors, entries are ranked by cosine similarity blended with tag overlap.
 *     The embedding is computed in this process; the sentence never leaves it.
 *   * **tag** — the original path, and the fallback whenever a vector is missing, the
 *     model failed to load, or the caller has no sentence to search with (an explanation
 *     query is a list of reason codes, not prose).
 *
 * The fallback is not a degraded mode to apologise for: with a curated corpus, tags are
 * precise, and the semantic path exists to catch the entries the tags miss.
 */

import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../common/prisma/prisma.service';
import { EmbeddingService, cosine, embeddingText, EMBEDDING_MODEL } from './embedding.service';
import {
  tagsForIntent,
  selectBest,
  rankHybrid,
  type RetrievalQuery,
  type RetrievedEntry,
  type KnowledgeEntry,
} from './retriever-logic';

/** How many rows the semantic path is willing to score in the process. */
const SEMANTIC_POOL = 500;

@Injectable()
export class KnowledgeRetriever {
  private readonly logger = new Logger(KnowledgeRetriever.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly embeddings: EmbeddingService,
  ) {}

  async retrieve(query: RetrievalQuery): Promise<RetrievedEntry[]> {
    const tags = tagsForIntent(query);
    const limit = Math.min(query.limit ?? 3, 5);
    const language = query.language ?? 'fa';

    if (query.text && this.embeddings.available) {
      const semantic = await this.semantic(query.text, tags, language, limit);
      if (semantic.length > 0) return semantic;
    }

    if (tags.length === 0) return [];
    return this.byTags(tags, language, limit);
  }

  /**
   * The semantic path. Returns [] — not an error — when there is nothing to compare, so
   * the caller falls through to tags.
   */
  private async semantic(text: string, tags: string[], language: string, limit: number): Promise<RetrievedEntry[]> {
    try {
      const queryVector = await this.embeddings.embed(text);
      if (!queryVector) return [];

      const rows = await this.prisma.knowledge_entries.findMany({
        where: { is_active: true, language, embedding: { isEmpty: false } },
        take: SEMANTIC_POOL,
        orderBy: { confidence: 'desc' },
      });
      if (rows.length === 0) return [];

      const pool = rows.map((row) => ({ ...this.toRetrievedEntry({ ...row, match_count: 0 }), embedding: row.embedding ?? null }));
      return rankHybrid(pool, tags, queryVector, limit, cosine);
    } catch (error) {
      this.logger.debug(`semantic retrieval failed, using tags: ${(error as Error).message}`);
      return [];
    }
  }

  private async byTags(tags: string[], language: string, limit: number): Promise<RetrievedEntry[]> {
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
   * Backfills vectors for entries that have none.
   *
   * Idempotent and bounded: it embeds what is missing and reports what it did, so an
   * operator can run it after a seed without wondering whether it re-did everything.
   * It stops at the first failure rather than spinning through the list.
   */
  async backfillEmbeddings(
    limit = 200,
  ): Promise<{ embedded: number; skipped: number; model: string | null; warming?: boolean }> {
    // The model takes ~26s to load and the API caps a request at 10s, so a backfill that
    // arrives before it is ready says so rather than timing out with nothing to show.
    if (!this.embeddings.ready) {
      const pending = await this.prisma.knowledge_entries.count({ where: { is_active: true, embedding: { isEmpty: true } } });
      return { embedded: 0, skipped: pending, model: null, warming: true };
    }

    const rows = await this.prisma.knowledge_entries.findMany({
      where: { is_active: true, embedding: { isEmpty: true } },
      take: limit,
      select: { id: true, title: true, summary: true, content: true },
    });
    if (rows.length === 0) return { embedded: 0, skipped: 0, model: null };

    let embedded = 0;
    for (const row of rows) {
      const vector = await this.embeddings.embed(embeddingText(row));
      if (!vector) break; // the model is unavailable; stop rather than spin
      await this.prisma.knowledge_entries.update({
        where: { id: row.id },
        data: { embedding: vector, embedding_model: EMBEDDING_MODEL, embedded_at: new Date() },
      });
      embedded += 1;
    }
    this.logger.log(`embedded ${embedded}/${rows.length} knowledge entries`);
    return { embedded, skipped: rows.length - embedded, model: embedded > 0 ? EMBEDDING_MODEL : null };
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
