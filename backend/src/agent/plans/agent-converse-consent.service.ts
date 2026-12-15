/**
 * AX-4 — Agent Converse Consent Service (ADR-A01 §5.1)
 *
 * Manages the agent.converse consent separately from ai.enabled.
 * The consent is stored in users.preferences.agent_converse_enabled (boolean).
 *
 * Why separate consent (ADR-A01 §5.1):
 *   ai.enabled = "you may send my note text to the LLM for analysis"
 *   agent.converse = "you may let the agent plan multi-step actions on my data"
 *
 * These are different acts with different risk profiles. The user must consent
 * to each independently.
 */
import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../common/prisma/prisma.service';
import { hasAgentConverseConsent, AGENT_CONVERSE_CONSENT_KEY } from './conversation-context';

@Injectable()
export class AgentConverseConsentService {
  constructor(private readonly prisma: PrismaService) {}

  /** Check if the user has consented to agent.converse. */
  async hasConsent(userId: string): Promise<boolean> {
    const rows = await this.prisma.$queryRaw<{ preferences: unknown }[]>`
      SELECT preferences FROM users WHERE id = ${userId}::uuid LIMIT 1
    `;
    if (rows.length === 0) return false;
    return hasAgentConverseConsent(rows[0].preferences);
  }

  /** Enable or disable agent.converse consent. */
  async setConsent(userId: string, enabled: boolean): Promise<{ enabled: boolean }> {
    await this.prisma.$executeRaw`
      UPDATE users
      SET preferences = jsonb_set(
            coalesce(preferences, '{}'::jsonb),
            ARRAY[${AGENT_CONVERSE_CONSENT_KEY}],
            ${JSON.stringify(enabled)}::jsonb,
            true
          ),
          updated_at = now()
      WHERE id = ${userId}::uuid
    `;
    return { enabled };
  }

  /** Get the current consent status. */
  async status(userId: string): Promise<{ enabled: boolean }> {
    return { enabled: await this.hasConsent(userId) };
  }
}
