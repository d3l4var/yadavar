/**
 * KAP-1 — NestJS Knowledge Module.
 *
 * Provides:
 *   - KnowledgeRetriever: tag-based retrieval (used by agent)
 *
 * KnowledgeService (CRUD admin API) will be added in KAP-2.
 * This module is imported by AgentModule so the retriever is available
 * to AgentAskService in KAP-5.
 */

import { Module } from '@nestjs/common';
import { KnowledgeRetriever } from './retriever.service';

@Module({
  providers: [KnowledgeRetriever],
  exports: [KnowledgeRetriever],
})
export class KnowledgeModule {}
