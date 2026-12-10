import { API_BASE, get, post, del } from './api';

// ---------- Types ----------

export interface SuggestedEvent {
  id: string;
  source_id: string;
  source_event_id: string;
  title: string;
  description: string | null;
  event_type: 'CINEMA' | 'EXHIBITION' | 'MEETING' | 'CONCERT' | 'CLASS' | 'SOCIAL' | 'OTHER';
  start_at: string;
  end_at: string | null;
  all_day: boolean;
  location_lat: number | null;
  location_lon: number | null;
  location_name: string | null;
  location_address: string | null;
  url: string | null;
  price: number | null;
  discount_percent: number | null;
  metadata: Record<string, unknown>;
  discovery_metadata: {
    fetchedAt?: string;
    matchScore?: number;
    distance_km?: number;
    reasons?: string[];
    [key: string]: unknown;
  };
  user_decision: 'PENDING' | 'ACCEPTED' | 'REJECTED' | 'SAVED_FOR_LATER';
  decided_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface SuggestedFilters {
  event_type?: string;
  max_distance_km?: number;
  max_price?: number;
  has_discount?: boolean;
  date_from?: string;
  date_to?: string;
  sort?: 'match_score' | 'start_at' | 'distance' | 'price';
  limit?: number;
  cursor?: string;
}

export interface AcceptResult {
  event_id: string;
  calendar_entry_id: string;
  preparation_task_ids: string[];
  followup_note_id: string | null;
}

export interface DiscoverySource {
  id: string;
  source_id: string;
  name: string;
  source_type: 'ACTIVE_CONNECTOR' | 'PASSIVE_INGESTION';
  connector_type: string;
  connector_config: Record<string, unknown>;
  is_enabled: boolean;
  is_user_authorized: boolean;
  rate_limit_per_hour: number;
  last_fetched_at: string | null;
  created_at: string;
}

export interface ServiceToken {
  id: string;
  source_id: string;
  name: string;
  token_prefix: string;
  scopes: string[];
  allowed_ips: string[];
  expires_at: string | null;
  last_used_at: string | null;
  created_at: string;
}

export interface AiAuditEntry {
  id: string;
  timestamp: string;
  actor_type: 'DISCOVERY' | 'PLANNING' | 'AI_ENHANCEMENT' | 'EXTERNAL';
  actor_id: string | null;
  action: 'READ' | 'WRITE' | 'DENIED';
  target_entity: string | null;
  target_id: string | null;
  privacy_level: string | null;
  autonomy_level: string | null;
  reason: string | null;
  metadata: Record<string, unknown> | null;
}

// ---------- Discovery API ----------

export function listSuggested(filters?: SuggestedFilters) {
  const params: Record<string, string | number | boolean | undefined> = {};
  if (filters) {
    if (filters.event_type) params.event_type = filters.event_type;
    if (filters.max_distance_km !== undefined) params.max_distance_km = filters.max_distance_km;
    if (filters.max_price !== undefined) params.max_price = filters.max_price;
    if (filters.has_discount) params.has_discount = 'true';
    if (filters.date_from) params.date_from = filters.date_from;
    if (filters.date_to) params.date_to = filters.date_to;
    if (filters.sort) params.sort = filters.sort;
    if (filters.limit) params.limit = filters.limit;
    if (filters.cursor) params.cursor = filters.cursor;
  }
  const qs = new URLSearchParams(
    Object.entries(params).filter(([, v]) => v !== undefined) as [string, string][],
  ).toString();
  return get<{ data: SuggestedEvent[]; meta?: { pagination?: { cursor: string | null; has_more: boolean } } }>(
    `/events/suggested${qs ? `?${qs}` : ''}`,
  );
}

export function acceptSuggested(id: string, opts?: {
  create_preparation_tasks?: boolean;
  create_followup_note?: boolean;
  commitment_status?: 'TENTATIVE' | 'CONFIRMED';
}) {
  return post<AcceptResult>(`/events/suggested/${id}/accept`, opts ?? {});
}

export function rejectSuggested(id: string, reason?: string) {
  return post<void>(`/events/suggested/${id}/reject`, reason ? { reason } : {});
}

export function saveSuggestedForLater(id: string) {
  return post<void>(`/events/suggested/${id}/save-for-later`);
}

// ---------- Discovery Sources API ----------

export function listSources() {
  return get<{ data: DiscoverySource[] }>('/events/suggested/sources');
}

export function createSource(dto: {
  source_id: string;
  name: string;
  source_type: 'ACTIVE_CONNECTOR' | 'PASSIVE_INGESTION';
  connector_type: string;
  connector_config?: Record<string, unknown>;
  rate_limit_per_hour?: number;
}) {
  return post<DiscoverySource>('/events/suggested/sources', dto);
}

export function revokeSource(id: string) {
  return del<void>(`/events/suggested/sources/${id}`);
}

export function testSource(id: string) {
  return post<{ success: boolean; status_code?: number; error?: string }>(
    `/events/suggested/sources/${id}/test`,
  );
}

// ---------- Service Token API ----------

export function listTokens() {
  return get<{ data: ServiceToken[] }>('/integrations/tokens');
}

export function createToken(dto: {
  source_id: string;
  name: string;
  scopes: string[];
  allowed_ips?: string[];
  expires_at?: string;
}) {
  return post<{
    token_id: string;
    token: string;
    token_prefix: string;
    source_id: string;
    scopes: string[];
    expires_at: string | null;
  }>('/integrations/tokens', dto);
}

export function revokeToken(id: string) {
  return del<void>(`/integrations/tokens/${id}`);
}

// ---------- Calendar Export API ----------

export function generateFeedToken() {
  return post<{ token: string; feed_url: string }>('/calendar/feed-token');
}

export function revokeFeedToken() {
  return del<void>('/calendar/feed-token');
}

export function getCalendarFeedUrl(): string {
  // The feed URL is constructed client-side from the API base + /calendar/feed.ics
  // The token is stored in user preferences and returned by generateFeedToken
  return `${API_BASE.replace('/api/v1', '')}/api/v1/calendar/export.ics`;
}

// ---------- AI Audit Log API ----------

export function getAiAuditLog(params?: {
  from?: string;
  to?: string;
  limit?: number;
  cursor?: string;
}) {
  const qs = new URLSearchParams();
  if (params?.from) qs.set('from', params.from);
  if (params?.to) qs.set('to', params.to);
  if (params?.limit) qs.set('limit', String(params.limit));
  if (params?.cursor) qs.set('cursor', params.cursor);
  return get<{ data: AiAuditEntry[]; meta?: { pagination?: { cursor: string | null; has_more: boolean } } }>(
    `/users/me/ai-audit-log${qs.toString() ? `?${qs.toString()}` : ''}`,
  );
}
