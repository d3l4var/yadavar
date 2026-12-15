/**
 * AX-1 — Plans Module (ADR-A01 §4.1)
 *
 * Imports nothing from the domain modules directly: the service uses
 * ToolRegistry (already in AgentModule) and LlmGateService (already in
 * AgentModule). This keeps the module self-contained and testable.
 *
 * The controller is registered here so it sits under the /agent/plans path.
 * AgentModule imports this module so the routes are live when the app boots.
 */
import { Module } from '@nestjs/common';
import { AgentPlansController } from './agent-plans.controller';
import { AgentPlansService } from './agent-plans.service';

@Module({
  controllers: [AgentPlansController],
  providers: [AgentPlansService],
  exports: [AgentPlansService],
})
export class PlansModule {}
