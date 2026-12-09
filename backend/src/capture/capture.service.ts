import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import { TasksService } from '../tasks/tasks.service';
import { NotesService } from '../notes/notes.service';

export const CaptureSchema = z.object({
  content: z.string().trim().min(1),
  suggested_type: z.enum(['auto', 'task', 'note']).optional(),
});

@Injectable()
export class CaptureService {
  constructor(
    private readonly tasks: TasksService,
    private readonly notes: NotesService,
  ) {}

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
