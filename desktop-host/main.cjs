const { app, BrowserWindow, ipcMain, protocol, Menu, Notification, session } = require('electron');
const path = require('path');
const fs = require('fs');
const aiSupervisor = require('./aiSupervisor.cjs');
const phoneCam = require('./phoneCamServer.cjs');

const PROJECT_ROOT = path.resolve(__dirname, '..');
const BUILD_DIR = path.join(PROJECT_ROOT, 'build');
const BUILD_THEMES_DIR = path.join(BUILD_DIR, 'themes');
const STATIC_THEMES_DIR = path.join(PROJECT_ROOT, 'static', 'themes');
const ICON_PATH = path.join(__dirname, 'icon.ico');
const LOG_FILE = path.join(PROJECT_ROOT, 'desktop-host', 'runtime.log');
const CAPTURE_DIR = process.env.POMO_CAPTURE_DIR || '';

function resolveThemesDir() {
  if (fs.existsSync(BUILD_THEMES_DIR)) return BUILD_THEMES_DIR;
  return STATIC_THEMES_DIR;
}

function writeLog(msg) {
  try {
    fs.appendFileSync(LOG_FILE, `[${new Date().toISOString()}] ${msg}\n`, 'utf8');
  } catch {}
}

protocol.registerSchemesAsPrivileged([
  {
    scheme: 'pomo',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
      stream: true,
    },
  },
]);

const gotTheLock = CAPTURE_DIR ? true : app.requestSingleInstanceLock();
if (!gotTheLock) {
  app.quit();
}

const MIME_MAP = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.woff2': 'font/woff2',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
};

function todayKey(d = new Date()) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

const STORE_PATH = path.join(app.getPath('userData'), 'pomotroid-custom-store.json');

const DEFAULT_SETTINGS = {
  time_work_secs: 25 * 60,
  time_short_break_secs: 300,
  time_long_break_secs: 900,
  long_break_interval: 1,
  short_breaks_enabled: false,
  long_breaks_enabled: false,
  auto_start_work: false,
  auto_start_break: false,
  tray_icon_enabled: false,
  min_to_tray: false,
  min_to_tray_on_close: false,
  notifications_enabled: true,
  always_on_top: true,
  break_always_on_top: false,
  volume: 0.85,
  tick_sounds_during_work: false,
  tick_sounds_during_break: false,
  shortcut_toggle: '',
  shortcut_reset: '',
  shortcut_skip: '',
  shortcut_restart: '',
  websocket_enabled: false,
  websocket_port: 1314,
  theme_mode: 'dark',
  theme_light: 'Pomotroid Light',
  theme_dark: 'Pomotroid',
  dial_countdown: true,
  language: 'zh',
  verbose_logging: false,
  check_for_updates: false,
  global_shortcuts_enabled: false,
  local_shortcut_toggle: ' ',
  local_shortcut_reset: '',
  local_shortcut_skip: '',
  local_shortcut_volume_down: '',
  local_shortcut_volume_up: '',
  local_shortcut_mute: '',
  local_shortcut_fullscreen: '',
  ai_api_base_url: 'https://generativelanguage.googleapis.com/v1beta/openai',
  ai_api_key: '',
  ai_model: 'gemini-2.5-flash',
  ai_interval_secs: 30,
  ai_study_goal: '',
  ai_camera_source: 'local',
};

let store = {
  settings: { ...DEFAULT_SETTINGS },
  // days[YYYY-MM-DD] = { secs, rounds, byHourSecs: number[24], sessions: [{start, end, secs}] }
  days: {},
};

function loadStore() {
  try {
    if (fs.existsSync(STORE_PATH)) {
      const raw = fs.readFileSync(STORE_PATH, 'utf8');
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') {
        store.settings = {
          ...DEFAULT_SETTINGS,
          ...(parsed.settings || {}),
          language: 'zh',
        };
        if (typeof parsed.settings?.always_on_top === 'boolean') {
          store.settings.always_on_top = parsed.settings.always_on_top;
        }
        if (parsed.days && typeof parsed.days === 'object') {
          store.days = parsed.days;
        }
      }
    }
  } catch (err) {
    writeLog(`loadStore error: ${err?.message || err}`);
    try {
      if (fs.existsSync(STORE_PATH)) {
        const stamp = new Date().toISOString().replace(/[:.]/g, '-');
        const backupPath = path.join(
          path.dirname(STORE_PATH),
          `pomotroid-custom-store.corrupt.${stamp}.json`
        );
        fs.copyFileSync(STORE_PATH, backupPath);
        writeLog(`Backed up corrupt store to ${backupPath}`);
      }
    } catch (backupErr) {
      writeLog(`Backup corrupt store failed: ${backupErr?.message || backupErr}`);
    }
  }
}

function saveStore() {
  if (CAPTURE_DIR) return; // do not mutate real store during visual self-test captures
  const tmpPath = `${STORE_PATH}.tmp`;
  try {
    fs.mkdirSync(path.dirname(STORE_PATH), { recursive: true });
    fs.writeFileSync(tmpPath, JSON.stringify(store, null, 2), 'utf8');
    fs.renameSync(tmpPath, STORE_PATH);
  } catch (err) {
    writeLog(`saveStore error: ${err?.message || err}`);
    try {
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
    } catch {}
  }
}

function ensureDay(key) {
  if (!store.days[key]) {
    store.days[key] = {
      secs: 0,
      rounds: 0,
      byHourSecs: new Array(24).fill(0),
      sessions: [],
    };
  }
  const d = store.days[key];
  if (!Array.isArray(d.byHourSecs) || d.byHourSecs.length !== 24) {
    d.byHourSecs = new Array(24).fill(0);
    // Migrate older byHour (rounds) roughly if present
    if (Array.isArray(d.byHour) && d.byHour.length === 24 && d.secs > 0) {
      const sumR = d.byHour.reduce((a, b) => a + b, 0);
      if (sumR > 0) {
        for (let h = 0; h < 24; h++) {
          if (d.byHour[h] > 0) d.byHourSecs[h] = Math.round((d.byHour[h] / sumR) * d.secs);
        }
      }
    }
  }
  if (!Array.isArray(d.sessions)) {
    d.sessions = [];
  }
  return d;
}

function loadThemes() {
  const list = [];
  const themesDir = resolveThemesDir();
  try {
    const files = fs.readdirSync(themesDir).filter((f) => f.endsWith('.json'));
    for (const file of files) {
      try {
        const raw = JSON.parse(fs.readFileSync(path.join(themesDir, file), 'utf8'));
        if (raw && raw.name && raw.colors) {
          list.push({ name: raw.name, colors: raw.colors, is_custom: false });
        }
      } catch {}
    }
  } catch (err) {
    writeLog(`loadThemes error: ${err?.message || err}`);
  }
  list.sort((a, b) => a.name.localeCompare(b.name));
  return list;
}

let mainWindow = null;
let settingsWindow = null;

function broadcast(event, payload) {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) {
      win.webContents.send('host:event', { event, payload });
    }
  }
}

function applyAlwaysOnTop(flag) {
  store.settings.always_on_top = Boolean(flag);
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.setAlwaysOnTop(store.settings.always_on_top, store.settings.always_on_top ? 'floating' : 'normal');
  }
  if (settingsWindow && !settingsWindow.isDestroyed()) {
    settingsWindow.setAlwaysOnTop(store.settings.always_on_top, store.settings.always_on_top ? 'floating' : 'normal');
  }
  saveStore();
  broadcast('settings:changed', { ...store.settings });
  return store.settings.always_on_top;
}

// --- Focus Timer Engine ---
const BREAK_DURATION_SECS = 15 * 60;

let timer = {
  round_type: 'work',
  previous_round_type: '',
  elapsed_secs: 0,
  total_secs: 25 * 60,
  is_running: false,
  is_paused: false,
  is_ringing: false,
  work_round_number: 1,
  work_rounds_total: 1,
  session_work_count: 1,
};

let tickHandle = null;
let segmentStartMs = null;
let segmentElapsedSecs = 0;
let segmentNote = '';
let segmentDateKey = null;
let unsavedTicks = 0;

function snapshot() {
  return { ...timer };
}

function stopRinging(notifyRenderer = true) {
  const wasRinging = timer.is_ringing;
  timer.is_ringing = false;
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.flashFrame(false);
  }
  if (notifyRenderer && wasRinging) {
    broadcast('audio:stop', null);
  }
  if (wasRinging) {
    broadcast('alarm:state', { ringing: false });
  }
  return wasRinging;
}

function flushActiveSegment(minSecs = 15, overrideDateKey = null) {
  let flushed = false;
  if (segmentStartMs !== null && segmentElapsedSecs >= minSecs) {
    const endMs = Date.now();
    const key = overrideDateKey || segmentDateKey || todayKey(new Date(endMs));
    const dayRec = ensureDay(key);
    dayRec.sessions.push({
      start: segmentStartMs,
      end: endMs,
      secs: segmentElapsedSecs,
      note: segmentNote || '',
    });
    saveStore();
    flushed = true;
  }
  segmentStartMs = null;
  segmentElapsedSecs = 0;
  segmentNote = '';
  segmentDateKey = null;
  return flushed;
}

function recordFocusSecond(now, defaultNote = '') {
  const key = todayKey(now);
  if (segmentStartMs !== null && segmentDateKey && segmentDateKey !== key) {
    // Crossed midnight (00:00): split segment cleanly so yesterday & today stats stay consistent
    const prevNote = segmentNote;
    flushActiveSegment(1, segmentDateKey);
    segmentStartMs = now.getTime();
    segmentElapsedSecs = 0;
    segmentDateKey = key;
    segmentNote = prevNote || defaultNote;
  } else if (segmentStartMs === null) {
    segmentStartMs = now.getTime();
    segmentElapsedSecs = 0;
    segmentDateKey = key;
    segmentNote = defaultNote;
  }

  segmentElapsedSecs += 1;
  const dayRec = ensureDay(key);
  dayRec.secs += 1;
  dayRec.byHourSecs[now.getHours()] = (dayRec.byHourSecs[now.getHours()] || 0) + 1;
  return dayRec;
}

function stopTickLoop() {
  if (tickHandle) {
    clearInterval(tickHandle);
    tickHandle = null;
  }
}

function startTickLoop() {
  stopTickLoop();
  if (timer.round_type === 'work' && segmentStartMs === null) {
    const now = new Date();
    segmentStartMs = now.getTime();
    segmentElapsedSecs = 0;
    segmentDateKey = todayKey(now);
    segmentNote = '';
  }
  tickHandle = setInterval(() => {
    if (!timer.is_running) return;
    timer.elapsed_secs += 1;

    const isWork = timer.round_type === 'work';
    let dayRec = null;
    if (isWork) {
      dayRec = recordFocusSecond(new Date(), '');
      unsavedTicks += 1;
    }

    if (timer.elapsed_secs >= timer.total_secs) {
      stopTickLoop();
      const completedType = timer.round_type;
      if (isWork && dayRec) {
        dayRec.rounds = (dayRec.rounds || 0) + 1;
        flushActiveSegment(1);
        saveStore();
        unsavedTicks = 0;
        timer.session_work_count += 1;
      }

      timer.is_running = false;
      timer.is_paused = false;
      timer.elapsed_secs = 0;
      timer.previous_round_type = completedType;
      timer.round_type = 'work';
      timer.total_secs = store.settings.time_work_secs || 25 * 60;
      timer.is_ringing = true;

      const soundFile =
        completedType === 'short-break' ? '/audio/alert-short-break.mp3' : '/audio/alert-work.mp3';

      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.flashFrame(true);
        mainWindow.webContents.send('host:event', {
          event: 'audio:alert',
          payload: { volume: store.settings.volume, sound: soundFile, repeats: 6, gapMs: 450 },
        });
      }
      broadcast('alarm:state', { ringing: true });
      broadcast('timer:round-change', snapshot());
      if (isWork) {
        broadcast('stats:updated', null);
      }
    } else {
      broadcast('timer:tick', {
        elapsed_secs: timer.elapsed_secs,
        total_secs: timer.total_secs,
      });
      if (isWork && unsavedTicks >= 15) {
        saveStore();
        unsavedTicks = 0;
        broadcast('stats:updated', null);
      }
    }
  }, 1000);
}

// --- AI Supervision Forward-Timer Engine ---
let supervise = {
  active: false,
  status: 'idle', // 'idle' | 'studying' | 'away' | 'distracted' | 'paused_manual'
  elapsed_secs: 0,
  last_reason: '',
  last_check_ms: 0,
  distract_streak: 0,
  away_streak: 0,
  alarm_active: false,
  screen_checked: false,
  last_error: '',
};

let superviseTickHandle = null;
let superviseUnsavedTicks = 0;
let superviseSessionId = 0;
let superviseAnalyzing = false;
let superviseAbortController = null;

function superviseSnapshot() {
  return { ...supervise };
}

function broadcastSupervise() {
  broadcast('supervise:state', superviseSnapshot());
}

function stopSuperviseTickLoop() {
  if (superviseTickHandle) {
    clearInterval(superviseTickHandle);
    superviseTickHandle = null;
  }
}

function getDefaultSuperviseNote() {
  const goal = String(store.settings.ai_study_goal || '').trim();
  return goal ? `AI 监督 · ${goal}` : 'AI 监督';
}

function startSuperviseTickLoop() {
  stopSuperviseTickLoop();
  if (segmentStartMs === null) {
    const now = new Date();
    segmentStartMs = now.getTime();
    segmentElapsedSecs = 0;
    segmentDateKey = todayKey(now);
    segmentNote = getDefaultSuperviseNote();
  }
  superviseTickHandle = setInterval(() => {
    if (!supervise.active || supervise.status !== 'studying' || supervise.alarm_active) return;
    supervise.elapsed_secs += 1;
    recordFocusSecond(new Date(), getDefaultSuperviseNote());
    superviseUnsavedTicks += 1;

    broadcastSupervise();
    if (superviseUnsavedTicks >= 15) {
      saveStore();
      superviseUnsavedTicks = 0;
      broadcast('stats:updated', null);
    }
  }, 1000);
}

function stopSuperviseAlarm() {
  const wasActive = supervise.alarm_active;
  supervise.alarm_active = false;
  if (wasActive) {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.flashFrame(false);
    }
    broadcast('audio:stop', null);
  }
}

function stopSuperviseSession() {
  if (!supervise.active && !supervise.alarm_active && !superviseAnalyzing) return;
  superviseSessionId += 1;
  if (superviseAbortController) {
    try {
      superviseAbortController.abort();
    } catch {}
    superviseAbortController = null;
  }
  superviseAnalyzing = false;
  stopSuperviseAlarm();
  stopSuperviseTickLoop();
  const flushed = flushActiveSegment(15);
  if (!flushed && superviseUnsavedTicks > 0) {
    saveStore();
  }
  superviseUnsavedTicks = 0;
  supervise = {
    active: false,
    status: 'idle',
    elapsed_secs: 0,
    last_reason: '',
    last_check_ms: 0,
    distract_streak: 0,
    away_streak: 0,
    alarm_active: false,
    screen_checked: false,
    last_error: '',
  };
  broadcastSupervise();
  broadcast('stats:updated', null);
}

function resetPomodoroToIdle() {
  stopRinging(true);
  stopTickLoop();
  if (timer.round_type === 'work') {
    const flushed = flushActiveSegment(15);
    if (!flushed && unsavedTicks > 0) {
      saveStore();
    }
    unsavedTicks = 0;
  }
  timer.round_type = 'work';
  timer.total_secs = store.settings.time_work_secs || 25 * 60;
  timer.is_running = false;
  timer.is_paused = false;
  timer.elapsed_secs = 0;
}

// --- Statistics Computation ---
function isActiveDay(dayObj) {
  return Boolean(dayObj && (dayObj.secs || 0) >= 60);
}

function computeStreaks() {
  const allKeys = Object.keys(store.days).filter((k) => isActiveDay(store.days[k])).sort();
  if (allKeys.length === 0) return { current: 0, longest: 0 };

  let longest = 1;
  let run = 1;
  for (let i = 1; i < allKeys.length; i++) {
    const prev = new Date(allKeys[i - 1] + 'T00:00:00');
    const curr = new Date(allKeys[i] + 'T00:00:00');
    const diffDays = Math.round((curr - prev) / 86400000);
    if (diffDays === 1) {
      run += 1;
      if (run > longest) longest = run;
    } else if (diffDays > 1) {
      run = 1;
    }
  }

  let current = 0;
  const cursor = new Date();
  cursor.setHours(0, 0, 0, 0);
  if (!isActiveDay(store.days[todayKey(cursor)])) {
    cursor.setDate(cursor.getDate() - 1);
  }
  while (isActiveDay(store.days[todayKey(cursor)])) {
    current += 1;
    cursor.setDate(cursor.getDate() - 1);
  }

  return { current, longest: Math.max(longest, current) };
}

function getDetailedStats() {
  const tKey = todayKey();
  const t = store.days[tKey] ? ensureDay(tKey) : { secs: 0, rounds: 0, byHourSecs: new Array(24).fill(0), sessions: [] };
  const focusSecs = Math.floor(t.secs || 0);
  const focusMins = Math.floor(focusSecs / 60);

  const sessions = (t.sessions || []).map((s) => ({
    start: s.start,
    end: s.end,
    secs: s.secs,
    note: s.note || '',
  }));
  if (segmentStartMs !== null && segmentElapsedSecs >= 15 && (!segmentDateKey || segmentDateKey === tKey)) {
    sessions.push({
      start: segmentStartMs,
      end: Date.now(),
      secs: segmentElapsedSecs,
      note: segmentNote || '',
    });
  }

  const sessionCount = sessions.length > 0 ? sessions.length : focusMins > 0 ? 1 : 0;
  let longestSecs = 0;
  for (const s of sessions) {
    if ((s.secs || 0) > longestSecs) longestSecs = s.secs;
  }
  if (longestSecs === 0 && focusSecs > 0) longestSecs = focusSecs;

  const week = [];
  const base = new Date();
  base.setHours(0, 0, 0, 0);
  for (let i = 6; i >= 0; i--) {
    const d = new Date(base);
    d.setDate(base.getDate() - i);
    const k = todayKey(d);
    const rec = store.days[k];
    week.push({ date: k, secs: rec ? Math.floor(rec.secs || 0) : 0 });
  }

  return {
    today: {
      focus_secs: focusSecs,
      focus_mins: focusMins,
      session_count: sessionCount,
      longest_secs: longestSecs,
      by_hour_secs: [...t.byHourSecs],
      sessions: sessions.slice().reverse(),
    },
    week,
    streak: computeStreaks(),
  };
}

function getOverviewStats() {
  const days = {};
  let totalSecs = 0;
  let activeDays = 0;
  for (const [k, rec] of Object.entries(store.days)) {
    const s = Math.floor(rec?.secs || 0);
    if (s > 0) {
      days[k] = s;
      totalSecs += s;
      if (s >= 60) activeDays += 1;
    }
  }
  const streaks = computeStreaks();
  return {
    days,
    total_secs: totalSecs,
    active_days: activeDays,
    current_streak: streaks.current,
    longest_streak: streaks.longest,
  };
}

// --- Windows ---
function createMainWindow() {
  Menu.setApplicationMenu(null);

  mainWindow = new BrowserWindow({
    width: 860,
    height: 500,
    minWidth: 740,
    minHeight: 450,
    frame: false,
    show: false,
    alwaysOnTop: store.settings.always_on_top,
    icon: fs.existsSync(ICON_PATH) ? ICON_PATH : undefined,
    title: 'Pomotroid',
    backgroundColor: '#2f384b',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  if (store.settings.always_on_top) {
    mainWindow.setAlwaysOnTop(true, 'floating');
  }

  mainWindow.once('ready-to-show', () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.show();
      mainWindow.focus();
      writeLog('mainWindow shown via ready-to-show');
      if (CAPTURE_DIR) {
        runVisualSelfTest().catch((e) => {
          writeLog(`capture error: ${e}`);
          app.quit();
        });
      }
    }
  });

  mainWindow.webContents.on('console-message', (_e, level, message) => {
    if (level >= 2) writeLog(`[renderer:${level}] ${message}`);
  });

  const sendResize = () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('host:event', { event: 'window:resized', payload: null });
    }
  };
  mainWindow.on('maximize', sendResize);
  mainWindow.on('unmaximize', sendResize);
  mainWindow.on('resize', sendResize);
  mainWindow.on('focus', () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.flashFrame(false);
    }
  });

  mainWindow.on('closed', () => {
    flushActiveSegment(60);
    saveStore();
    mainWindow = null;
    if (settingsWindow && !settingsWindow.isDestroyed()) {
      settingsWindow.close();
    }
  });

  mainWindow.loadURL('pomo://app/');
}

function openSettingsWindow() {
  if (settingsWindow && !settingsWindow.isDestroyed()) {
    settingsWindow.show();
    settingsWindow.focus();
    return;
  }

  settingsWindow = new BrowserWindow({
    width: 480,
    height: 560,
    frame: false,
    show: false,
    resizable: false,
    alwaysOnTop: store.settings.always_on_top,
    icon: fs.existsSync(ICON_PATH) ? ICON_PATH : undefined,
    title: 'Pomotroid — 外观',
    backgroundColor: '#2f384b',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  if (store.settings.always_on_top) {
    settingsWindow.setAlwaysOnTop(true, 'floating');
  }
  settingsWindow.once('ready-to-show', () => {
    if (settingsWindow && !settingsWindow.isDestroyed()) {
      settingsWindow.show();
      settingsWindow.focus();
    }
  });
  settingsWindow.on('closed', () => {
    settingsWindow = null;
  });

  settingsWindow.loadURL('pomo://app/settings');
}

// Optional automated visual inspection helper (only runs when POMO_CAPTURE_DIR env var is set)
async function runVisualSelfTest() {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  fs.mkdirSync(CAPTURE_DIR, { recursive: true });

  // Inject realistic preview data only into in-memory store for visual inspection
  const now = new Date();
  const sampleDays = [
    { offset: 0, secs: 5100, sessions: [
      { h: 9, m: 15, dur: 25 * 60 },
      { h: 10, m: 30, dur: 35 * 60 },
      { h: 14, m: 10, dur: 25 * 60 },
    ]},
    { offset: 1, secs: 4200 },
    { offset: 2, secs: 7800 },
    { offset: 3, secs: 2400 },
    { offset: 4, secs: 0 },
    { offset: 5, secs: 6300 },
    { offset: 6, secs: 3600 },
    { offset: 9, secs: 5400 },
    { offset: 11, secs: 9000 },
    { offset: 35, secs: 7200 },
    { offset: 62, secs: 5400 },
    { offset: 95, secs: 10800 },
    { offset: 140, secs: 4500 },
  ];
  for (const s of sampleDays) {
    const dt = new Date(now);
    dt.setDate(now.getDate() - s.offset);
    const k = todayKey(dt);
    const byHourSecs = new Array(24).fill(0);
    const sessions = [];
    if (s.sessions) {
      for (const seg of s.sessions) {
        const st = new Date(dt.getFullYear(), dt.getMonth(), dt.getDate(), seg.h, seg.m, 0).getTime();
        sessions.push({ start: st, end: st + seg.dur * 1000, secs: seg.dur });
        byHourSecs[seg.h] += seg.dur;
      }
    }
    store.days[k] = { secs: s.secs, rounds: Math.max(1, Math.floor(s.secs / 1500)), byHourSecs, sessions };
  }
  broadcast('stats:updated', null);

  await sleep(700);
  const snap1 = await mainWindow.webContents.capturePage();
  fs.writeFileSync(path.join(CAPTURE_DIR, '01-main.png'), snap1.toPNG());

  // Click stats button in titlebar
  await mainWindow.webContents.executeJavaScript(`document.querySelector('button[aria-label="Statistics"]')?.click();`);
  await sleep(600);
  fs.writeFileSync(path.join(CAPTURE_DIR, '02-stats-today.png'), (await mainWindow.webContents.capturePage()).toPNG());

  // Click Week tab
  await mainWindow.webContents.executeJavaScript(`Array.from(document.querySelectorAll('.stats-overlay .tab'))[1]?.click();`);
  await sleep(600);
  fs.writeFileSync(path.join(CAPTURE_DIR, '03-stats-week.png'), (await mainWindow.webContents.capturePage()).toPNG());

  // Click Total (Month) tab
  await mainWindow.webContents.executeJavaScript(`Array.from(document.querySelectorAll('.stats-overlay .tab'))[2]?.click();`);
  await sleep(600);
  fs.writeFileSync(path.join(CAPTURE_DIR, '04-stats-total-month.png'), (await mainWindow.webContents.capturePage()).toPNG());

  // Switch Total view to Year mode
  await mainWindow.webContents.executeJavaScript(`document.querySelector('.mode-pill[data-mode="year"]')?.click();`);
  await sleep(600);
  fs.writeFileSync(path.join(CAPTURE_DIR, '05-stats-total-year.png'), (await mainWindow.webContents.capturePage()).toPNG());

  writeLog('visual captures completed');
  app.quit();
}

app.on('second-instance', () => {
  if (mainWindow && !mainWindow.isDestroyed()) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
  }
});

ipcMain.handle('pomo:win', (event, action, arg) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  if (!win || win.isDestroyed()) return null;

  switch (action) {
    case 'show':
      win.show();
      return;
    case 'minimize':
      win.minimize();
      return;
    case 'toggleMaximize':
      if (win.isMaximized()) win.unmaximize();
      else win.maximize();
      return;
    case 'close':
      win.close();
      return;
    case 'isMaximized':
      return win.isMaximized();
    case 'toggleAlwaysOnTop':
      return applyAlwaysOnTop(!store.settings.always_on_top);
    case 'getAlwaysOnTop':
      return store.settings.always_on_top;
    case 'setVisibility':
      if (arg) win.show();
      else win.minimize();
      return;
    case 'openSettings':
      openSettingsWindow();
      return;
    default:
      return null;
  }
});

ipcMain.handle('pomo:invoke', (_event, cmd, args) => {
  switch (cmd) {
    case 'timer_get_state':
      return snapshot();

    case 'timer_toggle':
      if (supervise.active) {
        stopSuperviseSession();
      }
      if (timer.is_ringing) {
        stopRinging(true);
        return;
      }
      if (timer.is_running) {
        timer.is_running = false;
        timer.is_paused = true;
        stopTickLoop();
        if (timer.round_type === 'work' && unsavedTicks > 0) {
          saveStore();
          unsavedTicks = 0;
          broadcast('stats:updated', null);
        }
        broadcast('timer:paused', { elapsed_secs: timer.elapsed_secs });
      } else {
        timer.is_running = true;
        timer.is_paused = false;
        startTickLoop();
        broadcast('timer:resumed', { elapsed_secs: timer.elapsed_secs });
      }
      return;

    case 'timer_start_break': {
      if (supervise.active) {
        stopSuperviseSession();
      }
      resetPomodoroToIdle();
      timer.round_type = 'short-break';
      timer.total_secs = BREAK_DURATION_SECS;
      timer.elapsed_secs = 0;
      timer.is_running = true;
      timer.is_paused = false;
      startTickLoop();
      const snap = snapshot();
      broadcast('timer:reset', snap);
      broadcast('stats:updated', null);
      return snap;
    }

    case 'alarm_finished':
      stopRinging(false);
      if (supervise.alarm_active) {
        stopSuperviseAlarm();
        broadcastSupervise();
      }
      return;

    case 'timer_reset':
    case 'timer_restart_round':
      if (supervise.active) {
        stopSuperviseSession();
      }
      resetPomodoroToIdle();
      broadcast('timer:reset', snapshot());
      broadcast('stats:updated', null);
      return;

    case 'timer_set_minutes': {
      if (supervise.active) {
        stopSuperviseSession();
      }
      const mins = Math.max(1, Math.min(180, Math.round(Number(args.minutes) || 25)));
      resetPomodoroToIdle();
      store.settings.time_work_secs = mins * 60;
      timer.total_secs = mins * 60;
      saveStore();
      const snap = snapshot();
      broadcast('timer:reset', snap);
      broadcast('stats:updated', null);
      return snap;
    }

    case 'settings_get':
      return { ...store.settings };

    case 'settings_set': {
      const { key, value } = args;
      if (key === 'theme_mode') store.settings.theme_mode = String(value);
      else if (key === 'theme_light') store.settings.theme_light = String(value);
      else if (key === 'theme_dark') store.settings.theme_dark = String(value);
      else if (key === 'always_on_top') {
        applyAlwaysOnTop(value === 'true' || value === true);
        return { ...store.settings };
      } else if (key === 'ai_api_base_url') store.settings.ai_api_base_url = String(value).trim();
      else if (key === 'ai_api_key') store.settings.ai_api_key = String(value).trim();
      else if (key === 'ai_model') store.settings.ai_model = String(value).trim();
      else if (key === 'ai_interval_secs') {
        const secs = Math.max(15, Math.min(120, Math.round(Number(value) || 30)));
        store.settings.ai_interval_secs = secs;
      } else if (key === 'ai_study_goal') {
        store.settings.ai_study_goal = String(value).trim().slice(0, 60);
      } else if (key === 'ai_camera_source') {
        store.settings.ai_camera_source = value === 'phone' ? 'phone' : 'local';
      }
      saveStore();
      broadcast('settings:changed', { ...store.settings });
      return { ...store.settings };
    }

    case 'settings_set_ai': {
      if (typeof args.ai_api_base_url === 'string') {
        store.settings.ai_api_base_url = args.ai_api_base_url.trim();
      }
      if (typeof args.ai_model === 'string') {
        store.settings.ai_model = args.ai_model.trim();
      }
      if (typeof args.ai_api_key === 'string') {
        store.settings.ai_api_key = args.ai_api_key.trim();
      }
      if (args.ai_interval_secs !== undefined) {
        store.settings.ai_interval_secs = Math.max(
          15,
          Math.min(120, Math.round(Number(args.ai_interval_secs) || 30))
        );
      }
      saveStore();
      broadcast('settings:changed', { ...store.settings });
      return { ...store.settings };
    }

    case 'settings_reset_defaults':
      store.settings = { ...DEFAULT_SETTINGS };
      applyAlwaysOnTop(true);
      return { ...store.settings };

    case 'themes_list':
      return loadThemes();

    case 'notification_show':
      try {
        if (Notification.isSupported()) {
          new Notification({
            title: args.title || '专注时间到',
            body: args.body || '已完成本轮专注，休息一下吧。',
            icon: fs.existsSync(ICON_PATH) ? ICON_PATH : undefined,
          }).show();
        }
      } catch {}
      return;

    case 'stats_get_detailed':
      return getDetailedStats();

    case 'stats_get_overview':
      return getOverviewStats();

    case 'sessions_clear':
      store.days = {};
      saveStore();
      broadcast('sessions:cleared', null);
      broadcast('stats:updated', null);
      return;

    case 'session_update_note': {
      const startMs = Number(args.start);
      const note = String(args.note ?? '').trim().slice(0, 120);
      const dateKey = typeof args.date === 'string' && args.date ? args.date : todayKey();

      if (segmentStartMs !== null && startMs === segmentStartMs) {
        segmentNote = note;
      }

      const dayRec = store.days[dateKey];
      if (dayRec && Array.isArray(dayRec.sessions)) {
        const target = dayRec.sessions.find((s) => Number(s.start) === startMs);
        if (target) {
          target.note = note;
          saveStore();
        }
      }
      broadcast('stats:updated', null);
      return { ok: true };
    }

    case 'supervise_get_state':
      return superviseSnapshot();

    case 'supervise_start': {
      // Cleanly finish any prior supervision session or running/paused Pomodoro timer
      if (supervise.active || supervise.alarm_active) {
        stopSuperviseSession();
      }
      if (timer.is_running || timer.is_paused || timer.elapsed_secs > 0 || timer.round_type !== 'work' || timer.is_ringing) {
        resetPomodoroToIdle();
        broadcast('timer:reset', snapshot());
        broadcast('stats:updated', null);
      }

      superviseSessionId += 1;
      superviseAnalyzing = false;
      supervise = {
        active: true,
        status: 'studying',
        elapsed_secs: 0,
        last_reason: '准备开始 AI 检测...',
        last_check_ms: 0,
        distract_streak: 0,
        away_streak: 0,
        alarm_active: false,
        screen_checked: false,
        last_error: '',
      };
      startSuperviseTickLoop();
      broadcastSupervise();
      return superviseSnapshot();
    }

    case 'supervise_toggle_pause': {
      if (!supervise.active) return superviseSnapshot();
      if (supervise.alarm_active) {
        stopSuperviseAlarm();
        supervise.distract_streak = 0;
        supervise.status = 'studying';
        supervise.last_reason = '已确认回到学习';
        startSuperviseTickLoop();
      } else if (supervise.status === 'paused_manual') {
        supervise.status = 'studying';
        supervise.last_reason = '继续监督计时';
        startSuperviseTickLoop();
      } else {
        supervise.status = 'paused_manual';
        supervise.last_reason = '已手动暂停';
        stopSuperviseTickLoop();
        if (superviseUnsavedTicks > 0) {
          saveStore();
          superviseUnsavedTicks = 0;
          broadcast('stats:updated', null);
        }
      }
      broadcastSupervise();
      return superviseSnapshot();
    }

    case 'supervise_confirm_distraction': {
      if (!supervise.active) return superviseSnapshot();
      stopSuperviseAlarm();
      supervise.distract_streak = 0;
      supervise.away_streak = 0;
      supervise.status = 'studying';
      supervise.last_reason = '已确认回到学习';
      startSuperviseTickLoop();
      broadcastSupervise();
      return superviseSnapshot();
    }

    case 'supervise_stop': {
      stopSuperviseSession();
      return superviseSnapshot();
    }

    case 'supervise_analyze_frame': {
      if (
        !supervise.active ||
        supervise.status === 'paused_manual' ||
        supervise.alarm_active ||
        superviseAnalyzing
      ) {
        return superviseSnapshot();
      }
      const reqSessionId = superviseSessionId;
      superviseAnalyzing = true;
      superviseAbortController = new AbortController();
      const reqSignal = superviseAbortController.signal;
      const usePhone = args.usePhoneCam === true || (!args.cameraDataUrl && store.settings.ai_camera_source === 'phone');

      return (async () => {
        try {
          let frameDataUrl = args.cameraDataUrl || '';
          if (usePhone) {
            frameDataUrl = await phoneCam.requestFreshFrame(5500);
            if (!frameDataUrl) {
              throw new Error('手机镜头尚未连接或画面超时，请确认手机页面未熄屏或切后台');
            }
          }
          if (
            reqSessionId !== superviseSessionId ||
            !supervise.active ||
            supervise.status === 'paused_manual' ||
            supervise.alarm_active
          ) {
            return superviseSnapshot();
          }
          const result = await aiSupervisor.analyzeFrame({
            cameraDataUrl: frameDataUrl,
            apiBaseUrl: store.settings.ai_api_base_url,
            apiKey: store.settings.ai_api_key,
            model: store.settings.ai_model,
            studyGoal: store.settings.ai_study_goal,
            signal: reqSignal,
          });
          if (
            reqSessionId !== superviseSessionId ||
            !supervise.active ||
            supervise.status === 'paused_manual' ||
            supervise.alarm_active
          ) {
            return superviseSnapshot();
          }
          supervise.last_check_ms = Date.now();
          supervise.last_error = '';
          supervise.screen_checked = result.screenChecked;

          if (result.state === 'studying') {
            supervise.distract_streak = 0;
            supervise.away_streak = 0;
            supervise.status = 'studying';
            supervise.last_reason = result.reason;
            startSuperviseTickLoop();
          } else if (result.state === 'away') {
            // Away from desk: silently pause without alarm sound, avoid redundant disk writes
            supervise.distract_streak = 0;
            supervise.away_streak += 1;
            supervise.status = 'away';
            supervise.last_reason = result.reason || '离开座位（已静默暂停）';
            stopSuperviseTickLoop();
            if (segmentStartMs !== null) {
              const flushed = flushActiveSegment(15);
              if (!flushed && superviseUnsavedTicks > 0) saveStore();
              superviseUnsavedTicks = 0;
              broadcast('stats:updated', null);
            }
          } else if (result.state === 'distracted') {
            supervise.away_streak = 0;
            supervise.distract_streak += 1;
            if (supervise.distract_streak >= 2) {
              // Confirmed distraction: pause timer + persistent alarm until user confirms
              supervise.status = 'distracted';
              supervise.last_reason = result.reason || '检测到分心';
              supervise.alarm_active = true;
              stopSuperviseTickLoop();
              if (segmentStartMs !== null) {
                const flushed = flushActiveSegment(15);
                if (!flushed && superviseUnsavedTicks > 0) saveStore();
                superviseUnsavedTicks = 0;
                broadcast('stats:updated', null);
              }

              if (mainWindow && !mainWindow.isDestroyed()) {
                mainWindow.flashFrame(true);
                mainWindow.webContents.send('host:event', {
                  event: 'audio:alert',
                  payload: {
                    volume: store.settings.volume,
                    sound: '/audio/alert-work.mp3',
                    repeats: 999,
                    gapMs: 650,
                  },
                });
              }
              try {
                if (Notification.isSupported()) {
                  new Notification({
                    title: '专注督促提醒',
                    body: `检测到分心（${supervise.last_reason}），计时已暂停，请点击确认回到学习。`,
                    icon: fs.existsSync(ICON_PATH) ? ICON_PATH : undefined,
                  }).show();
                }
              } catch {}
            } else {
              // First strike grace window: update badge if returning from away so status stays accurate
              if (supervise.status === 'away') {
                supervise.status = 'studying';
                startSuperviseTickLoop();
              }
              supervise.last_reason = `疑似分心：${result.reason}（若持续将提醒）`;
            }
          }
          broadcastSupervise();
          return superviseSnapshot();
        } catch (err) {
          if (reqSessionId !== superviseSessionId || !supervise.active) {
            return superviseSnapshot();
          }
          supervise.last_check_ms = Date.now();
          supervise.last_error = err?.message || String(err);
          writeLog(`supervise_analyze_frame error: ${supervise.last_error}`);
          broadcastSupervise();
          return superviseSnapshot();
        } finally {
          if (reqSessionId === superviseSessionId) {
            superviseAnalyzing = false;
            superviseAbortController = null;
          }
        }
      })();
    }

    case 'ai_test_connection': {
      return aiSupervisor.testVisionConnection({
        apiBaseUrl: args.apiBaseUrl ?? store.settings.ai_api_base_url,
        apiKey: args.apiKey ?? store.settings.ai_api_key,
        model: args.model ?? store.settings.ai_model,
      });
    }

    case 'phone_cam_start': {
      return phoneCam.startServer({
        certCachePath: path.join(app.getPath('userData'), 'phone-cam-cert.json'),
        getSuperviseState: () => ({
          active: supervise.active && supervise.status !== 'paused_manual' && !supervise.alarm_active,
          intervalSecs: store.settings.ai_interval_secs || 30,
        }),
        onStatusChange: (snap) => broadcast('phonecam:status', snap),
      });
    }

    case 'phone_cam_stop': {
      phoneCam.stopServer();
      return phoneCam.getStatusSnapshot();
    }

    case 'phone_cam_status': {
      return phoneCam.getStatusSnapshot();
    }

    case 'phone_cam_set_ip': {
      return phoneCam.setLanIp(args.ip);
    }

    case 'phone_cam_get_frame': {
      return phoneCam.getLatestFrame();
    }

    default:
      return null;
  }
});

app.whenReady().then(() => {
  if (!gotTheLock) return;
  try {
    fs.writeFileSync(LOG_FILE, '', 'utf8');
  } catch {}
  writeLog('app ready');

  app.setAppUserModelId('com.splode.pomotroid.custom');
  loadStore();
  timer.total_secs = store.settings.time_work_secs || 25 * 60;

  session.defaultSession.setPermissionRequestHandler((_webContents, permission, callback) => {
    if (permission === 'media') {
      callback(true);
    } else {
      callback(false);
    }
  });

  protocol.handle('pomo', (request) => {
    const u = new URL(request.url);
    let relPath = decodeURIComponent(u.pathname);
    if (relPath === '/' || relPath === '') relPath = '/index.html';

    let filePath = path.join(BUILD_DIR, relPath);
    if (
      (filePath !== BUILD_DIR && !filePath.startsWith(BUILD_DIR + path.sep)) ||
      !fs.existsSync(filePath) ||
      fs.statSync(filePath).isDirectory()
    ) {
      filePath = path.join(BUILD_DIR, 'index.html');
    }

    const ext = path.extname(filePath).toLowerCase();
    const contentType = MIME_MAP[ext] || 'application/octet-stream';
    const buf = fs.readFileSync(filePath);
    return new Response(buf, {
      status: 200,
      headers: { 'content-type': contentType },
    });
  });

  createMainWindow();
});

app.on('before-quit', () => {
  phoneCam.stopServer();
  aiSupervisor.dispose();
});

app.on('window-all-closed', () => {
  stopTickLoop();
  stopSuperviseTickLoop();
  phoneCam.stopServer();
  aiSupervisor.dispose();
  flushActiveSegment(15);
  saveStore();
  app.quit();
});
