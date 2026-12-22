import { Module } from '@nestjs/common';
import { TasksModule } from '../tasks/tasks.module';
import { CalendarModule } from '../calendar/calendar.module';
import { NotesModule } from '../notes/notes.module';
import { LabelsModule } from '../labels/labels.module';
import { PlanningModule } from '../planning/planning.module';
import { AiModule } from '../ai/ai.module';
import { ModelRegistryModule } from '../ai/registry/registry.module';
import { AgentController } from './agent.controller';
import { AgentAskService } from './agent-ask.service';
import { AgentProposalsService } from './agent-proposals.service';
import { AgentWriteToolsService } from './agent-write-tools.service';
import { AgentRunService } from './agent-run.service';
import { AgentToolsService } from './agent-tools.service';
import { ToolRegistry } from './tool-registry';
import { ToolRouterService } from './tool-router.service';
import { LlmGateService } from './llm/llm-gate.service';
import { LlmPlannerService } from './llm/llm-planner';
import { KnowledgeModule } from './knowledge/knowledge.module';
import { CounselOrchestrator } from './knowledge/counsel-orchestrator';
import { ExplainService } from './knowledge/explain.service';
import { BreakdownService } from './knowledge/breakdown.service';
import { RankingModule } from '../ranking/ranking.module';
import { AgentPlansController } from './plans/agent-plans.controller';
import { AgentPlansService } from './plans/agent-plans.service';
import { FollowupService } from './activity/followup.service';
import { FollowupController } from './activity/followup.controller';
import { ConverseService } from './converse/converse.service';
import { PlanExecutionService } from './plans/plan-execution.service';
import { PlanRetentionService } from './plans/plan-retention.service';
import { AgentConverseConsentService } from './plans/agent-converse-consent.service';
import { ReactExecutorService } from './plans/react-executor.service';

/**
 * The agent module — A0, and since AX-2 the home of the plans phase too.
 *
 * It imports the domain modules rather than reaching into Prisma: the tools are
 * adapters over the same services the API uses, so the agent cannot develop its own
 * idea of what "my tasks" means or its own idea of what privacy allows.
 *
 * `ToolRegistry` is a provider (not a global singleton) so a test can build a
 * registry with exactly the tools it wants, and `AgentToolsService` populates it at
 * boot — registration is an explicit act, never a scan of the filesystem.
 *
 * AX-1..AX-5 — the plans controller and services are registered HERE, not in a
 * separate PlansModule. NestJS DI is per-module: a PlansModule imported by
 * AgentModule gets its own injector context and cannot see ToolRegistry,
 * ToolRouterService, AgentRunService or AgentProposalsService — which is exactly
 * how the e2e suite caught it (AgentPlansService unresolvable at boot). The plans
 * services live next to the other agent services, in the module that owns their
 * dependencies (same reasoning that put LlmGateService here for KAP-6).
 */
@Module({
  imports: [TasksModule, CalendarModule, NotesModule, LabelsModule, PlanningModule, AiModule, ModelRegistryModule, KnowledgeModule, RankingModule],
  controllers: [AgentController, AgentPlansController, FollowupController],
  providers: [
    ToolRegistry,
    ToolRouterService,
    AgentRunService,
    AgentToolsService,
    AgentWriteToolsService,
    AgentAskService,
    AgentProposalsService,
    FollowupService,
    LlmGateService,
    LlmPlannerService,
    CounselOrchestrator,
    ExplainService,
    BreakdownService,
    AgentPlansService,
    PlanExecutionService,
    PlanRetentionService,
    AgentConverseConsentService,
    ReactExecutorService,
    ConverseService,
  ],
  exports: [ToolRegistry, ToolRouterService, AgentRunService, AgentAskService, AgentProposalsService, PlanRetentionService, PlanExecutionService, FollowupService],
})
export class AgentModule {}
