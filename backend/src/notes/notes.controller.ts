import { Body, Controller, Delete, Get, Param, Patch, Post, Query, UploadedFile, UseInterceptors } from '@nestjs/common';
import type { z } from 'zod';
import { FileInterceptor } from '@nestjs/platform-express';
import { diskStorage } from 'multer';
import { extname, join } from 'node:path';
import { mkdirSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import {
  ConvertAndScheduleSchema,
  ConvertToTaskSchema,
  FolderCreateSchema,
  NoteBulkSchema,
  NoteCreateSchema,
  NoteLinkSchema,
  NoteUpdateSchema,
  NotesService,
} from './notes.service';
import { ZodValidationPipe } from '../common/http/zod.pipe';
import { UuidParamsInterceptor } from '../common/http/uuid-params.interceptor';
import { AuthUser, CurrentUser } from '../common/auth/current-user.decorator';
import { Scopes } from '../common/auth/scopes.decorator';

// Resolved per request, not at import time: ConfigModule loads .env when the
// app is created, which is *after* this module is evaluated — a module-level
// constant ignored STORAGE_DIR from .env while NotesService read it at request
// time, so the upload landed in cwd/var/uploads and the delete looked in
// STORAGE_DIR and left the file behind.
const uploadDir = () => process.env.STORAGE_DIR ?? join(process.cwd(), 'var', 'uploads');

/** The multer file shape the upload handler receives (disk storage). */
interface UploadedFile {
  originalname: string;
  mimetype: string;
  size: number;
  path: string;
  filename: string;
}

@Controller('notes')
export class NotesController {
  constructor(private readonly notes: NotesService) {}

  // P0 — every route declares its scope. notes.read is display and search;
  // notes.write is create, update, delete, convert, attach and link. An app that
  // the user only allowed to read notes cannot create or alter them.

  @Scopes('notes.read')
  @Get()
  list(@CurrentUser() user: AuthUser, @Query() q: Record<string, string | undefined>) {
    return this.notes.list(user.userId, q);
  }

  @Scopes('notes.write')
  @Post()
  create(@CurrentUser() user: AuthUser, @Body(new ZodValidationPipe(NoteCreateSchema)) body: z.infer<typeof NoteCreateSchema>) {
    return this.notes.create(user.userId, body);
  }

  @Scopes('notes.read')
  @Get('search')
  search(@CurrentUser() user: AuthUser, @Query('q') q: string) {
    return this.notes.search(user.userId, q);
  }

  /** Bulk archive / re-folder for a ticked selection. */
  @Scopes('notes.write')
  @Post('bulk')
  bulk(@CurrentUser() user: AuthUser, @Body(new ZodValidationPipe(NoteBulkSchema)) body: z.infer<typeof NoteBulkSchema>) {
    return this.notes.bulk(user.userId, body);
  }

  @Scopes('notes.read')
  @Get('folders')
  folders(@CurrentUser() user: AuthUser) {
    return this.notes.listFolders(user.userId);
  }

  @Scopes('notes.write')
  @Post('folders')
  createFolder(@CurrentUser() user: AuthUser, @Body(new ZodValidationPipe(FolderCreateSchema)) body: z.infer<typeof FolderCreateSchema>) {
    return this.notes.createFolder(user.userId, body);
  }

  @Scopes('notes.write')
  @UseInterceptors(UuidParamsInterceptor)
  @Delete('folders/:id')
  deleteFolder(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.notes.deleteFolder(user.userId, id);
  }

  @Scopes('notes.read')
  @Get('daily/:date')
  daily(@CurrentUser() user: AuthUser, @Param('date') date: string) {
    return this.notes.daily(user.userId, date);
  }

  @Scopes('notes.read')
  @Get(':id')
  get(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.notes.get(user.userId, id);
  }

  @Scopes('notes.write')
  @Patch(':id')
  update(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body(new ZodValidationPipe(NoteUpdateSchema)) body: z.infer<typeof NoteUpdateSchema>) {
    return this.notes.update(user.userId, id, body);
  }

  @Scopes('notes.write')
  @Delete(':id')
  remove(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.notes.remove(user.userId, id);
  }

  @Scopes('notes.write')
  @Post(':id/convert-to-task')
  convert(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body(new ZodValidationPipe(ConvertToTaskSchema)) body: z.infer<typeof ConvertToTaskSchema>) {
    return this.notes.convertToTask(user.userId, id, body);
  }

  @Scopes('notes.write')
  @Post(':id/convert-and-schedule')
  convertAndSchedule(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(ConvertAndScheduleSchema)) body: z.infer<typeof ConvertAndScheduleSchema>,
  ) {
    return this.notes.convertAndSchedule(user.userId, id, body);
  }

  @Scopes('notes.read')
  @UseInterceptors(UuidParamsInterceptor)
  @Get(':id/revisions')
  revisions(@CurrentUser() user: AuthUser, @Param('id') id: string, @Query() q: Record<string, string | undefined>) {
    return this.notes.listRevisions(user.userId, id, q);
  }

  @Scopes('notes.write')
  @UseInterceptors(UuidParamsInterceptor)
  @Post(':id/revisions/:revisionId/restore')
  restoreRevision(@CurrentUser() user: AuthUser, @Param('id') id: string, @Param('revisionId') revisionId: string) {
    return this.notes.restoreRevision(user.userId, id, revisionId);
  }

  @Scopes('notes.read')
  @Get(':id/attachments')
  attachments(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.notes.listAttachments(user.userId, id);
  }

  @Scopes('notes.write')
  @Post(':id/attachments')
  @UseInterceptors(
    FileInterceptor('file', {
      storage: diskStorage({
        destination: (_req, _file, cb) => {
          const dir = uploadDir();
          mkdirSync(dir, { recursive: true });
          cb(null, dir);
        },
        filename: (_req, file, cb) => cb(null, `${randomUUID()}${extname(file.originalname)}`),
      }),
      limits: { fileSize: 25 * 1024 * 1024 },
    }),
  )
  upload(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @UploadedFile() file: UploadedFile,
  ) {
    return this.notes.addAttachment(user.userId, id, file);
  }

  @Scopes('notes.write')
  @Post(':id/links')
  link(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body(new ZodValidationPipe(NoteLinkSchema)) body: z.infer<typeof NoteLinkSchema>) {
    return this.notes.createLink(user.userId, id, body);
  }
}

@Controller('attachments')
export class AttachmentsController {
  constructor(private readonly notes: NotesService) {}

  @Scopes('notes.write')
  @Delete(':id')
  remove(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.notes.removeAttachment(user.userId, id);
  }
}
