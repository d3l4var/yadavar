/**
 * AX-1/AX-2 — Plans Module (ADR-A01 §4.1)
 *
 * Controllers and services for /agent/plans. The module is self-contained:
 * ToolRegistry, ToolRouterService, AgentRunService and AgentProposalsService
 * are provided by AgentModule (which imports this module), so we only need
 * to declare our own services.
 */
import { Module } from '@nestjs/common';
import { AgentPlansController } from './agent-plans.controller';
import { AgentPlansService } from './agent-plans.service';
import { PlanExecutionService } from './plan-execution.service';

@Module({
  controllers: [AgentPlansController],
  providers: [AgentPlansService, PlanExecutionService],
  exports: [AgentPlansService, PlanExecutionService],
})
export class PlansModule {}
