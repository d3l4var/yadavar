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
    const parsed = schema.safeParse({ ...(current.preferences as Record<string, unknown>), ...(input as Record<string, unknown>) });
    if (!parsed.success) {
      throw AppError.validation('Invalid structured label preferences', {
        issues: parsed.error.issues.map((issue) => ({ path: issue.path.join('.'), code: issue.code })),
      });
    }

    const profile = await this.prisma.label_profiles.update({
      where: { label_id: label.id },
      data: { preferences: parsed.data as Prisma.InputJsonValue, schema_version: 1 },
    });
    return { label_id: label.id, template_key: key, schema_version: profile.schema_version, preferences: profile.preferences, updated_at: profile.updated_at };
  }
}
