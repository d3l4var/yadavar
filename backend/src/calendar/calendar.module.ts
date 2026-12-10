import { Module } from '@nestjs/common';
import { CalendarController } from './calendar.controller';
import { CalendarService } from './calendar.service';
import { CalendarExportController } from './calendar-export.controller';
import { CalendarExportService } from './calendar-export.service';
import { LabelsModule } from '../labels/labels.module';

@Module({
  imports: [LabelsModule],
  controllers: [CalendarController, CalendarExportController],
  providers: [CalendarService, CalendarExportService],
  exports: [CalendarService, CalendarExportService],
})
export class CalendarModule {}
