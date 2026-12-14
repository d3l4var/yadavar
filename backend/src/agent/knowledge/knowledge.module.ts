/**
 * KAP-1 + KAP-2 — NestJS Knowledge Module.
 *
 * Provides:
 *   - KnowledgeRetriever: tag-based retrieval (used by agent, KAP-1)
 *   - KnowledgeService: CRUD with admin guard (KAP-2)
 *   - KnowledgeController: REST API for admin management (KAP-2)
 *
 * This module is imported by AgentModule so the retriever is available
 * to AgentAskService in KAP-5.
 */

import { Module } from '@nestjs/common';
import { KnowledgeRetriever } from './retriever.service';
import { KnowledgeService } from './knowledge.service';
import { KnowledgeController } from './knowledge.controller';

@Module({
  controllers: [KnowledgeController],
  providers: [KnowledgeRetriever, KnowledgeService],
  exports: [KnowledgeRetriever, KnowledgeService],
})
export class KnowledgeModule {}
