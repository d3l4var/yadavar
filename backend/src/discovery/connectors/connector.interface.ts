/**
 * Connector interface — Discovery Service §8.1.
 *
 * Every external source type (Eventbrite, Evand, ایسمان, custom HTTP,
 * Telegram channel) implements this interface. The registry maps
 * connector_type strings to instances so the scheduler can pick the
 * right one per source.
 */

export interface ConnectorConfig {
  url?: string;
  api_key?: string;
  headers?: Record<string, string>;
  fetch_interval_hours?: number;
  [key: string]: unknown;
}

export interface RawEvent {
  id: string;
  title: string;
  description?: string;
  type?: string;
  start?: string;
  end?: string;
  location?: {
    lat?: number;
    lon?: number;
    name?: string;
    address?: string;
  };
  url?: string;
  price?: number;
  discount?: number;
  metadata?: Record<string, unknown>;
}

export interface ConnectionTestResult {
  success: boolean;
  statusCode?: number;
  error?: string;
}

export interface ValidationResult {
  valid: boolean;
  errors?: string[];
}

/**
 * A connector fetches raw events from an external source and normalises
 * them into the SuggestedEventIngest shape.
 */
export interface DiscoveryConnector {
  readonly connectorType: string;

  /** Test the connection without saving anything. */
  testConnection(config: ConnectorConfig): Promise<ConnectionTestResult>;

  /** Fetch events since the given date. */
  fetch(config: ConnectorConfig, since: Date): Promise<RawEvent[]>;

  /** Convert a raw event into the ingestion schema. */
  normalize(raw: RawEvent): {
    source_event_id: string;
    title: string;
    description?: string;
    event_type: 'CINEMA' | 'EXHIBITION' | 'MEETING' | 'CONCERT' | 'CLASS' | 'SOCIAL' | 'OTHER';
    start_at: string;
    end_at?: string;
    all_day?: boolean;
    location?: { lat?: number; lon?: number; name?: string; address?: string };
    url?: string;
    price?: number;
    discount_percent?: number;
    metadata?: Record<string, unknown>;
  };

  /** Optional source config validation. */
  validateSource?(config: ConnectorConfig): ValidationResult;
}
