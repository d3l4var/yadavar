import { Injectable } from '@nestjs/common';
import { Prisma, type label_family } from '@prisma/client';
import { z } from 'zod';
import { PrismaService } from '../common/prisma/prisma.service';
import { AppError } from '../common/http/app-error';

const stringList = (maxItems: number, maxLength = 60) =>
  z.array(z.string().trim().min(1).max(maxLength)).max(maxItems);

const profileSchemas = {
  learning: z.object({
    education_level: z.string().trim().min(1).max(80).optional(),
    field: z.string().trim().min(1).max(100).optional(),
    languages: stringList(10, 40).optional(),
    interests: stringList(20, 80).optional(),
    study_formats: z.array(z.enum(['reading', 'video', 'audio', 'practice', 'group'])).max(5).optional(),
  }).strict(),
  healthcare: z.object({
    appointment_reminder_style: z.enum(['gentle', 'standard', 'advance']).optional(),
    preferred_contact_method: z.enum(['phone', 'message', 'email']).optional(),
  }).strict(),
  exercise: z.object({
    preferred_activities: stringList(20, 60).optional(),
    experience_level: z.enum(['beginner', 'intermediate', 'advanced']).optional(),
    equipment: stringList(30, 60).optional(),
    training_formats: z.array(z.enum(['solo', 'coach', 'group', 'class', 'outdoor'])).max(5).optional(),
  }).strict(),
  food: z.object({
    cuisines: stringList(20, 60).optional(),
    flavor_preferences: stringList(20, 60).optional(),
    cooking_skill: z.enum(['beginner', 'intermediate', 'advanced']).optional(),
    kitchen_equipment: stringList(30, 60).optional(),
    budget_band: z.enum(['low', 'medium', 'high']).optional(),
  }).strict(),
} as const;

export type LabelTemplateKey = keyof typeof profileSchemas;
export type LabelProfilePreferences = z.infer<(typeof profileSchemas)[LabelTemplateKey]>;

interface TemplateDefinition {
  key: LabelTemplateKey;
  name: string;
  family: label_family;
  color: string;
  description: string;
  schema_version: 1;
}

export const LABEL_PROFILE_TEMPLATES: readonly TemplateDefinition[] = [
  { key: 'learning', name: 'یادگیری', family: 'SUBJECT', color: '#6FCF97', description: 'زمینه‌ها و ترجیحات یادگیری', schema_version: 1 },
  { key: 'healthcare', name: 'پزشک و دارو', family: 'PERSONAL', color: '#EB5757', description: 'سازمان‌دهی قرارها و یادآوری‌های مراقبتی؛ بدون ذخیره داده پزشکی حساس در این مرحله', schema_version: 1 },
  { key: 'exercise', name: 'ورزش', family: 'ENERGY', color: '#9B51E0', description: 'ترجیحات فعالیت و تمرین', schema_version: 1 },
  { key: 'food', name: 'غذا', family: 'CONTEXT', color: '#F2994A', description: 'ترجیحات آشپزی و غذا', schema_version: 1 },
] as const;

const consentSchema = z.object({
  purpose: z.enum(['assistant_personalization', 'reminders', 'recommendations', 'planning']),
  scopes: z.array(z.string().trim().min(1).max(60)).min(1).max(20),
  expires_in_days: z.number().int().min(1).max(365).optional(),
}).strict().refine((value) => new Set(value.scopes).size === value.scopes.length, {
  message: 'scopes must be unique',
  path: ['scopes'],
});

const consentScopes: Record<LabelTemplateKey, readonly string[]> = {
  learning: ['education_context', 'learning_preferences', 'study_planning'],
  healthcare: ['care_reminders', 'medication_management', 'recovery_support', 'health_context'],
  exercise: ['training_preferences', 'body_context', 'health_constraints', 'competition_context'],
  food: ['nutrition_preferences', 'dietary_restrictions', 'health_context', 'location_context'],
};

const consentPurposes: Record<LabelTemplateKey, readonly string[]> = {
  learning: ['assistant_personalization', 'planning'],
  healthcare: ['assistant_personalization', 'reminders', 'planning'],
  exercise: ['assistant_personalization', 'recommendations', 'planning'],
  food: ['assistant_personalization', 'recommendations', 'planning'],
};

const CONSENT_POLICY_VERSION = 1;

const templateByKey = new Map<LabelTemplateKey, TemplateDefinition>(
  LABEL_PROFILE_TEMPLATES.map((template) => [template.key, template]),
);

function isTemplateKey(value: string): value is LabelTemplateKey {
  return templateByKey.has(value as LabelTemplateKey);
}

@Injectable()
export class LabelProfilesService {
  constructor(private readonly prisma: PrismaService) {}

  listTemplates() {
    return LABEL_PROFILE_TEMPLATES.map(({ key, name, family, color, description, schema_version }) => ({
      key, name, family, color, description, schema_version,
    }));
  }

  private async ensureProfile(tx: Prisma.TransactionClient, labelId: string, key: LabelTemplateKey) {
    return tx.label_profiles.upsert({
      where: { label_id: labelId },
      create: { label_id: labelId, template_key: key, schema_version: 1, preferences: {} },
      update: {},
    });
  }

  async instantiate(userId: string, rawKey: string) {
    if (!isTemplateKey(rawKey)) throw AppError.validation('Unknown label template', { template_key: rawKey });
    const template = templateByKey.get(rawKey)!;

    try {
      return await this.prisma.$transaction(async (tx) => {
        let label = await tx.labels.findFirst({ where: { user_id: userId, template_key: rawKey } });
        if (!label) {
          // The demo seed already created a plain "یادگیری" label for every
          // demo user. Adopt a same-name legacy label by adding only the
          // template marker; never replace its name, color or description.
          const legacy = await tx.labels.findFirst({ where: { user_id: userId, name: template.name } });
          if (legacy && !legacy.template_key) {
            label = await tx.labels.update({ where: { id: legacy.id }, data: { template_key: rawKey } });
          } else if (legacy) {
            throw new AppError('CONFLICT_STATUS', `A label named "${template.name}" already exists`, 409);
          }
        }
        if (!label) {
          label = await tx.labels.create({
            data: {
              user_id: userId,
              name: template.name,
              family: template.family,
              color: template.color,
              description: template.description,
              template_key: rawKey,
              workflow_enabled: false,
              is_custom_family: false,
            },
          });
        }
        const profile = await this.ensureProfile(tx, label.id, rawKey);
        return { label, profile };
      });
    } catch (error) {
      // A concurrent first-use request may win the partial unique index. Re-read
      // the canonical row rather than creating a duplicate or overwriting edits.
      if ((error as { code?: string })?.code !== 'P2002') throw error;
      const label = await this.prisma.labels.findFirst({ where: { user_id: userId, template_key: rawKey } });
      if (!label) throw error;
      const profile = await this.ensureProfile(this.prisma as unknown as Prisma.TransactionClient, label.id, rawKey);
      return { label, profile };
    }
  }

  async listConsents(userId: string, labelId: string) {
    await this.ownedLabel(userId, labelId);
    const now = new Date();
    const rows = await this.prisma.label_profile_consents.findMany({
      where: { user_id: userId, label_id: labelId },
      orderBy: { granted_at: 'desc' },
      include: { events: { orderBy: { created_at: 'desc' }, take: 1 } },
    });
    return rows.map((row) => {
      // The event ledger distinguishes a user revocation from system expiry.
      // Timestamps alone cannot tell these apart when a user revokes an already
      // expired grant.
      const latestEvent = row.events[0]?.event_type;
      const status = latestEvent === 'EXPIRED'
        ? 'EXPIRED'
        : latestEvent === 'REVOKED'
          ? 'REVOKED'
          : row.expires_at && row.expires_at <= now
            ? 'EXPIRED'
            : 'ACTIVE';
      return {
        id: row.id,
        purpose: row.purpose,
        scopes: row.scopes,
        consent_version: row.consent_version,
        granted_at: row.granted_at,
        expires_at: row.expires_at,
        revoked_at: row.revoked_at,
        status,
      };
    });
  }

  async grantConsent(userId: string, labelId: string, input: unknown) {
    const { key } = await this.ownedLabel(userId, labelId);
    const parsed = consentSchema.safeParse(input);
    if (!parsed.success) {
      throw AppError.validation('Invalid label profile consent', {
        issues: parsed.error.issues.map((issue) => ({ path: issue.path.join('.'), code: issue.code })),
      });
    }
    const { purpose, scopes, expires_in_days } = parsed.data;
    if (!consentPurposes[key].includes(purpose)) {
      throw AppError.validation('This purpose is not available for the selected label template', { purpose });
    }
    const unknownScopes = scopes.filter((scope) => !consentScopes[key].includes(scope));
    if (unknownScopes.length) {
      throw AppError.validation('Consent contains unsupported scopes for this label template', { scopes: unknownScopes });
    }

    const grantedAt = new Date();
    const expiresAt = new Date(grantedAt.getTime() + (expires_in_days ?? 90) * 24 * 60 * 60 * 1000);

    try {
      return await this.prisma.$transaction(async (tx) => {
        const existing = await tx.label_profile_consents.findFirst({
          where: { user_id: userId, label_id: labelId, purpose, revoked_at: null },
        });
        if (existing && (!existing.expires_at || existing.expires_at > grantedAt)) {
          throw new AppError('CONFLICT_STATUS', 'An active consent already exists for this purpose', 409);
        }
        if (existing) {
          await tx.label_profile_consents.update({
            where: { id: existing.id },
            data: { revoked_at: grantedAt },
          });
          await tx.label_profile_consent_events.create({
            data: {
              consent_id: existing.id,
              user_id: userId,
              label_id: labelId,
              event_type: 'EXPIRED',
              actor_type: 'SYSTEM',
              policy_version: CONSENT_POLICY_VERSION,
              metadata: { purpose, scopes: existing.scopes },
            },
          });
        }

        const consent = await tx.label_profile_consents.create({
          data: {
            user_id: userId,
            label_id: labelId,
            purpose,
            scopes,
            consent_version: CONSENT_POLICY_VERSION,
            granted_at: grantedAt,
            expires_at: expiresAt,
          },
        });
        await tx.label_profile_consent_events.create({
          data: {
            consent_id: consent.id,
            user_id: userId,
            label_id: labelId,
            event_type: 'GRANTED',
            actor_type: 'USER',
            policy_version: CONSENT_POLICY_VERSION,
            metadata: { purpose, scopes },
          },
        });
        return {
          id: consent.id,
          purpose: consent.purpose,
          scopes: consent.scopes,
          consent_version: consent.consent_version,
          granted_at: consent.granted_at,
          expires_at: consent.expires_at,
          revoked_at: consent.revoked_at,
          status: 'ACTIVE',
        };
      });
    } catch (error) {
      // The partial unique index is the final guard against concurrent grants.
      if ((error as { code?: string })?.code === 'P2002') {
        throw AppError.conflictTime('An active consent already exists for this purpose', { purpose });
      }
      throw error;
    }
  }

  async revokeConsent(userId: string, labelId: string, consentId: string) {
    await this.ownedLabel(userId, labelId);
    return this.prisma.$transaction(async (tx) => {
      const consent = await tx.label_profile_consents.findFirst({
        where: { id: consentId, user_id: userId, label_id: labelId },
      });
      if (!consent) throw AppError.notFound('Label profile consent', consentId);
      if (consent.revoked_at) throw new AppError('CONFLICT_STATUS', 'Consent has already been revoked', 409);

      const revokedAt = new Date();
      // Conditional update makes revocation single-writer under concurrent requests.
      // Only the request that transitions NULL -> timestamp may append REVOKED.
      const transition = await tx.label_profile_consents.updateMany({
        where: { id: consent.id, user_id: userId, label_id: labelId, revoked_at: null },
        data: { revoked_at: revokedAt },
      });
      if (transition.count !== 1) {
        throw new AppError('CONFLICT_STATUS', 'Consent has already been revoked', 409);
      }
      const updated = { ...consent, revoked_at: revokedAt };
      await tx.label_profile_consent_events.create({
        data: {
          consent_id: consent.id,
          user_id: userId,
          label_id: labelId,
          event_type: 'REVOKED',
          actor_type: 'USER',
          policy_version: CONSENT_POLICY_VERSION,
          metadata: { purpose: consent.purpose, scopes: consent.scopes },
        },
      });
      return {
        id: updated.id,
        purpose: updated.purpose,
        scopes: updated.scopes,
        consent_version: updated.consent_version,
        granted_at: updated.granted_at,
        expires_at: updated.expires_at,
        revoked_at: updated.revoked_at,
        status: 'REVOKED',
      };
    });
  }

  private async ownedLabel(userId: string, labelId: string) {
    const label = await this.prisma.labels.findFirst({ where: { id: labelId, user_id: userId } });
    if (!label) throw AppError.notFound('Label', labelId);
    if (!label.template_key || !isTemplateKey(label.template_key)) {
      throw AppError.validation('This label has no structured profile template');
    }
    return { label, key: label.template_key };
  }

  async getProfile(userId: string, labelId: string) {
    const { label, key } = await this.ownedLabel(userId, labelId);
    const profile = await this.prisma.label_profiles.findUnique({ where: { label_id: labelId } });
    if (!profile || profile.template_key !== key) throw AppError.notFound('Label profile', labelId);
    return { label_id: label.id, template_key: key, schema_version: profile.schema_version, preferences: profile.preferences, updated_at: profile.updated_at };
  }

  async updateProfile(userId: string, labelId: string, input: unknown) {
    const { label, key } = await this.ownedLabel(userId, labelId);
    const current = await this.prisma.label_profiles.findUnique({ where: { label_id: labelId } });
    if (!current || current.template_key !== key) throw AppError.notFound('Label profile', labelId);

    const schema = profileSchemas[key];
    const updates = input && typeof input === 'object' && !Array.isArray(input)
      ? input as Record<string, unknown>
      : {};
    const merged = { ...(current.preferences as Record<string, unknown>), ...updates };
    // Explicit null clears an optional preference; omitted keys remain unchanged.
    for (const [field, value] of Object.entries(updates)) {
      if (value === null) delete merged[field];
    }
    const parsed = schema.safeParse(merged);
    if (!parsed.success) {
      throw AppError.validation('Invalid structured label preferences', {
        issues: parsed.error.issues.map((issue) => ({ path: issue.path.join('.'), code: issue.code })),
      });
    }

    // Compare-and-swap on the exact snapshot read above. If another request
    // changed the profile after our read, do not overwrite its fields with a
    // stale merged object; ask the client to reload and retry against fresh data.
    const transition = await this.prisma.label_profiles.updateMany({
      where: {
        label_id: label.id,
        template_key: key,
        preferences: { equals: current.preferences as Prisma.InputJsonValue },
      },
      data: { preferences: parsed.data as Prisma.InputJsonValue, schema_version: 1 },
    });
    if (transition.count !== 1) {
      throw new AppError('CONFLICT_STATUS', 'Label profile changed; reload before saving again', 409);
    }
    const profile = await this.prisma.label_profiles.findUnique({ where: { label_id: label.id } });
    if (!profile || profile.template_key !== key) throw AppError.notFound('Label profile', labelId);
    return { label_id: label.id, template_key: key, schema_version: profile.schema_version, preferences: profile.preferences, updated_at: profile.updated_at };
  }
}
