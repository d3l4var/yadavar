import { Body, Controller, Delete, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { LabelsService, LabelAssignSchema, LabelCreateSchema, LabelUpdateSchema, LabelWorkflowSchema } from './labels.service';
import { ZodValidationPipe } from '../common/http/zod.pipe';
import { AuthUser, CurrentUser } from '../common/auth/current-user.decorator';

@Controller('labels')
export class LabelsController {
  constructor(private readonly labels: LabelsService) {}

  @Get()
  list(@CurrentUser() user: AuthUser, @Query('family') family?: string, @Query('search') search?: string) {
    return this.labels.list(user.userId, family, search);
  }

  @Post()
  create(@CurrentUser() user: AuthUser, @Body(new ZodValidationPipe(LabelCreateSchema)) body: any) {
    return this.labels.create(user.userId, body);
  }

  @Get(':id')
  get(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.labels.get(user.userId, id);
  }

  @Patch(':id')
  update(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body(new ZodValidationPipe(LabelUpdateSchema)) body: any) {
    return this.labels.update(user.userId, id, body);
  }

  @Delete(':id')
  remove(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.labels.remove(user.userId, id);
  }

  @Post(':id/assign')
  assign(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body(new ZodValidationPipe(LabelAssignSchema)) body: any) {
    return this.labels.assign(user.userId, id, body.entity_type, body.entity_id);
  }

  @Delete(':id/assign')
  unassign(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Query('entity_type') entityType: string,
    @Query('entity_id') entityId: string,
  ) {
    return this.labels.unassign(user.userId, id, entityType, entityId);
  }

  @Get(':id/entities')
  entities(@CurrentUser() user: AuthUser, @Param('id') id: string, @Query('entity_type') entityType?: string) {
    return this.labels.entities(user.userId, id, entityType);
  }

  @Post(':id/workflow')
  workflow(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body(new ZodValidationPipe(LabelWorkflowSchema)) body: any) {
    return this.labels.enableWorkflow(user.userId, id, body);
  }
}
