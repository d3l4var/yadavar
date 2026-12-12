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

const UPLOAD_DIR = process.env.STORAGE_DIR ?? join(process.cwd(), 'var', 'uploads');
mkdirSync(UPLOAD_DIR, { recursive: true });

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

  @Scopes('notes.read')
  @Get()
  list(@CurrentUser() user: AuthUser, @Query() q: Record<string, string | undefined>) {
    return this.notes.list(user.userId, q);
  }

  @Post()
  create(@CurrentUser() user: AuthUser, @Body(new ZodValidationPipe(NoteCreateSchema)) body: z.infer<typeof NoteCreateSchema>) {
    return this.notes.create(user.userId, body);
  }

  @Get('search')
  search(@CurrentUser() user: AuthUser, @Query('q') q: string) {
    return this.notes.search(user.userId, q);
  }

  /** Bulk archive / re-folder for a ticked selection. */
  @Post('bulk')
  bulk(@CurrentUser() user: AuthUser, @Body(new ZodValidationPipe(NoteBulkSchema)) body: z.infer<typeof NoteBulkSchema>) {
    return this.notes.bulk(user.userId, body);
  }

  @Get('folders')
  folders(@CurrentUser() user: AuthUser) {
    return this.notes.listFolders(user.userId);
  }

  @Post('folders')
  createFolder(@CurrentUser() user: AuthUser, @Body(new ZodValidationPipe(FolderCreateSchema)) body: z.infer<typeof FolderCreateSchema>) {
    return this.notes.createFolder(user.userId, body);
  }

  @UseInterceptors(UuidParamsInterceptor)
  @Delete('folders/:id')
  deleteFolder(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.notes.deleteFolder(user.userId, id);
  }

  @Get('daily/:date')
  daily(@CurrentUser() user: AuthUser, @Param('date') date: string) {
    return this.notes.daily(user.userId, date);
  }

  @Get(':id')
  get(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.notes.get(user.userId, id);
  }

  @Patch(':id')
  update(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body(new ZodValidationPipe(NoteUpdateSchema)) body: z.infer<typeof NoteUpdateSchema>) {
    return this.notes.update(user.userId, id, body);
  }

  @Delete(':id')
  remove(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.notes.remove(user.userId, id);
  }

  @Post(':id/convert-to-task')
  convert(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body(new ZodValidationPipe(ConvertToTaskSchema)) body: z.infer<typeof ConvertToTaskSchema>) {
    return this.notes.convertToTask(user.userId, id, body);
  }

  @Post(':id/convert-and-schedule')
  convertAndSchedule(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(ConvertAndScheduleSchema)) body: z.infer<typeof ConvertAndScheduleSchema>,
  ) {
    return this.notes.convertAndSchedule(user.userId, id, body);
  }

  @Get(':id/attachments')
  attachments(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.notes.listAttachments(user.userId, id);
  }

  @Post(':id/attachments')
  @UseInterceptors(
    FileInterceptor('file', {
      storage: diskStorage({
        destination: UPLOAD_DIR,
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

  @Post(':id/links')
  link(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body(new ZodValidationPipe(NoteLinkSchema)) body: z.infer<typeof NoteLinkSchema>) {
    return this.notes.createLink(user.userId, id, body);
  }
}

@Controller('attachments')
export class AttachmentsController {
  constructor(private readonly notes: NotesService) {}

  @Delete(':id')
  remove(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.notes.removeAttachment(user.userId, id);
  }
}