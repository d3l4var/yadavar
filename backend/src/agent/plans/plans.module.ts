/**
 * AX-1..AX-5 — Plans Module (ADR-A01 §4.1)
 *
 * Self-contained module for /agent/plans, /agent/converse-consent, and
 * /agent/react. ToolRegistry, ToolRouterService, AgentRunService and
 * AgentProposalsService are provided by AgentModule (which imports this module).
 */
import { Module } from '@nestjs/common';
import { AgentPlansController } from './agent-plans.controller';
import { AgentPlansService } from './agent-plans.service';
import { PlanExecutionService } from './plan-execution.service';
import { PlanRetentionService } from './plan-retention.service';
import { AgentConverseConsentService } from './agent-converse-consent.service';
import { ReactExecutorService } from './react-executor.service';

@Module({
  controllers: [AgentPlansController],
  providers: [
    AgentPlansService,
    PlanExecutionService,
    PlanRetentionService,
    AgentConverseConsentService,
    ReactExecutorService,
  ],
  exports: [
    AgentPlansService,
    PlanExecutionService,
    PlanRetentionService,
    AgentConverseConsentService,
    ReactExecutorService,
  ],
})
export class PlansModule {}
