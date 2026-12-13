// Shapes returned by the API. Kept close to the backend payloads.

export type Severity = "critical" | "high" | "moderate" | "low";

export type LikelyCause = {
  source: "rule" | "model" | "none";
  label: string;
  group?: string;
  detail?: string;
  backend?: string;
  probability?: number;
  top?: { group: string; label: string; probability: number }[];
  features?: string;
};

export type IncidentSummary = {
  id: string;
  hazard: string;
  hazard_label: string;
  title: string;
  status: "open" | "closed";
  severity: Severity;
  severity_label: string;
  district: string | null;
  block: string | null;
  place: string | null;
  lat: number | null;
  lon: number | null;
  first_signal_at: string;
  opened_at: string;
  closed_at: string | null;
  elapsed_minutes: number;
  total_ill: number;
  total_deaths: number;
  likely_cause: LikelyCause;
  confirmed_cause: string | null;
  is_simulated: boolean;
};

export type Flag = {
  rule_id: string;
  label: string;
  rule_text: string;
  basis: string;
  matched: string[];
  facts: { label: string; value: string }[];
  joined?: string[];
  totals?: { label: string; value: string }[];
};

export type TaskItem = {
  id: number;
  key: string;
  title: string;
  detail: string;
  owner_role: string;
  due_at: string;
  status: "todo" | "done";
  done_at: string | null;
  done_by: string | null;
  overdue: boolean;
  stage: string | null;
};

export type ClockStage = {
  stage: string;
  label: string;
  at: string | null;
  minutes_from_first_signal: number | null;
  actor: string | null;
  note: string | null;
};

export type TimelineEvent = {
  stage: string;
  label: string;
  at: string;
  actor: string;
  note: string;
  is_simulated: boolean;
};

export type SignalItem = {
  id: string;
  source: string;
  source_label: string;
  channel: string;
  received_at: string;
  text: string;
  extracted: {
    number_ill: number | null;
    deaths: number | null;
    symptoms: string[];
    exposure: string;
    setting: string;
    onset_text: string | null;
    age_group: string | null;
    reporter_type: string;
  };
  symptom_labels: string[];
  extraction_mode: "rules" | "llm";
  redactions: { kind: string; count: number }[];
  district: string | null;
  block: string | null;
  number_ill: number | null;
  deaths: number | null;
  is_simulated: boolean;
};

export type FacilityRoute = {
  facility: string;
  kind: string;
  district: string;
  lat: number;
  lon: number;
  distance_km: number | null;
  item: string;
  item_label: string;
  units: number;
  also: Record<string, number>;
  is_simulated: boolean;
  location_source: string;
};

export type ReadinessFactor = { key: string; label: string; points: number; max: number; detail: string; basis: string };

export type ReadinessItem = {
  item: string;
  label: string;
  role: "key" | "also" | "support";
  units_in_reach: number;
  units_statewide: number;
  nearest: FacilityRoute | null;
  is_simulated: boolean;
};

export type ReadinessPanelData = {
  hazard: string;
  label: string;
  district: string | null;
  score: number;
  band: string;
  factors: ReadinessFactor[];
  items: ReadinessItem[];
  gap: boolean;
  gap_text: string | null;
  reach_km: number;
  is_simulated: boolean;
  real_fact: { text: string; sources: { label: string; url: string }[] } | null;
  /** Sourced facts beside the panel. A secondary one comes from a republished copy of the record. */
  real_facts?: { text: string; sources: { label: string; url: string }[]; secondary: boolean }[];
};

export type Routing = { summary: string; facilities: FacilityRoute[]; gap: boolean; is_simulated: boolean };

export type RecallPerson = {
  id: number;
  label: string;
  phone: string;
  village: string;
  contact_status: "not_contacted" | "contacted" | "at_hospital" | "unreachable";
  feeling: string;
  added_at: string;
  is_simulated: boolean;
};

export type AlertText = {
  language: string;
  headline: string;
  description: string;
  instruction: string;
  review: "source_text" | "needs_review" | "reviewed";
  review_label: string;
};

export type AlertDraft = {
  id: string;
  status: "draft" | "approved";
  template_id: string;
  created_at: string;
  approved_at: string | null;
  texts: Record<string, AlertText>;
};

export type IncidentDetail = IncidentSummary & {
  flag: Flag;
  playbook: { id: string; title: string; summary: string; clinician_note: string; sources: { label: string; url: string }[] };
  tasks: TaskItem[];
  clock: ClockStage[];
  timeline: TimelineEvent[];
  signals: SignalItem[];
  readiness: ReadinessPanelData;
  routing: Routing | null;
  recall: { applies: boolean; total: number; by_status: Record<string, number>; people: RecallPerson[]; note: string };
  alerts: AlertDraft[];
  hostel: { key: string; name: string; residents: number } | null;
  now?: string;
};

export type DistrictSummary = {
  district: string;
  lat: number | null;
  lon: number | null;
  open_incidents: number;
  worst_severity: Severity | null;
  incident_ids: string[];
  readiness: Record<string, { score: number; band: string }>;
  history?: { outbreaks: number; this_month: number };
  /** Census 2011 population (real). */
  population?: number | null;
};

export type Meta = {
  app: string;
  notice: string;
  now: string;
  modes: {
    extraction: { mode: "rules" | "llm"; label: string; model: string | null };
    cause_model: { backend: string | null; available: boolean; label: string };
    voice: { odia_audio: boolean; gnani: boolean; label: string; note: string };
    official_feed: { state: "live" | "cached" | "off"; label?: string; fetched_at?: string; last_ok_at?: string | null };
    operator_login: boolean;
    partner_intake: boolean;
  };
};

export type OfficialAlert = {
  identifier: string;
  title: string;
  headline_en: string | null;
  event: string | null;
  severity: string | null;
  urgency: string | null;
  sender: string | null;
  area_desc: string | null;
  districts: string[];
  published_at: string;
  expires_at: string | null;
  active: boolean;
  link: string;
};

export type OfficialAlerts = {
  state: "live" | "cached" | "off";
  label: string;
  fetched_at: string | null;
  last_ok_at: string | null;
  is_real: boolean;
  source: { name: string; odisha_feed: string; all_india_feed: string };
  odisha: OfficialAlert[];
  newest_odisha_at: string | null;
  all_india: { items: number; published_today_ist: number; latest: OfficialAlert[] };
  health_alerts_in_feed: number;
  note: string;
};

export type SignalResult = {
  signal_id: string;
  received_at: string;
  extraction_mode: "rules" | "llm";
  extracted: SignalItem["extracted"] & { district: string | null; block: string | null; place_text: string | null };
  redactions: { kind: string; count: number }[];
  district: string | null;
  block: string | null;
  syndrome: string | null;
  flagged: boolean;
  rule: Flag | null;
  incident_id: string | null;
  incident_created: boolean;
  incident_title: string | null;
  severity: Severity | null;
  routing: Routing | null;
  is_simulated: boolean;
  stored: boolean;
};

/** GET /readiness: every district against every hazard, one full panel per cell. */
export type ReadinessBoardRow = {
  district: string;
  lat: number | null;
  lon: number | null;
  hazards: Record<string, ReadinessPanelData>;
};

export type ReadinessBoard = {
  hazards: { key: string; label: string }[];
  districts: ReadinessBoardRow[];
  reach_km: number;
  is_simulated: boolean;
  note: string;
};

/** One row of GET /audit: an AI call and what the gateway reported about it. */
export type AiCall = {
  id: number;
  at: string;
  purpose: string;
  backend: string;
  model_requested: string | null;
  model_answered: string | null;
  input_hash: string;
  local_redactions: { kind: string; count: number }[];
  cache_hit: boolean | null;
  gateway_fields_masked: string[] | null;
  receipt_signature: string | null;
  receipt_signing_key_id: string | null;
  ok: boolean;
  error: string | null;
  latency_ms: number | null;
  signal_id: string | null;
};

export type AuditLog = {
  total_calls: number;
  signals_by_extraction_mode: Record<string, number>;
  llm_enabled: boolean;
  calls: AiCall[];
};

export type LearningLoop = { queued: number; label: string; note: string };
