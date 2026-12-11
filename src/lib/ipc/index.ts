// Unified IPC bridge for Pomotroid desktop host.

import type {
  TimerState,
  Settings,
  Theme,
  CustomAudioInfo,
  DetailedStats,
  OverviewStats,
  UpdateInfo,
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

const listen = <T>(event: string, cb: (payload: T) => void): Promise<UnlistenFn> =>
  Promise.resolve(host().on<T>(event, cb));

// --- Timer commands ---

export const timerToggle = () => invoke<void>('timer_toggle');
export const timerReset = () => invoke<void>('timer_reset');
export const timerRestartRound = () => invoke<void>('timer_restart_round');
export const timerSkip = () => invoke<void>('timer_skip');
export const timerSetMinutes = (minutes: number) =>
  invoke<TimerState>('timer_set_minutes', { minutes });
export const getTimerState = () => invoke<TimerState>('timer_get_state');

// --- Settings commands ---

export const getSettings = () => invoke<Settings>('settings_get');
export const setSetting = (key: string, value: string) =>
  invoke<Settings>('settings_set', { key, value });
export const resetSettings = () => invoke<Settings>('settings_reset_defaults');
export const reloadShortcuts = () => Promise.resolve();

// --- Theme commands ---

export const getThemes = () => invoke<Theme[]>('themes_list');

// --- Notification commands ---

export const notificationShow = (title: string, body: string) =>
  invoke<void>('notification_show', { title, body });

// --- Window commands ---

export const setWindowVisibility = (visible: boolean) =>
  host().winControl<void>('setVisibility', visible);
export const windowShow = () => host().winControl<void>('show');
export const windowMinimize = () => host().winControl<void>('minimize');
export const windowToggleMaximize = () => host().winControl<void>('toggleMaximize');
export const windowClose = () => host().winControl<void>('close');
export const windowIsMaximized = () => host().winControl<boolean>('isMaximized');
export const windowToggleAlwaysOnTop = () => host().winControl<boolean>('toggleAlwaysOnTop');
export const windowGetAlwaysOnTop = () => host().winControl<boolean>('getAlwaysOnTop');
export const windowOpenSettings = () => host().winControl<void>('openSettings');
export const onWindowResized = (cb: () => void): Promise<UnlistenFn> =>
  listen<void>('window:resized', cb);

// --- Audio & misc stubs ---

export const getCustomAudioInfo = () =>
  Promise.resolve<CustomAudioInfo>({
    work_alert: null,
    short_break_alert: null,
    long_break_alert: null,
  });
export const setCustomAudio = (_cue: string, _srcPath: string) => Promise.resolve('');
export const clearCustomAudio = (_cue: string) => Promise.resolve();
export const openAudioFilePicker = (): Promise<string | null> => Promise.resolve(null);
export const openLogDir = () => Promise.resolve();
export const getLogDir = () => Promise.resolve('');
export const appVersion = () => Promise.resolve('1.7.1');

// --- Sessions & Stats commands ---

export const clearSessionHistory = () => invoke<void>('sessions_clear');
export const statsGetDetailed = () => invoke<DetailedStats>('stats_get_detailed');
export const statsGetOverview = () => invoke<OverviewStats>('stats_get_overview');

// --- Platform & Updater stubs ---

export const accessibilityTrusted = () => Promise.resolve(true);
export const traySupported = () => Promise.resolve(false);
export const checkUpdate = () => Promise.resolve<UpdateInfo | null>(null);
export const installUpdate = () => Promise.resolve();

// --- Event listeners ---

export const onTimerTick = (
  cb: (payload: { elapsed_secs: number; total_secs: number }) => void
): Promise<UnlistenFn> =>
  listen<{ elapsed_secs: number; total_secs: number }>('timer:tick', cb);

export const onTimerPaused = (
  cb: (payload: { elapsed_secs: number }) => void
): Promise<UnlistenFn> => listen<{ elapsed_secs: number }>('timer:paused', cb);

export const onTimerResumed = (
  cb: (payload: { elapsed_secs: number }) => void
): Promise<UnlistenFn> => listen<{ elapsed_secs: number }>('timer:resumed', cb);

export const onRoundChange = (cb: (state: TimerState) => void): Promise<UnlistenFn> =>
  listen<TimerState>('timer:round-change', cb);

export const onTimerReset = (cb: (state: TimerState) => void): Promise<UnlistenFn> =>
  listen<TimerState>('timer:reset', cb);

export const onSettingsChanged = (cb: (settings: Settings) => void): Promise<UnlistenFn> =>
  listen<Settings>('settings:changed', cb);

export const onThemesChanged = (cb: (themes: Theme[]) => void): Promise<UnlistenFn> =>
  listen<Theme[]>('themes:changed', cb);

export const onSessionsCleared = (cb: () => void): Promise<UnlistenFn> =>
  listen<void>('sessions:cleared', cb);

export const onStatsUpdated = (cb: () => void): Promise<UnlistenFn> =>
  listen<void>('stats:updated', cb);
