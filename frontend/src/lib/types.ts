// Domain types mirroring 09_TECHNICAL_SPECIFICATIONS/openapi.yaml.
// Numeric columns that the API serialises as strings are typed as `Numeric`.

export type Numeric = number | string | null;

export type TaskStatus =
  | 'INBOX'
  | 'READY'
  | 'SCHEDULED'
  | 'IN_PROGRESS'
  | 'COMPLETED'
  | 'BLOCKED'
  | 'STUCK'
  | 'CANCELED'
  | 'ARCHIVED';

export type PriorityLevel = 'LOW' | 'MEDIUM' | 'HIGH';
export type EnergyLevel = 'LOW' | 'MEDIUM' | 'HIGH';
export type EntryType = 'FIXED_COMMITMENT' | 'FLEXIBLE_ACTIVITY' | 'PROTECTED_TIME' | 'SHARED_COMMITMENT';
export type EventOrigin = 'PERSONAL' | 'EXTERNAL' | 'SUGGESTED';
export type EventStatus =
  | 'SUGGESTED'
  | 'TENTATIVE'
  | 'CONFIRMED'
  | 'IN_PROGRESS'
  | 'COMPLETED'
  | 'CANCELED'
  | 'ARCHIVED';
export type CommitmentStatus = 'TENTATIVE' | 'CONFIRMED';
export type NoteTemplateType = 'TEXT' | 'RESEARCH' | 'IDEA' | 'MEETING' | 'JOURNAL';
export type PrivacyLevel = 'PUBLIC' | 'STANDARD' | 'PRIVATE';
export type LabelFamily =
  | 'SUBJECT'
  | 'PROJECT'
  | 'CONTEXT'
  | 'ENERGY'
  | 'TIME'
  | 'PRIORITY'
  | 'BEHAVIORAL'
  | 'PERSONAL'
  | 'CUSTOM';
export type LabeledEntityType = 'NOTE' | 'TASK' | 'EVENT' | 'CALENDAR_ENTRY' | 'PROJECT';
export type CaptureType = 'auto' | 'task' | 'note';
export type DiscoveryDecision = 'PENDING' | 'ACCEPTED' | 'REJECTED' | 'SAVED_FOR_LATER';
export type ChangeSetStatus =
  | 'PROPOSED'
  | 'AUTO_APPROVED'
  | 'PENDING_USER'
  | 'APPROVED'
  | 'REJECTED'
  | 'APPLIED';
export type ChangeSetTrigger = 'DELAY' | 'CANCEL' | 'RESCHEDULE' | 'CAPACITY_CHANGE' | 'USER_REQUEST';
export type ChangeItemType = 'MOVE' | 'RESCHEDULE' | 'SPLIT' | 'DELETE' | 'INSERT';
export type ImpactLevel = 'LOW' | 'MEDIUM' | 'HIGH';

export interface User {
  id: string;
  email: string;
  display_name?: string | null;
  timezone: string;
  locale: string;
  preferences?: Record<string, unknown> | null;
  status?: string;
  created_at?: string;
}

export interface TokenPair {
  access_token: string;
  refresh_token: string;
  expires_in: number;
}

export interface Label {
  id: string;
  user_id?: string;
  name: string;
  family: LabelFamily;
  color: string | null;
  description: string | null;
  workflow_enabled: boolean;
  is_custom_family?: boolean;
  /** Present only for labels instantiated from a structured profile template. */
  template_key?: 'learning' | 'healthcare' | 'exercise' | 'food' | null;
  created_at?: string;
  /** How many entities carry the label — counted by GET /labels. */
  usage_count?: number;
}

export interface ProgressStep {
  id: string;
  step_number?: number;
  title: string;
  is_completed: boolean;
  completed_at: string | null;
}

export interface Task {
  id: string;
  user_id?: string;
  title: string;
  description: string | null;
  status: TaskStatus;
  user_priority: PriorityLevel | null;
  system_ranking: Numeric;
  execution_readiness: Numeric;
  estimated_duration_minutes: number | null;
  actual_duration_minutes: number | null;
  due_date: string | null;
  preferred_time_window_start?: string | null;
  preferred_time_window_end?: string | null;
  scheduled_slot_id: string | null;
  energy_level: EnergyLevel | null;
  context: string | null;
  parent_task_id: string | null;
  is_recurring: boolean;
  labels: Label[];
  subtasks: Task[];
  progress_steps: ProgressStep[];
  completed_steps: number;
  total_steps: number;
  created_at: string;
  updated_at: string;
  completed_at: string | null;
}

export interface Calendar {
  id: string;
  user_id?: string;
  name: string;
  timezone: string;
  default_view?: string;
  created_at?: string;
  updated_at?: string;
}

export interface CalendarEntry {
  id: string;
  calendar_id: string;
  entry_type: EntryType;
  title: string;
  description: string | null;
  start_at: string;
  end_at: string;
  all_day: boolean;
  is_recurring?: boolean;
  recurrence_pattern_id?: string | null;
  location: string | null;
  metadata?: Record<string, unknown> | null;
  source_entity_type: 'TASK' | 'EVENT' | 'NOTE' | null;
  source_entity_id: string | null;
  confidence: Numeric;
  origin: 'user' | 'planning_engine' | 'automation';
  created_at?: string;
  updated_at?: string;
  labels: Label[];
  /** Tasks and notes that sit inside this block (counted server-side). */
  attached?: { tasks: number; notes: number };
}

/** Tasks and notes attached to one calendar block. */
export interface BlockItems {
  entry_id: string;
  tasks: Array<{
    id: string;
    title: string;
    status: string;
    estimated_duration_minutes: number | null;
    due_date: string | null;
  }>;
  notes: Array<{
    id: string;
    title: string | null;
    template_type: NoteTemplateType;
    updated_at: string;
  }>;
}

export interface EventAttendee {
  id?: string;
  name: string;
  email?: string | null;
  status?: 'PENDING' | 'CONFIRMED' | 'DECLINED';
}

export interface Event {
  id: string;
  user_id?: string;
  title: string;
  description: string | null;
  origin: EventOrigin;
  event_type: string;
  commitment_status: CommitmentStatus;
  status: EventStatus;
  start_at: string | null;
  end_at: string | null;
  all_day: boolean;
  location: string | null;
  calendar_entry_id: string | null;
  is_recurring?: boolean;
  source?: string | null;
  created_at?: string;
  updated_at?: string;
  canceled_at?: string | null;
  event_attendees?: EventAttendee[];
  /** Returned by `GET /events/:id` only. */
  event_preparations?: Array<{ id: string; template_type: string; is_enabled: boolean }>;
  event_followups?: Array<{ id: string; template_type: string; is_enabled: boolean }>;
  labels: Label[];
}

export interface NoteFolder {
  id: string;
  user_id?: string;
  name: string;
  parent_folder_id: string | null;
  created_at?: string;
}

export interface Note {
  id: string;
  user_id?: string;
  title: string | null;
  content: string;
  template_type: NoteTemplateType;
  folder_id: string | null;
  privacy_level: PrivacyLevel;
  ai_analysis_enabled?: boolean;
  is_pinned: boolean;
  labels: Label[];
  created_at: string;
  updated_at: string;
  archived_at: string | null;
}

export interface NoteSearchHit {
  note_id: string;
  title: string | null;
  snippet: string;
  confidence: number | null;
}

export interface Attachment {
  id: string;
  note_id: string | null;
  file_name: string;
  file_type: 'IMAGE' | 'FILE' | 'AUDIO';
  file_size: number;
  mime_type: string;
  created_at: string;
}

export interface SuggestedEvent {
  id: string;
  source: string;
  title: string;
  description: string | null;
  category: string;
  start_at: string;
  end_at: string;
  location: string | null;
  url: string | null;
  discovery_metadata: {
    reasons?: string[];
    match_score?: number;
  } | null;
  user_decision: DiscoveryDecision;
}

export interface ChangeSetItem {
  id: string;
  change_type: ChangeItemType;
  target_entity_type: string;
  target_entity_id: string;
  from_state: Record<string, unknown> | null;
  to_state: Record<string, unknown>;
  reason: string;
  confidence: number;
  impact_level: ImpactLevel;
}

export interface ChangeSet {
  change_set_id: string;
  status: ChangeSetStatus;
  trigger_type: ChangeSetTrigger;
  changes: ChangeSetItem[];
  impact_analysis: {
    side_effects?: string[];
    delay_minutes?: number;
    affected_entities?: { id: string; type: string }[];
    undone?: boolean;
    // P2.3 recovery proposals carry the disruptions and the free windows
    disruptions?: Disruption[];
    free_windows?: Array<{ start: string; end: string }>;
    proposed_count?: number;
  } | null;
  created_at: string;
  decided_at: string | null;
  applied_at: string | null;
}

export interface ContextSnapshot {
  time_context: {
    current_time: string;
    time_of_day: string;
    day_of_week: number;
    timezone?: string;
  };
  energy_context: { current_energy_level: EnergyLevel | null };
  priority_context: {
    urgent_tasks_count: number;
    upcoming_deadlines: { id: string; title: string; due_date: string }[];
  };
  environment_context: { location: string | null };
  capacity_context?: {
    free_minutes_today: number;
    busy_minutes_today: number;
    today_entries: number;
  };
  energy_distribution?: { energy_level: EnergyLevel | null; count: number }[];
}

export type ComponentKey = 'p' | 'd' | 'i' | 'e' | 'h' | 'c';
export type ComponentState = 'known' | 'inferred' | 'unknown';

/** One factor of the ranking score, with its provenance. */
export interface RankingComponent {
  value: number;
  weight: number;
  state: ComponentState;
  raw: unknown;
}

export interface NextAction {
  // legacy fields — still returned, still used elsewhere
  id: string;
  title: string;
  status: TaskStatus;
  context: string | null;
  energy_level: EnergyLevel | null;
  user_priority?: PriorityLevel | null;
  estimated_duration_minutes: number | null;
  due_date: string | null;
  execution_readiness: Numeric;
  system_ranking: Numeric;
  // P2.1 additions
  rank: number;
  score: number;
  confidence: number;
  components: Record<ComponentKey, RankingComponent>;
  reasons: string[];
  flags: string[];
}

export interface CapacityInfo {
  time_minutes: number;
  source: 'WORKING_HOURS' | 'DEFAULT_ASSUMPTION' | 'UNKNOWN';
  confidence: number;
  detail?: { planned_minutes: number; elapsed_minutes: number; busy_minutes: number; break_minutes: number };
}

export interface EnergyInfo {
  minutes: number | null;
  source: 'CHECKIN' | 'UNKNOWN';
}

export interface BlockedTask {
  task_id: string;
  status: TaskStatus;
  unblock_hint: string;
  title?: string;
}

export interface NextActionsResponse {
  context: string | null;
  energy_level: EnergyLevel | null;
  capacity?: CapacityInfo;
  energy?: EnergyInfo;
  weights_version?: number;
  engine_version?: string;
  snapshot_id?: string;
  next_actions: NextAction[];
  blocked?: BlockedTask[];
  excluded?: number;
}

export type FocusLevel = 'SCATTERED' | 'OK' | 'DEEP';

export interface Checkin {
  id: string;
  local_date: string;
  energy: EnergyLevel | null;
  focus: FocusLevel | null;
  minutes_available: number | null;
  skipped: boolean;
}

export interface CheckinTodayResponse {
  checkin: Checkin | null;
  prompt: { should_ask: boolean };
  local_date: string;
}

export type FeedbackAction = 'ACCEPT' | 'REJECT' | 'PICK_OTHER' | 'SNOOZE';
export type FeedbackReason = 'MISFIT' | 'NO_TIME' | 'LOW_ENERGY' | 'BLOCKED' | 'PRIORITY_CHANGED' | 'CONSCIOUS_CHOICE';

export type ExecutionEventKind = 'STARTED' | 'RESUMED' | 'PAUSED' | 'ABANDONED' | 'COMPLETED' | 'BLOCKED';

export interface PlanComparisonItem {
  task_id: string;
  title?: string;
  start_at: string;
  end_at: string;
  minutes: number;
}

export interface PlanComparison {
  method: { type: string; configuration: Record<string, unknown> } | null;
  scheduled_count: number;
  scheduled_minutes: number;
  skipped_count: number;
  items: PlanComparisonItem[];
  skipped: Array<{ task_id: string; reason: string }>;
}

export interface PlanCompareResponse {
  comparisons: PlanComparison[];
  context: {
    now: string;
    timezone: string;
    local_date: string;
    free_windows: Array<{ start: string; end: string }>;
    candidate_count: number;
  };
}

export interface LearningLesson {
  id: string;
  topic: string;
  title_key: string;
  body_key: string;
  step_key: string;
  action_path: string;
  minutes: number;
}

export interface LearningReport {
  lessons: LearningLesson[];
  signals: { kinds: string[]; energy: string | null; open_task_count: number };
  context: { local_date: string; timezone: string };
}

export interface ReentryReport {
  needs_reentry: boolean;
  days_away: number | null;
  last_activity_at: string | null;
  suggestions: Array<{ id: string; title: string; estimated_duration_minutes: number | null; status: string }>;
}

export interface QuickWinsResponse {
  count: number;
  quick_wins: Task[];
}

export interface CaptureResponse {
  entity_type: 'TASK' | 'NOTE';
  entity_id: string;
  entity: Task | Note;
}

export interface AssistAction {
  kind: 'progress_step' | 'micro_start';
  source: 'existing_step' | 'suggested_micro_start';
  progress_step_id: string | null;
  title: string;
  estimated_minutes: number;
  requires_confirmation: boolean;
}

export interface StartAssist {
  task_id: string;
  state: 'ready' | 'all_complete';
  action: AssistAction | null;
}

export interface ContinueAssist {
  task_id: string;
  state: 'ready' | 'all_complete';
  last_completed_step: string | null;
  next_action: AssistAction | null;
  estimated_remaining_minutes: number | null;
}

export interface BreakdownProposal {
  mode: 'ai_suggested';
  requires_confirmation: boolean;
  /** `null` when the step came from the model, which does not invent durations. */
  proposed_subtasks: { title: string; estimated_duration_minutes: number | null }[];
}

/** KAP-7 — the knowledge-grounded breakdown. Suggestions only; nothing is written. */
export interface KnowledgeBreakdown {
  steps: string[] | null;
  sources: { id: string; title: string; source_ref: string | null }[];
  engine: 'llm' | 'template';
  model: string | null;
  fallback_reason?: string;
}

export interface BreakdownResult {
  mode: 'manual';
  subtasks: Task[];
}

export interface PlanningProfile {
  id: string;
  name: string;
  version?: number;
  is_active: boolean;
  methods?: { method_type: string; is_enabled: boolean; configuration?: Record<string, unknown> }[];
  rules?: { rule_type: string; rule_value: Record<string, unknown> }[];
  autonomy_policies?: { change_type: string; autonomy_level: string }[];
}

export interface SuggestStyle {
  suggested_method: string;
  confidence: number;
  reasons: string[];
  stats: { total: number; quickWins: number; overdue: number; withEstimate: number };
}

export interface LabelEntities {
  label_id: string;
  label_name: string;
  entities: {
    notes?: Note[];
    tasks?: Task[];
    events?: Event[];
    calendar_entries?: CalendarEntry[];
    projects?: { id: string; name: string }[];
  };
}

export interface PaginationMeta {
  pagination?: {
    cursor: string | null;
    has_more: boolean;
    total_estimate: number | null;
  };
}

export interface ApiErrorBody {
  code: string;
  message: string;
  details?: unknown;
}


export type DisruptionKind = 'OVERDUE_TASKS' | 'MISSED_BLOCK' | 'CAPACITY_DROP' | 'UNPLANNED_TIME' | 'OVERLOAD';

export interface Disruption {
  kind: DisruptionKind;
  severity: 'low' | 'medium' | 'high';
  message_key: string;
  detail: Record<string, unknown>;
}

export interface DisruptionsResponse {
  disruptions: Disruption[];
  context: {
    now: string;
    timezone: string;
    local_date: string;
    capacity: CapacityInfo;
    free_windows: Array<{ start: string; end: string }>;
  };
}

export interface RecoveryResponse {
  change_set: ChangeSet | null;
  disruptions: Disruption[];
  reason: 'proposed' | 'nothing_to_recover' | 'no_free_time' | 'nothing_fits';
  /** Which planning method shaped this plan (P2.5). */
  method?: { type: PlanningMethodType; configuration: Record<string, unknown>; applied: boolean } | null;
  /** Tasks the method deliberately left out, with the reason. */
  skipped?: { task_id: string; reason: 'not_mit' | 'no_room' | 'blocked' }[];
  context: DisruptionsResponse['context'];
}

export type PlanningMethodType = 'TIME_BLOCKING' | 'MIT' | 'POMODORO' | 'EISENHOWER' | 'ENERGY_BASED' | 'FLEXIBLE';

export interface EstimateModel {
  multiplier: number;
  samples: number;
  median_ratio: number | null;
  clamped: boolean;
  state: 'learned' | 'not_enough_history';
  minimum_samples: number;
}

export interface EstimateResponse {
  model: EstimateModel;
  window_days: number;
}

export interface PatternBucket {
  from: number;
  to: number;
  count: number;
  share: number;
}

export interface WeekdayBucket {
  index: number;
  day: string;
  count: number;
  share: number;
}

export interface Patterns {
  timezone?: string;
  window_days?: number;
  state: 'learned' | 'not_enough_history';
  samples: number;
  minimum_samples: number;
  hourly: PatternBucket[];
  weekday: WeekdayBucket[];
  start_delay_minutes: { median: number | null; samples: number };
}
