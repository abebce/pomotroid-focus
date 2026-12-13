// Shared TypeScript types for Pomotroid custom desktop edition.

export type RoundType = 'work' | 'short-break' | 'long-break';

export interface TimerState {
  round_type: RoundType;
  previous_round_type: string;
  elapsed_secs: number;
  total_secs: number;
  is_running: boolean;
  is_paused: boolean;
  is_ringing?: boolean;
  work_round_number: number;
  work_rounds_total: number;
  session_work_count: number;
}

export interface Settings {
  time_work_secs: number;
  time_short_break_secs: number;
  time_long_break_secs: number;
  long_break_interval: number;
  short_breaks_enabled: boolean;
  long_breaks_enabled: boolean;
  auto_start_work: boolean;
  auto_start_break: boolean;
  tray_icon_enabled: boolean;
  min_to_tray: boolean;
  min_to_tray_on_close: boolean;
  notifications_enabled: boolean;
  always_on_top: boolean;
  break_always_on_top: boolean;
  volume: number;
  tick_sounds_during_work: boolean;
  tick_sounds_during_break: boolean;
  shortcut_toggle: string;
  shortcut_reset: string;
  shortcut_skip: string;
  shortcut_restart: string;
  websocket_enabled: boolean;
  websocket_port: number;
  theme_mode: string;
  theme_light: string;
  theme_dark: string;
  dial_countdown: boolean;
  language: string;
  verbose_logging: boolean;
  check_for_updates: boolean;
  global_shortcuts_enabled: boolean;
  local_shortcut_toggle: string;
  local_shortcut_reset: string;
  local_shortcut_skip: string;
  local_shortcut_volume_down: string;
  local_shortcut_volume_up: string;
  local_shortcut_mute: string;
  local_shortcut_fullscreen: string;
  ai_api_base_url?: string;
  ai_api_key?: string;
  ai_model?: string;
  ai_interval_secs?: number;
  ai_study_goal?: string;
  ai_camera_source?: 'local' | 'phone';
  ai_camera_device_id?: string;
  ai_camera_label?: string;
  window_expanded?: boolean;
  orb_x?: number | null;
  orb_y?: number | null;
}

export interface PhoneCamStatus {
  running: boolean;
  connected: boolean;
  url: string;
  lanIp: string;
  candidateIps: { name: string; ip: string }[];
  port: number;
  lastSeenMs: number;
  hasFrame: boolean;
  latestFrameAt: number;
}

export type SuperviseStatus = 'idle' | 'studying' | 'away' | 'distracted' | 'paused_manual';

export interface SuperviseState {
  active: boolean;
  status: SuperviseStatus;
  elapsed_secs: number;
  last_reason: string;
  last_check_ms: number;
  distract_streak: number;
  away_streak: number;
  alarm_active: boolean;
  screen_checked: boolean;
  last_error: string;
}

export interface UpdateInfo {
  version: string;
  body: string | null;
  date: string | null;
}

export interface CustomAudioInfo {
  work_alert: string | null;
  short_break_alert: string | null;
  long_break_alert: string | null;
}

export interface Theme {
  name: string;
  colors: Record<string, string>;
  is_custom: boolean;
}

// ---------------------------------------------------------------------------
// Focus-duration centered statistics types
// ---------------------------------------------------------------------------

export interface FocusSession {
  start: number; // epoch ms
  end: number;   // epoch ms
  secs: number;
  note?: string;
}

export interface DailyStats {
  focus_secs: number;
  focus_mins: number;
  session_count: number;
  longest_secs: number;
  by_hour_secs: number[]; // 24 entries, focus seconds in each hour
  sessions: FocusSession[];
}

export interface DayFocusStat {
  date: string; // "YYYY-MM-DD"
  secs: number;
}

export interface StreakInfo {
  current: number;
  longest: number;
}

export interface DetailedStats {
  today: DailyStats;
  week: DayFocusStat[];
  streak: StreakInfo;
}

export interface OverviewStats {
  days: Record<string, number>; // date "YYYY-MM-DD" -> focus seconds
  total_secs: number;
  active_days: number;
  current_streak: number;
  longest_streak: number;
}

export interface DayDetailStats {
  date: string;
  secs: number;
  rounds: number;
  sessions: FocusSession[];
}

export type ScheduleColor = 'focus' | 'green' | 'blue' | 'amber' | 'muted';

export interface ScheduleBlock {
  id: string;
  startMin: number; // 0..1439
  endMin: number;   // 1..1440
  title: string;
  color: ScheduleColor;
  done?: boolean;
}

export interface DaySchedulePayload {
  date: string;
  blocks: ScheduleBlock[];
  isCustom: boolean;
  hasTemplate: boolean;
}
