import { Injectable } from '@nestjs/common';
import {
  DiscoveryConnector,
  ConnectorConfig,
  RawEvent,
  ConnectionTestResult,
} from './connector.interface';

/**
 * Eventbrite Connector — Discovery Service §8.2.
 *
 * Fetches events from the Eventbrite REST API. Requires an API key in
 * connector_config.api_key. The endpoint is
 *   GET https://www.eventbriteapi.com/v3/users/me/owned_events/?status=live
 *
 * P3.1 scope: fetch + normalise. P3.2 adds pagination and the scheduler.
 */
/** The slice of the Eventbrite payload this connector actually reads. */
interface EventbriteEvent {
  id: string;
  name?: { text?: string };
  description?: { text?: string };
  category?: string;
  format?: string;
  start?: { utc?: string };
  end?: { utc?: string };
  url?: string;
  venue?: {
    latitude?: string;
    longitude?: string;
    name?: string;
    address?: { localized_address_display?: string };
  };
  ticket_classes?: Array<{ cost?: { value?: number } }>;
}

@Injectable()
export class EventbriteConnector implements DiscoveryConnector {
  readonly connectorType = 'eventbrite';
  private readonly baseUrl = 'https://www.eventbriteapi.com/v3';

  async testConnection(config: ConnectorConfig): Promise<ConnectionTestResult> {
    if (!config.api_key) {
      return { success: false, error: 'api_key is required' };
    }
    try {
      const response = await fetch(`${this.baseUrl}/users/me/`, {
        headers: { Authorization: `Bearer ${config.api_key}` },
        signal: AbortSignal.timeout(10_000),
      });
      return { success: response.ok, statusCode: response.status };
    } catch (err) {
      return { success: false, error: err instanceof Error ? err.message : String(err) };
    }
  }

  async fetch(config: ConnectorConfig, since: Date): Promise<RawEvent[]> {
    if (!config.api_key) {
      throw new Error('api_key is required');
    }
    const url = new URL(`${this.baseUrl}/users/me/owned_events/`);
    url.searchParams.set('status', 'live');
    url.searchParams.set('start_date.range_start', since.toISOString().slice(0, 10));

    const response = await fetch(url.toString(), {
      headers: { Authorization: `Bearer ${config.api_key}` },
      signal: AbortSignal.timeout(30_000),
    });
    if (!response.ok) {
      throw new Error(`Eventbrite fetch failed: ${response.status}`);
    }
    const data = (await response.json()) as { events?: EventbriteEvent[] };
    return (data.events ?? []).map((e) => this.toRaw(e));
  }

  normalize(raw: RawEvent) {
    return {
      source_event_id: String(raw.id),
      title: raw.title,
      description: raw.description,
      event_type: this.mapType(raw.metadata?.category as string),
      start_at: raw.start ?? new Date().toISOString(),
      end_at: raw.end,
      location: raw.location,
      url: raw.url,
      price: raw.price,
      metadata: raw.metadata ?? {},
    };
  }

  private toRaw(e: EventbriteEvent): RawEvent {
    const start = e.start?.utc;
    const end = e.end?.utc;
    const venue = e.venue;
    return {
      id: e.id,
      title: e.name?.text ?? 'Untitled',
      description: e.description?.text,
      type: e.category,
      start,
      end,
      location: venue
        ? {
            lat: venue.latitude ? parseFloat(venue.latitude) : undefined,
            lon: venue.longitude ? parseFloat(venue.longitude) : undefined,
            name: venue.name,
            address: venue.address?.localized_address_display,
          }
        : undefined,
      url: e.url,
      price: e.ticket_classes?.[0]?.cost?.value
        ? Math.round(e.ticket_classes[0].cost.value / 100) // cents → main unit
        : undefined,
      metadata: { category: e.category, format: e.format },
    };
  }

  private mapType(
    category?: string,
  ): 'CINEMA' | 'EXHIBITION' | 'MEETING' | 'CONCERT' | 'CLASS' | 'SOCIAL' | 'OTHER' {
    if (!category) return 'OTHER';
    const c = category.toLowerCase();
    if (c.includes('music') || c.includes('concert')) return 'CONCERT';
    if (c.includes('class') || c.includes('course') || c.includes('workshop')) return 'CLASS';
    if (c.includes('meeting') || c.includes('business')) return 'MEETING';
    if (c.includes('social') || c.includes('community')) return 'SOCIAL';
    if (c.includes('film') || c.includes('cinema')) return 'CINEMA';
    if (c.includes('art') || c.includes('exhibition')) return 'EXHIBITION';
    return 'OTHER';
  }
}
