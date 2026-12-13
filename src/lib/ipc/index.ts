// Unified IPC bridge for Pomotroid desktop host.

import type {
  TimerState,
  Settings,
  Theme,
  DetailedStats,
  OverviewStats,
  DayDetailStats,
  DaySchedulePayload,
  ScheduleBlock,
  SuperviseState,
  PhoneCamStatus,
} from '$lib/types';

export type UnlistenFn = () => void;

interface PomoHostBridge {
  invoke: <T = unknown>(cmd: string, args?: Record<string, unknown>) => Promise<T>;
  on: <T = unknown>(event: string, cb: (payload: T) => void) => UnlistenFn;
  winControl: <T = unknown>(action: string, arg?: unknown) => Promise<T>;
}

function host(): PomoHostBridge {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const h = (window as any).pomoHost as PomoHostBridge | undefined;
  if (!h) {
    throw new Error('pomoHost desktop bridge is not available');
  }
  return h;
}

const invoke = <T>(cmd: string, args?: Record<string, unknown>): Promise<T> =>
  host().invoke<T>(cmd, args);

const listen = <T>(event: string, cb: (payload: T) => void): UnlistenFn =>
  host().on<T>(event, cb);

// --- Timer commands ---

export const timerToggle = () => invoke<void>('timer_toggle');
export const timerStartBreak = () => invoke<TimerState>('timer_start_break');
export const timerReset = () => invoke<void>('timer_reset');
export const timerSetMinutes = (minutes: number) =>
  invoke<TimerState>('timer_set_minutes', { minutes });
export const timerStartWithTask = (minutes: number, note: string) =>
  invoke<TimerState>('timer_start_with_task', { minutes, note });
export const getTimerState = () => invoke<TimerState>('timer_get_state');

// --- Settings commands ---

export const getSettings = () => invoke<Settings>('settings_get');
export const setSetting = (key: string, value: string) =>
  invoke<Settings>('settings_set', { key, value });
export const setAiSettings = (payload: {
  ai_api_base_url?: string;
  ai_model?: string;
  ai_api_key?: string;
  ai_interval_secs?: number;
}) => invoke<Settings>('settings_set_ai', payload);
export const resetSettings = () => invoke<Settings>('settings_reset_defaults');

// --- Theme commands ---

export const getThemes = () => invoke<Theme[]>('themes_list');

// --- Notification commands ---

export const notificationShow = (title: string, body: string) =>
  invoke<void>('notification_show', { title, body });

// --- Window commands ---

export const windowShow = () => host().winControl<void>('show');
export const windowMinimize = () => host().winControl<void>('minimize');
export const windowToggleMaximize = () => host().winControl<void>('toggleMaximize');
export const windowClose = () => host().winControl<void>('close');
export const windowIsMaximized = () => host().winControl<boolean>('isMaximized');
export const windowToggleAlwaysOnTop = () => host().winControl<boolean>('toggleAlwaysOnTop');
export const windowGetAlwaysOnTop = () => host().winControl<boolean>('getAlwaysOnTop');
export const windowOpenSettings = () => host().winControl<void>('openSettings');
export const windowGetExpanded = () => host().winControl<boolean>('getExpanded');
export const windowPrepareExpand = () => host().winControl<boolean>('prepareExpand');
export const windowCommitCollapse = () => host().winControl<boolean>('commitCollapse');
export const windowSetExpanded = (expanded: boolean) =>
  host().winControl<boolean>('setExpanded', expanded);
export const windowToggleExpanded = () => host().winControl<boolean>('toggleExpanded');
export const windowEnterOrb = () => host().winControl<void>('enterOrb');
export const windowExitOrb = () => host().winControl<void>('exitOrb');
export const onWindowResized = (cb: () => void): UnlistenFn => listen<void>('window:resized', cb);
export const onWindowExpanded = (
  cb: (payload: { expanded: boolean; animating?: boolean }) => void
): UnlistenFn => listen<{ expanded: boolean; animating?: boolean }>('window:expanded', cb);
export const onOrbHover = (cb: (payload: { hovered: boolean }) => void): UnlistenFn =>
  listen<{ hovered: boolean }>('orb:hover', cb);
export const onOrbAppear = (cb: () => void): UnlistenFn => listen<void>('orb:appear', cb);
export const onUiOpenPanel = (cb: (payload: { mode: string }) => void): UnlistenFn =>
  listen<{ mode: string }>('ui:open-panel', cb);

// --- Sessions & Stats commands ---

export const clearSessionHistory = () => invoke<void>('sessions_clear');
export const sessionUpdateNote = (start: number, note: string, date?: string) =>
  invoke<{ ok: boolean }>('session_update_note', { start, note, date });
export const statsGetDetailed = () => invoke<DetailedStats>('stats_get_detailed');
export const statsGetOverview = () => invoke<OverviewStats>('stats_get_overview');
export const statsGetDayDetail = (date: string) =>
  invoke<DayDetailStats>('stats_get_day_detail', { date });

// --- 24h Daily Schedule commands ---

export const scheduleGetDay = (date?: string) =>
  invoke<DaySchedulePayload>('schedule_get_day', { date });
export const scheduleSaveDay = (
  date: string,
  blocks: ScheduleBlock[],
  saveAsTemplate = false
) => {
  // Always strip Svelte 5 $state proxies into plain objects before crossing Electron structured-clone IPC
  const plainBlocks = blocks.map((b) => ({
    id: String(b.id),
    startMin: Number(b.startMin),
    endMin: Number(b.endMin),
    title: String(b.title),
    color: b.color,
    done: Boolean(b.done),
  }));
  return invoke<DaySchedulePayload>('schedule_save_day', {
    date,
    blocks: plainBlocks,
    saveAsTemplate: Boolean(saveAsTemplate),
  });
};
export const scheduleResetToTemplate = (date: string) =>
  invoke<DaySchedulePayload>('schedule_reset_to_template', { date });

// --- AI Supervision commands ---

export const superviseGetState = () => invoke<SuperviseState>('supervise_get_state');
export const superviseStart = () => invoke<SuperviseState>('supervise_start');
export const superviseTogglePause = () => invoke<SuperviseState>('supervise_toggle_pause');
export const superviseConfirmDistraction = () =>
  invoke<SuperviseState>('supervise_confirm_distraction');
export const superviseStop = () => invoke<SuperviseState>('supervise_stop');
export const superviseAnalyzeFrame = (cameraDataUrl: string, usePhoneCam = false) =>
  invoke<SuperviseState>('supervise_analyze_frame', { cameraDataUrl, usePhoneCam });
export const aiTestConnection = (args?: {
  apiBaseUrl?: string;
  apiKey?: string;
  model?: string;
}) => invoke<{ ok: boolean; message: string }>('ai_test_connection', args || {});

// --- Phone Camera LAN bridge commands ---

export const phoneCamStart = () => invoke<PhoneCamStatus>('phone_cam_start');
export const phoneCamStop = () => invoke<PhoneCamStatus>('phone_cam_stop');
export const phoneCamStatus = () => invoke<PhoneCamStatus>('phone_cam_status');
export const phoneCamSetIp = (ip: string) => invoke<PhoneCamStatus>('phone_cam_set_ip', { ip });
export const phoneCamGetFrame = () =>
  invoke<{ dataUrl: string; at: number }>('phone_cam_get_frame');

// --- Synchronous event listeners (prevents async onMount cleanup races) ---

export const onTimerTick = (
  cb: (payload: { elapsed_secs: number; total_secs: number }) => void
): UnlistenFn => listen<{ elapsed_secs: number; total_secs: number }>('timer:tick', cb);

export const onTimerPaused = (cb: (payload: { elapsed_secs: number }) => void): UnlistenFn =>
  listen<{ elapsed_secs: number }>('timer:paused', cb);

export const onTimerResumed = (cb: (payload: { elapsed_secs: number }) => void): UnlistenFn =>
  listen<{ elapsed_secs: number }>('timer:resumed', cb);

export const onRoundChange = (cb: (state: TimerState) => void): UnlistenFn =>
  listen<TimerState>('timer:round-change', cb);

export const onTimerReset = (cb: (state: TimerState) => void): UnlistenFn =>
  listen<TimerState>('timer:reset', cb);

export const onSettingsChanged = (cb: (settings: Settings) => void): UnlistenFn =>
  listen<Settings>('settings:changed', cb);

export const onThemesChanged = (cb: (themes: Theme[]) => void): UnlistenFn =>
  listen<Theme[]>('themes:changed', cb);

export const onSessionsCleared = (cb: () => void): UnlistenFn =>
  listen<void>('sessions:cleared', cb);

export const onStatsUpdated = (cb: () => void): UnlistenFn => listen<void>('stats:updated', cb);

export const onAlarmState = (cb: (payload: { ringing: boolean }) => void): UnlistenFn =>
  listen<{ ringing: boolean }>('alarm:state', cb);

export const onSuperviseState = (cb: (state: SuperviseState) => void): UnlistenFn =>
  listen<SuperviseState>('supervise:state', cb);

export const onPhoneCamStatus = (cb: (status: PhoneCamStatus) => void): UnlistenFn =>
  listen<PhoneCamStatus>('phonecam:status', cb);

export const onScheduleUpdated = (cb: (payload: { date: string }) => void): UnlistenFn =>
  listen<{ date: string }>('schedule:updated', cb);
