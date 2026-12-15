/**
 * KAP-1 + KAP-2 + KAP-6 — NestJS Knowledge Module.
 *
 * Provides:
 *   - KnowledgeRetriever: tag-based retrieval (used by agent, KAP-1)
 *   - KnowledgeService: CRUD with admin guard (KAP-2)
 *   - KnowledgeController: REST API for admin management (KAP-2)
 *   - KnowledgeUsageService: the append-only usage log (KAP-6)
 *   - EmbeddingService: local vectors for semantic retrieval (KAP-9)
 *   - ExplainService: "why did this one come first?" in prose (KAP-6)
 *
 * This module is imported by AgentModule so the retriever is available
 * to AgentAskService in KAP-5.
 */

import { Module } from '@nestjs/common';
import { KnowledgeRetriever } from './retriever.service';
import { KnowledgeService } from './knowledge.service';
import { KnowledgeController } from './knowledge.controller';
import { KnowledgeUsageService } from './knowledge-usage.service';
import { EmbeddingService } from './embedding.service';

/**
 * `ExplainService` is deliberately NOT provided here: it needs `LlmGateService`,
 * which lives in `AgentModule`. Registering it in this module fails at boot with
 * "Nest can't resolve dependencies of ExplainService" — and because the e2e suite
 * builds the whole app, that failure reads as every test failing. The explainer is
 * agent-facing, so it is provided by `AgentModule` alongside the counsel orchestrator.
 */
@Module({
  controllers: [KnowledgeController],
  providers: [KnowledgeRetriever, KnowledgeService, KnowledgeUsageService, EmbeddingService],
  exports: [KnowledgeRetriever, KnowledgeService, KnowledgeUsageService, EmbeddingService],
})
export class KnowledgeModule {}
