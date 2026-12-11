// Shared TypeScript types for Pomotroid custom desktop edition.

export type RoundType = 'work' | 'short-break' | 'long-break';

export interface TimerState {
  round_type: RoundType;
  previous_round_type: string;
  elapsed_secs: number;
  total_secs: number;
  is_running: boolean;
  is_paused: boolean;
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
