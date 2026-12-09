import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import { TasksService } from '../tasks/tasks.service';
import { NotesService } from '../notes/notes.service';
import { PrismaService } from '../common/prisma/prisma.service';
import { AppError } from '../common/http/app-error';
import { parseBrainDump } from './brain-dump';

export const CaptureSchema = z.object({
  content: z.string().trim().min(1),
  suggested_type: z.enum(['auto', 'task', 'note']).optional(),
});

export const BrainDumpSchema = z.object({
  content: z.string().trim().min(1).max(20_000),
  mode: z.enum(['preview', 'create']).default('preview'),
  items: z
    .array(z.object({ text: z.string().trim().min(1).max(500), type: z.enum(['task', 'note']) }))
    .max(50)
    .optional(),
});

@Injectable()
export class CaptureService {
  constructor(
    private readonly tasks: TasksService,
    private readonly notes: NotesService,
    private readonly prisma: PrismaService,
  ) {}

  /**
   * Brain Dump (F02): preview the parsed lines, then create the selected ones.
   * Everything created is linked back to one container note so the dump stays
   * a single traceable memory instead of scattered rows.
   */
  async brainDump(userId: string, dto: any) {
    if (dto.mode === 'preview') {
      return { mode: 'preview', items: parseBrainDump(dto.content) };
    }

    const items: Array<{ text: string; type: 'task' | 'note' }> =
      dto.items?.length > 0
        ? dto.items
        : parseBrainDump(dto.content).map((line) => ({ text: line.text, type: line.suggested_type }));
    if (!items.length) throw AppError.validation('No items selected for creation');

    const dateKey = await this.notes.todayKeyFor(userId);
    const dump = await this.notes.create(userId, {
      title: `تخلیه ذهنی ${dateKey}`,
      content: dto.content,
      template_type: 'JOURNAL',
    });

    const tasks: any[] = [];
    const notes: any[] = [];
    for (const item of items) {
      if (item.type === 'task') {
        const task = await this.tasks.create(userId, { title: item.text });
        await this.prisma.entity_relations.create({
          data: {
            relation_type: 'NOTE_TO_TASK',
            source_entity_type: 'NOTE',
            source_entity_id: dump.id,
            target_entity_type: 'TASK',
            target_entity_id: task.id,
            relation_metadata: { source: 'brain_dump' },
          },
        });
        tasks.push(task);
      } else {
        const note = await this.notes.create(userId, { content: item.text });
        await this.prisma.note_links.create({
          data: { source_note_id: dump.id, target_note_id: note.id, link_type: 'brain_dump' },
        });
        notes.push(note);
      }
    }

    return {
      mode: 'create',
      dump_note_id: dump.id,
      created: { tasks: tasks.length, notes: notes.length },
      tasks,
      notes,
    };
  }

  async capture(userId: string, dto: any) {
    const type = dto.suggested_type ?? 'auto';
    const content = dto.content.trim();

    if (type === 'task' || (type === 'auto' && this.looksLikeTask(content))) {
      const title = content.split('\n')[0].slice(0, 500);
      const task = await this.tasks.create(userId, {
        title,
        ...(content.includes('\n') ? { description: content } : {}),
      });
      return { entity_type: 'TASK', entity_id: task.id, entity: task };
    }

    // Long-form capture lands in today's Daily Note (F01 ↔ F15).
    const note = await this.notes.create(userId, { content, daily_note: true });
    return { entity_type: 'NOTE', entity_id: note.id, entity: note };
  }

  private looksLikeTask(content: string): boolean {
    if (content.includes('\n')) return false;
    if (content.length > 140) return false;
    return true;
  }
}
