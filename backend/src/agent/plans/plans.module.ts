/**
 * AX-1/AX-2/AX-3/AX-4 — Plans Module (ADR-A01 §4.1)
 *
 * Self-contained module for /agent/plans and /agent/converse-consent.
 * ToolRegistry, ToolRouterService, AgentRunService and AgentProposalsService
 * are provided by AgentModule (which imports this module).
 */
import { Module } from '@nestjs/common';
import { AgentPlansController } from './agent-plans.controller';
import { AgentPlansService } from './agent-plans.service';
import { PlanExecutionService } from './plan-execution.service';
import { PlanRetentionService } from './plan-retention.service';
import { AgentConverseConsentService } from './agent-converse-consent.service';

@Module({
  controllers: [AgentPlansController],
  providers: [
    AgentPlansService,
    PlanExecutionService,
    PlanRetentionService,
    AgentConverseConsentService,
  ],
  exports: [
    AgentPlansService,
    PlanExecutionService,
    PlanRetentionService,
    AgentConverseConsentService,
  ],
})
export class PlansModule {}
