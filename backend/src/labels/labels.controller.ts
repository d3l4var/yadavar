import { Body, Controller, Delete, Get, Param, Patch, Post, Put, Query } from '@nestjs/common';
import {
  LabelsService,
  LabelAssignSchema,
  LabelCreateSchema,
  LabelEntityTypeSchema,
  LabelUpdateSchema,
  LabelWorkflowSchema,
} from './labels.service';
import type { z } from 'zod';
import type { labeled_entity } from '@prisma/client';
import { LabelProfilesService } from './label-profiles.service';
import { ZodValidationPipe } from '../common/http/zod.pipe';
import { AuthUser, CurrentUser } from '../common/auth/current-user.decorator';

@Controller('labels')
export class LabelsController {
  constructor(private readonly labels: LabelsService, private readonly profiles: LabelProfilesService) {}

  @Get()
  list(@CurrentUser() user: AuthUser, @Query('family') family?: string, @Query('search') search?: string) {
    return this.labels.list(user.userId, family, search);
  }

  @Post()
  create(@CurrentUser() user: AuthUser, @Body(new ZodValidationPipe(LabelCreateSchema)) body: z.infer<typeof LabelCreateSchema>) {
    return this.labels.create(user.userId, body);
  }

  @Get('templates')
  templates() {
    return this.profiles.listTemplates();
  }

  @Post('templates/:templateKey/instantiate')
  instantiateTemplate(@CurrentUser() user: AuthUser, @Param('templateKey') templateKey: string) {
    return this.profiles.instantiate(user.userId, templateKey);
  }

  @Get(':id')
  get(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.labels.get(user.userId, id);
  }

  @Patch(':id')
  update(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(LabelUpdateSchema)) body: z.infer<typeof LabelUpdateSchema>,
  ) {
    return this.labels.update(user.userId, id, body);
  }

  @Delete(':id')
  remove(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.labels.remove(user.userId, id);
  }

  @Get(':id/profile')
  getProfile(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.profiles.getProfile(user.userId, id);
  }

  @Put(':id/profile')
  updateProfile(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() body: unknown) {
    return this.profiles.updateProfile(user.userId, id, body);
  }

  @Get(':id/profile/consents')
  listProfileConsents(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.profiles.listConsents(user.userId, id);
  }

  @Post(':id/profile/consents')
  grantProfileConsent(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() body: unknown) {
    return this.profiles.grantConsent(user.userId, id, body);
  }

  @Delete(':id/profile/consents/:consentId')
  revokeProfileConsent(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Param('consentId') consentId: string,
  ) {
    return this.profiles.revokeConsent(user.userId, id, consentId);
  }

  @Post(':id/assign')
  assign(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(LabelAssignSchema)) body: z.infer<typeof LabelAssignSchema>,
  ) {
    return this.labels.assign(user.userId, id, body.entity_type, body.entity_id);
  }

  @Delete(':id/assign')
  unassign(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    // Validated at the boundary: the service takes the enum, not a string.
    @Query('entity_type', new ZodValidationPipe(LabelEntityTypeSchema)) entityType: labeled_entity,
    @Query('entity_id') entityId: string,
  ) {
    return this.labels.unassign(user.userId, id, entityType, entityId);
  }

  @Get(':id/entities')
  entities(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Query('entity_type', new ZodValidationPipe(LabelEntityTypeSchema.optional())) entityType?: labeled_entity,
  ) {
    return this.labels.entities(user.userId, id, entityType);
  }

  @Post(':id/workflow')
  workflow(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(LabelWorkflowSchema)) body: z.infer<typeof LabelWorkflowSchema>,
  ) {
    return this.labels.enableWorkflow(user.userId, id, body);
  }
}
