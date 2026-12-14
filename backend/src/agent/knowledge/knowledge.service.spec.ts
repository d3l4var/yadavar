/**
 * KAP-2 — Unit tests for KnowledgeService admin guard and validation.
 *
 * These tests verify the guard logic and input validation without a database.
 * The Prisma calls are mocked, so the tests run fast and isolate the logic.
 */

import { describe, it, expect, beforeEach, afterEach } from '@jest/globals';
import { KnowledgeService } from './knowledge.service';
import { AppError } from '../../common/http/app-error';

// Minimal mock: only the methods the service calls, returning shapes that
// satisfy the toEntry mapper.
const mockPrisma = {
  knowledge_entries: {
    create: async (args: { data: Record<string, unknown> }) => ({
      id: 'test-id',
      version: 1,
      is_active: true,
      reviewed_at: null,
      created_at: new Date(),
      updated_at: new Date(),
      ...args.data,
    }),
    findUnique: async (args: { where: { id: string } }) => {
      if (args.where.id === 'not-found') return null;
      return {
        id: args.where.id,
        category: 'adhd_research',
        title: 'Test',
        summary: 'Test summary',
        content: 'Test content',
        tags: ['test'],
        language: 'fa',
        source_type: 'scientific_paper',
        source_ref: null,
        confidence: 0.7,
        is_active: true,
        version: 1,
        created_at: new Date(),
        updated_at: new Date(),
        reviewed_at: null,
      };
    },
    update: async (args: { where: { id: string }; data: Record<string, unknown> }) => ({
      id: args.where.id,
      category: 'adhd_research',
      title: 'Updated',
      summary: 'Updated summary',
      content: 'Updated content',
      tags: ['test'],
      language: 'fa',
      source_type: 'scientific_paper',
      source_ref: null,
      confidence: 0.8,
      is_active: true,
      version: 2,
      created_at: new Date(),
      updated_at: new Date(),
      reviewed_at: null,
      ...args.data,
    }),
  },
};

describe('KnowledgeService', () => {
  let service: KnowledgeService;
  const originalEnv = process.env.KNOWLEDGE_ADMIN_EMAILS;

  beforeEach(() => {
    service = new KnowledgeService(mockPrisma as never);
  });

  afterEach(() => {
    if (originalEnv === undefined) delete process.env.KNOWLEDGE_ADMIN_EMAILS;
    else process.env.KNOWLEDGE_ADMIN_EMAILS = originalEnv;
  });

  describe('assertKnowledgeAdmin', () => {
    it('allows when email is in allowlist', () => {
      process.env.KNOWLEDGE_ADMIN_EMAILS = 'admin@yadavar.app,ops@yadavar.app';
      expect(() => service.assertKnowledgeAdmin('admin@yadavar.app')).not.toThrow();
      expect(() => service.assertKnowledgeAdmin('ops@yadavar.app')).not.toThrow();
    });

    it('is case-insensitive', () => {
      process.env.KNOWLEDGE_ADMIN_EMAILS = 'admin@yadavar.app';
      expect(() => service.assertKnowledgeAdmin('ADMIN@yadavar.app')).not.toThrow();
      expect(() => service.assertKnowledgeAdmin('Admin@Yadavar.App')).not.toThrow();
    });

    it('trims whitespace in allowlist', () => {
      process.env.KNOWLEDGE_ADMIN_EMAILS = '  admin@yadavar.app  ,  ops@yadavar.app  ';
      expect(() => service.assertKnowledgeAdmin('admin@yadavar.app')).not.toThrow();
    });

    it('refuses when email is not in allowlist', () => {
      process.env.KNOWLEDGE_ADMIN_EMAILS = 'admin@yadavar.app';
      expect(() => service.assertKnowledgeAdmin('user@elsewhere.app')).toThrow(AppError);
      try {
        service.assertKnowledgeAdmin('user@elsewhere.app');
      } catch (error) {
        expect(error).toBeInstanceOf(AppError);
        expect((error as AppError).code).toBe('FORBIDDEN');
        expect((error as AppError).status).toBe(403);
      }
    });

    it('refuses everyone when env is unset', () => {
      delete process.env.KNOWLEDGE_ADMIN_EMAILS;
      expect(() => service.assertKnowledgeAdmin('admin@yadavar.app')).toThrow();
      expect(() => service.assertKnowledgeAdmin('anyone@app')).toThrow();
    });

    it('refuses everyone when env is empty', () => {
      process.env.KNOWLEDGE_ADMIN_EMAILS = '';
      expect(() => service.assertKnowledgeAdmin('admin@yadavar.app')).toThrow();
    });

    it('refuses everyone when env has only whitespace', () => {
      process.env.KNOWLEDGE_ADMIN_EMAILS = '   ,   ,   ';
      expect(() => service.assertKnowledgeAdmin('admin@yadavar.app')).toThrow();
    });
  });

  describe('create', () => {
    const validInput = {
      category: 'adhd_research',
      title: 'Test Entry',
      summary: 'A summary',
      content: 'Some content',
      tags: ['test', 'adhd'],
      source_type: 'scientific_paper',
    };

    it('creates when admin', async () => {
      process.env.KNOWLEDGE_ADMIN_EMAILS = 'admin@yadavar.app';
      const entry = await service.create('admin@yadavar.app', validInput);
      expect(entry.id).toBe('test-id');
      expect(entry.category).toBe('adhd_research');
      expect(entry.version).toBe(1);
    });

    it('refuses create for non-admin', async () => {
      process.env.KNOWLEDGE_ADMIN_EMAILS = 'admin@yadavar.app';
      await expect(service.create('user@elsewhere.app', validInput)).rejects.toMatchObject({
        code: 'FORBIDDEN',
        status: 403,
      });
    });

    it('rejects unknown category', async () => {
      process.env.KNOWLEDGE_ADMIN_EMAILS = 'admin@yadavar.app';
      await expect(
        service.create('admin@yadavar.app', { ...validInput, category: 'invalid_category' }),
      ).rejects.toMatchObject({ code: 'VALIDATION_ERROR', status: 400 });
    });

    it('rejects unknown source_type', async () => {
      process.env.KNOWLEDGE_ADMIN_EMAILS = 'admin@yadavar.app';
      await expect(
        service.create('admin@yadavar.app', { ...validInput, source_type: 'invalid_type' }),
      ).rejects.toMatchObject({ code: 'VALIDATION_ERROR', status: 400 });
    });

    it('rejects confidence out of range (negative)', async () => {
      process.env.KNOWLEDGE_ADMIN_EMAILS = 'admin@yadavar.app';
      await expect(
        service.create('admin@yadavar.app', { ...validInput, confidence: -0.1 }),
      ).rejects.toMatchObject({ code: 'VALIDATION_ERROR', status: 400 });
    });

    it('rejects confidence out of range (>1)', async () => {
      process.env.KNOWLEDGE_ADMIN_EMAILS = 'admin@yadavar.app';
      await expect(
        service.create('admin@yadavar.app', { ...validInput, confidence: 1.5 }),
      ).rejects.toMatchObject({ code: 'VALIDATION_ERROR', status: 400 });
    });

    it('accepts confidence at boundaries (0 and 1)', async () => {
      process.env.KNOWLEDGE_ADMIN_EMAILS = 'admin@yadavar.app';
      await expect(service.create('admin@yadavar.app', { ...validInput, confidence: 0 })).resolves.toBeDefined();
      await expect(service.create('admin@yadavar.app', { ...validInput, confidence: 1 })).resolves.toBeDefined();
    });

    it('defaults confidence to 0.5 when not provided', async () => {
      process.env.KNOWLEDGE_ADMIN_EMAILS = 'admin@yadavar.app';
      const entry = await service.create('admin@yadavar.app', validInput);
      expect(entry.confidence).toBe(0.5);
    });

    it('defaults language to fa when not provided', async () => {
      process.env.KNOWLEDGE_ADMIN_EMAILS = 'admin@yadavar.app';
      const entry = await service.create('admin@yadavar.app', validInput);
      expect(entry.language).toBe('fa');
    });
  });

  describe('getById', () => {
    it('returns entry when found', async () => {
      const entry = await service.getById('some-id');
      expect(entry.id).toBe('some-id');
      expect(entry.title).toBe('Test');
    });

    it('throws NOT_FOUND when entry does not exist', async () => {
      await expect(service.getById('not-found')).rejects.toMatchObject({
        code: 'NOT_FOUND',
        status: 404,
      });
    });
  });

  describe('update', () => {
    it('increments version on update', async () => {
      process.env.KNOWLEDGE_ADMIN_EMAILS = 'admin@yadavar.app';
      const entry = await service.update('admin@yadavar.app', 'some-id', { title: 'Updated' });
      expect(entry.version).toBe(2);
    });

    it('refuses update for non-admin', async () => {
      process.env.KNOWLEDGE_ADMIN_EMAILS = 'admin@yadavar.app';
      await expect(service.update('user@elsewhere.app', 'some-id', { title: 'Updated' })).rejects.toMatchObject({
        code: 'FORBIDDEN',
        status: 403,
      });
    });

    it('throws NOT_FOUND when entry does not exist', async () => {
      process.env.KNOWLEDGE_ADMIN_EMAILS = 'admin@yadavar.app';
      await expect(service.update('admin@yadavar.app', 'not-found', { title: 'Updated' })).rejects.toMatchObject({
        code: 'NOT_FOUND',
        status: 404,
      });
    });
  });

  describe('deactivate', () => {
    it('refuses deactivate for non-admin', async () => {
      process.env.KNOWLEDGE_ADMIN_EMAILS = 'admin@yadavar.app';
      await expect(service.deactivate('user@elsewhere.app', 'some-id')).rejects.toMatchObject({
        code: 'FORBIDDEN',
        status: 403,
      });
    });

    it('throws NOT_FOUND when entry does not exist', async () => {
      process.env.KNOWLEDGE_ADMIN_EMAILS = 'admin@yadavar.app';
      await expect(service.deactivate('admin@yadavar.app', 'not-found')).rejects.toMatchObject({
        code: 'NOT_FOUND',
        status: 404,
      });
    });
  });

  describe('markReviewed', () => {
    it('refuses markReviewed for non-admin', async () => {
      process.env.KNOWLEDGE_ADMIN_EMAILS = 'admin@yadavar.app';
      await expect(service.markReviewed('user@elsewhere.app', 'some-id')).rejects.toMatchObject({
        code: 'FORBIDDEN',
        status: 403,
      });
    });
  });

  describe('validation (all categories)', () => {
    const categories = [
      'adhd_research',
      'planning_method',
      'counsel_pattern',
      'task_decomposition',
      'time_management',
      'behavioral_nudge',
    ];

    for (const category of categories) {
      it(`accepts category: ${category}`, async () => {
        process.env.KNOWLEDGE_ADMIN_EMAILS = 'admin@yadavar.app';
        const entry = await service.create('admin@yadavar.app', {
          category,
          title: 'Test',
          summary: 'Summary',
          content: 'Content',
          tags: ['test'],
          source_type: 'scientific_paper',
        });
        expect(entry.category).toBe(category);
      });
    }
  });

  describe('validation (all source types)', () => {
    const sourceTypes = ['scientific_paper', 'clinical_guideline', 'product_research', 'expert_input'];

    for (const source_type of sourceTypes) {
      it(`accepts source_type: ${source_type}`, async () => {
        process.env.KNOWLEDGE_ADMIN_EMAILS = 'admin@yadavar.app';
        const entry = await service.create('admin@yadavar.app', {
          category: 'adhd_research',
          title: 'Test',
          summary: 'Summary',
          content: 'Content',
          tags: ['test'],
          source_type,
        });
        expect(entry.source_type).toBe(source_type);
      });
    }
  });
});
