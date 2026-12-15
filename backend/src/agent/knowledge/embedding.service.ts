/**
 * KAP-9 — embeddings, computed on this machine.
 *
 * The alternative was the provider's `/v1/embeddings`, which works and would have been
 * less code. It was rejected for one reason: retrieving against a *question* means
 * embedding the question, and the question is the user's sentence. The product's promise
 * is that no user text leaves the server, and a semantic search that quietly breaks it
 * would be the worst kind of regression — invisible, and in the name of better results.
 *
 * So the model runs here: `Xenova/all-MiniLM-L6-v2`, quantised, 384 dimensions, ~37ms
 * per text on the container's 4 vCPUs and ~26s to load the first time (the weights are
 * cached on disk after that). It is loaded lazily and *never* on a request that does not
 * need it, so a deployment without the model behaves exactly as it did before KAP-9.
 *
 * Everything here fails soft. An embedding that cannot be computed returns null, and the
 * retriever falls back to tag overlap — a slower, dumber search is a fine outcome; a 500
 * on a counsel turn is not.
 */

import { Injectable, Logger, type OnModuleInit } from '@nestjs/common';

/** The pinned model. Stored with every vector so a swap invalidates the old ones. */
export const EMBEDDING_MODEL = 'Xenova/all-MiniLM-L6-v2';
export const EMBEDDING_DIMENSIONS = 384;

/** Cosine similarity of two normalised vectors; 0 when either is empty or mismatched. */
export function cosine(a: number[] | null, b: number[] | null): number {
  if (!a || !b || a.length === 0 || a.length !== b.length) return 0;
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i += 1) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  if (na === 0 || nb === 0) return 0;
  return dot / (Math.sqrt(na) * Math.sqrt(nb));
}

/** The text an entry is embedded from. One definition, so backfill and query agree. */
export function embeddingText(entry: { title: string; summary: string; content: string }): string {
  return `${entry.title}\n${entry.summary}\n${entry.content}`;
}

type Extractor = (text: string, options: { pooling: 'mean'; normalize: boolean }) => Promise<{ data: Float32Array }>;

@Injectable()
export class EmbeddingService implements OnModuleInit {
  private readonly logger = new Logger(EmbeddingService.name);
  private extractor: Extractor | null = null;
  private loading: Promise<Extractor | null> | null = null;
  private failed = false;

  /** False once a load has failed, so the retriever stops asking. */
  get available(): boolean {
    return !this.failed;
  }

  /** True once the model is in memory. A backfill must not start before this. */
  get ready(): boolean {
    return this.extractor !== null;
  }

  /**
   * Warm the model in the background at boot.
   *
   * Deliberately not awaited: the API must answer `/health` immediately, and a 26s
   * startup would fail every readiness probe and every deploy. The first semantic
   * request either waits for the same promise or falls back to tags — and a backfill
   * called while the model is still loading says so instead of hitting the 10s cap.
   */
  onModuleInit(): void {
    void this.load();
  }

  /**
   * Loads the pipeline once. Concurrent callers share the same promise — the first
   * request after a restart pays the 26s, and the rest wait for it rather than each
   * starting their own download.
   */
  private async load(): Promise<Extractor | null> {
    if (this.extractor) return this.extractor;
    if (this.failed) return null;
    if (this.loading) return this.loading;

    this.loading = (async () => {
      try {
        // Imported lazily: the package is heavy, and a deployment that never embeds
        // (tests, a provider-less install) should not pay for it at boot.
        const mod = (await import('@xenova/transformers')) as unknown as {
          pipeline: (task: string, model: string, options: Record<string, unknown>) => Promise<Extractor>;
          env: { cacheDir?: string; allowRemoteModels?: boolean };
        };
        mod.env.allowRemoteModels = true;
        const started = Date.now();
        const extractor = await mod.pipeline('feature-extraction', EMBEDDING_MODEL, { quantized: true });
        this.extractor = extractor;
        // `pipeline()` only reads the config: transformers.js creates the ONNX session on
        // the first inference. Measured: 424ms to build the pipeline, 43MB RSS — and then
        // the first real embed paid the full ~26s. Warming means running one, or the boot
        // work is a no-op and the backfill times out exactly as it did before.
        await extractor('warmup', { pooling: 'mean', normalize: true });
        this.logger.log(`embedding model ready in ${Date.now() - started}ms (${EMBEDDING_MODEL})`);
        return extractor;
      } catch (error) {
        this.failed = true;
        this.logger.warn(`embedding model unavailable: ${(error as Error).message}`);
        return null;
      } finally {
        this.loading = null;
      }
    })();

    return this.loading;
  }

  /** One vector, or null. Never throws. */
  async embed(text: string): Promise<number[] | null> {
    const extractor = await this.load();
    if (!extractor) return null;
    try {
      const output = await extractor(text, { pooling: 'mean', normalize: true });
      return Array.from(output.data);
    } catch (error) {
      this.logger.warn(`embedding failed: ${(error as Error).message}`);
      return null;
    }
  }

  /** Sequential on purpose: one ONNX session, and the corpus is small. */
  async embedAll(texts: string[]): Promise<Array<number[] | null>> {
    const out: Array<number[] | null> = [];
    for (const text of texts) out.push(await this.embed(text));
    return out;
  }
}
