import { Module } from '@nestjs/common';
import { TasksModule } from '../tasks/tasks.module';
import { CalendarModule } from '../calendar/calendar.module';
import { NotesModule } from '../notes/notes.module';
import { LabelsModule } from '../labels/labels.module';
import { PlanningModule } from '../planning/planning.module';
import { AiModule } from '../ai/ai.module';
import { AgentController } from './agent.controller';
import { AgentAskService } from './agent-ask.service';
import { AgentProposalsService } from './agent-proposals.service';
import { AgentWriteToolsService } from './agent-write-tools.service';
import { AgentRunService } from './agent-run.service';
import { AgentToolsService } from './agent-tools.service';
import { ToolRegistry } from './tool-registry';
import { ToolRouterService } from './tool-router.service';
import { LlmGateService } from './llm/llm-gate.service';
import { KnowledgeModule } from './knowledge/knowledge.module';
import { CounselOrchestrator } from './knowledge/counsel-orchestrator';
import { ExplainService } from './knowledge/explain.service';
import { BreakdownService } from './knowledge/breakdown.service';
import { RankingModule } from '../ranking/ranking.module';
import { PlansModule } from './plans/plans.module';

/**
 * The agent module — A0.
 *
 * It imports the domain modules rather than reaching into Prisma: the tools are
 * adapters over the same services the API uses, so the agent cannot develop its own
 * idea of what "my tasks" means or its own idea of what privacy allows.
 *
 * `ToolRegistry` is a provider (not a global singleton) so a test can build a
 * registry with exactly the tools it wants, and `AgentToolsService` populates it at
 * boot — registration is an explicit act, never a scan of the filesystem.
 *
 * AX-1 — PlansModule is imported so the /agent/plans routes are live. The
 * PlansModule controller registers POST /agent/plans, GET /agent/plans and
 * GET /agent/plans/:id, all behind @Scopes('tasks.read') (ADR-A01 §4.1).
 */
@Module({
  imports: [TasksModule, CalendarModule, NotesModule, LabelsModule, PlanningModule, AiModule, KnowledgeModule, RankingModule, PlansModule],
  controllers: [AgentController],
  providers: [
    ToolRegistry,
    ToolRouterService,
    AgentRunService,
    AgentToolsService,
    AgentWriteToolsService,
    AgentAskService,
    AgentProposalsService,
    LlmGateService,
    CounselOrchestrator,
    ExplainService,
    BreakdownService,
  ],
  exports: [ToolRegistry, ToolRouterService, AgentRunService, AgentAskService, AgentProposalsService],
})
export class AgentModule {}
