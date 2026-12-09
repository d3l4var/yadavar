import { Module } from '@nestjs/common';
import { EventsController } from './events.controller';
import { EventsService } from './events.service';
import { LabelsModule } from '../labels/labels.module';
import { CalendarModule } from '../calendar/calendar.module';

@Module({
  imports: [LabelsModule, CalendarModule],
  controllers: [EventsController],
  providers: [EventsService],
  exports: [EventsService],
})
export class EventsModule {}
