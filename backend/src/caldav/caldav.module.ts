import { Module } from '@nestjs/common';
import { CalDavController } from './caldav.controller';
import { CalendarModule } from '../calendar/calendar.module';

/**
 * CalDAV is a separate module because it authenticates differently from the rest
 * of the API (Basic + feed token, no JWT) and speaks XML rather than JSON. Keeping
 * it apart makes that difference visible instead of hiding it in a calendar
 * controller that otherwise assumes a session.
 */
@Module({
  imports: [CalendarModule],
  controllers: [CalDavController],
})
export class CalDavModule {}
