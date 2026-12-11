import { Injectable } from '@nestjs/common';
import {
  DiscoveryConnector,
  ConnectorConfig,
  RawEvent,
  ConnectionTestResult,
  ValidationResult,
} from './connector.interface';
import { safeFetchText } from './safe-fetch';

/** Hard cap on an inbound JSON payload from a custom source (bytes). */
const MAX_RESPONSE_BYTES = 5 * 1024 * 1024;

/**
 * Custom HTTP Connector — Discovery Service §8.2.
 *
 * The simplest connector: any HTTP endpoint that returns a JSON array
 * (or single object) of events. The user provides the URL and optional
 * headers/API key. Normalisation maps the raw shape to SuggestedEventIngest.
 *
 * This is the connector used for "add a custom source" in the UI — it
 * lets users wire in any source without us writing a dedicated connector.
 */
@Injectable()
export class CustomHttpConnector implements DiscoveryConnector {
  readonly connectorType = 'custom_http';

  async testConnection(config: ConnectorConfig): Promise<ConnectionTestResult> {
    if (!config.url) {
      return { success: false, error: 'url is required' };
    }
    try {
      // safeFetchText resolves and pins the address itself; nothing here can
      // reach a private host even if DNS answers differently the second time.
      const result = await safeFetchText(config.url, {
        method: 'HEAD',
        headers: this.buildHeaders(config),
        timeoutMs: 10_000,
      });
      return { success: result.status >= 200 && result.status < 300, statusCode: result.status };
    } catch (err) {
      return { success: false, error: err instanceof Error ? err.message : String(err) };
    }
  }

  async fetch(config: ConnectorConfig, since: Date): Promise<RawEvent[]> {
    if (!config.url) {
      throw new Error('url is required');
    }
    const url = new URL(config.url);
    url.searchParams.set('since', since.toISOString());

    const result = await safeFetchText(url.toString(), {
      headers: this.buildHeaders(config),
      timeoutMs: 30_000,
      maxBytes: MAX_RESPONSE_BYTES,
    });
    if (result.status < 200 || result.status >= 300) {
      throw new Error(`fetch failed: ${result.status}`);
    }
    let data: unknown;
    try {
      data = JSON.parse(result.body);
    } catch {
      throw new Error('response is not valid JSON');
    }
    return Array.isArray(data) ? (data as RawEvent[]) : [data as RawEvent];
  }

  normalize(raw: RawEvent) {
    return {
      source_event_id: String(raw.id),
      title: raw.title,
      description: raw.description,
      event_type: this.mapType(raw.type),
      start_at: raw.start ?? new Date().toISOString(),
      end_at: raw.end,
      location: raw.location,
      url: raw.url,
      price: raw.price,
      discount_percent: raw.discount,
      metadata: raw.metadata ?? {},
    };
  }

  validateSource(config: ConnectorConfig): ValidationResult {
    const errors: string[] = [];
    if (!config.url) errors.push('url is required');
    try {
      new URL(config.url ?? '');
    } catch {
      errors.push('url is not a valid URL');
    }
    return { valid: errors.length === 0, errors };
  }

  private buildHeaders(config: ConnectorConfig): Record<string, string> {
    const headers: Record<string, string> = {
      Accept: 'application/json',
      ...config.headers,
    };
    if (config.api_key) {
      headers.Authorization = `Bearer ${config.api_key}`;
    }
    return headers;
  }

  private mapType(
    type?: string,
  ): 'CINEMA' | 'EXHIBITION' | 'MEETING' | 'CONCERT' | 'CLASS' | 'SOCIAL' | 'OTHER' {
    if (!type) return 'OTHER';
    const upper = type.toUpperCase();
    const valid = [
      'CINEMA', 'EXHIBITION', 'MEETING', 'CONCERT',
      'CLASS', 'SOCIAL', 'OTHER',
    ] as const;
    return (valid as readonly string[]).includes(upper)
      ? (upper as (typeof valid)[number])
      : 'OTHER';
  }
}
