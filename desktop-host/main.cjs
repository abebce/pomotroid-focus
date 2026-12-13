const { app, BrowserWindow, ipcMain, protocol, Menu, Notification, session, screen } = require('electron');
const http = require('http');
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
  ai_camera_device_id: '',
  ai_camera_label: '',
  window_expanded: false,
  orb_x: null,
  orb_y: null,
};

let store = {
  settings: { ...DEFAULT_SETTINGS },
  // days[YYYY-MM-DD] = { secs, rounds, byHourSecs: number[24], sessions: [{start, end, secs, note}], schedule?: ScheduleBlock[] }
  days: {},
  // Reusable default 24h schedule template applied to days without a custom override
  scheduleTemplate: [],
};

const VALID_SCHEDULE_COLORS = new Set(['focus', 'green', 'blue', 'amber', 'muted']);

function sanitizeScheduleBlocks(rawList) {
  if (!Array.isArray(rawList)) return [];
  const out = [];
  for (const item of rawList) {
    if (!item || typeof item !== 'object') continue;
    const startMin = Math.max(0, Math.min(1435, Math.round(Number(item.startMin) || 0)));
    const rawEnd = Math.round(Number(item.endMin) || startMin + 30);
    const endMin = Math.max(startMin + 5, Math.min(1440, rawEnd));
    const title = String(item.title ?? '').trim().slice(0, 60);
    if (!title) continue;
    const color = VALID_SCHEDULE_COLORS.has(item.color) ? item.color : 'focus';
    const id =
      typeof item.id === 'string' && item.id.trim()
        ? item.id.trim().slice(0, 48)
        : `blk-${startMin}-${endMin}-${Math.random().toString(36).slice(2, 7)}`;
    const done = Boolean(item.done);
    out.push({ id, startMin, endMin, title, color, done });
  }
  out.sort((a, b) => a.startMin - b.startMin || a.endMin - b.endMin);
  return out;
}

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
        if (Array.isArray(parsed.scheduleTemplate)) {
          store.scheduleTemplate = sanitizeScheduleBlocks(parsed.scheduleTemplate);
        }
        store.settings.window_expanded = Boolean(parsed.settings?.window_expanded);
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
let orbWindow = null;
let isOrbMode = false;

const COMPACT_W = 430;
const COMPACT_H = 500;
const COMPACT_MIN_W = 380;
const COMPACT_MIN_H = 440;
const EXPANDED_W = 860;
const EXPANDED_H = 500;
const ORB_SIZE = 112;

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
let segmentNoteUserEdited = false;
const superviseActivityCounts = new Map();

function recordSuperviseActivity(act) {
  const clean = String(act || '').trim().slice(0, 14);
  if (!clean) return;
  superviseActivityCounts.set(clean, (superviseActivityCounts.get(clean) || 0) + 1);
}

function getTopSuperviseActivity() {
  let best = '';
  let bestCount = 0;
  for (const [k, v] of superviseActivityCounts.entries()) {
    if (v > bestCount) {
      best = k;
      bestCount = v;
    }
  }
  return best;
}

function fmtScheduleMin(mins) {
  const clamped = Math.max(0, Math.min(1440, Math.round(Number(mins) || 0)));
  const h = Math.floor(clamped / 60);
  const m = clamped % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

function getCurrentScheduleBlock(now = new Date()) {
  const sched = getDaySchedule(todayKey(now));
  const nowMin = now.getHours() * 60 + now.getMinutes();
  const active =
    sched.blocks.find((b) => !b.done && b.startMin <= nowMin && nowMin < b.endMin) ||
    sched.blocks.find((b) => b.startMin <= nowMin && nowMin < b.endMin);
  return active || null;
}

function getCurrentScheduleContext(now = new Date()) {
  const blk = getCurrentScheduleBlock(now);
  if (!blk) return '';
  return `${fmtScheduleMin(blk.startMin)}-${fmtScheduleMin(blk.endMin)} ${blk.title}`;
}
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
    let finalNote = segmentNote || '';
    if (!segmentNoteUserEdited) {
      const topAct = getTopSuperviseActivity();
      const defaultSupNote = getDefaultSuperviseNote();
      if (topAct && (!finalNote || finalNote === 'AI 监督' || finalNote === defaultSupNote)) {
        finalNote = topAct;
      }
    }
    dayRec.sessions.push({
      start: segmentStartMs,
      end: endMs,
      secs: segmentElapsedSecs,
      note: finalNote,
    });
    saveStore();
    flushed = true;
  }
  segmentStartMs = null;
  segmentElapsedSecs = 0;
  segmentNote = '';
  segmentDateKey = null;
  segmentNoteUserEdited = false;
  superviseActivityCounts.clear();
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
  if (goal) return `AI 监督 · ${goal}`;
  const blk = getCurrentScheduleBlock();
  if (blk && blk.title) return `AI 监督 · ${blk.title}`;
  return 'AI 监督';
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

function getDayDetailStats(dateKey) {
  const key = typeof dateKey === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(dateKey) ? dateKey : todayKey();
  const rec = store.days[key];
  const sessions = (rec && Array.isArray(rec.sessions) ? rec.sessions : []).map((s) => ({
    start: s.start,
    end: s.end,
    secs: s.secs,
    note: s.note || '',
  }));
  if (
    key === todayKey() &&
    segmentStartMs !== null &&
    segmentElapsedSecs >= 15 &&
    (!segmentDateKey || segmentDateKey === key)
  ) {
    sessions.push({
      start: segmentStartMs,
      end: Date.now(),
      secs: segmentElapsedSecs,
      note: segmentNote || '',
    });
  }
  sessions.sort((a, b) => Number(a.start) - Number(b.start));
  return {
    date: key,
    secs: Math.floor(rec?.secs || 0),
    rounds: Math.floor(rec?.rounds || 0),
    sessions,
  };
}

function getDaySchedule(dateKey) {
  const key = typeof dateKey === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(dateKey) ? dateKey : todayKey();
  const rec = store.days[key];
  const hasCustom = Boolean(rec && Array.isArray(rec.schedule));
  const blocks = hasCustom ? sanitizeScheduleBlocks(rec.schedule) : sanitizeScheduleBlocks(store.scheduleTemplate);
  return {
    date: key,
    blocks,
    isCustom: hasCustom,
    hasTemplate: store.scheduleTemplate.length > 0,
  };
}

function saveDaySchedule(dateKey, rawBlocks, saveAsTemplate = false) {
  const key = typeof dateKey === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(dateKey) ? dateKey : todayKey();
  const clean = sanitizeScheduleBlocks(rawBlocks);
  if (saveAsTemplate) {
    store.scheduleTemplate = clean.map((b) => ({ ...b, done: false }));
    if (clean.some((b) => b.done)) {
      const dayRec = ensureDay(key);
      dayRec.schedule = clean;
    } else if (store.days[key] && 'schedule' in store.days[key]) {
      delete store.days[key].schedule;
    }
  } else {
    const dayRec = ensureDay(key);
    dayRec.schedule = clean;
  }
  saveStore();
  broadcast('schedule:updated', { date: key });
  return getDaySchedule(key);
}

function updateSessionNote(dateKey, startMs, rawNote) {
  const numStart = Number(startMs);
  const note = String(rawNote ?? '').trim().slice(0, 120);
  const key = typeof dateKey === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(dateKey) ? dateKey : todayKey();
  let updated = false;

  if (segmentStartMs !== null && numStart === segmentStartMs) {
    segmentNote = note;
    segmentNoteUserEdited = true;
    updated = true;
  }

  const dayRec = store.days[key];
  if (dayRec && Array.isArray(dayRec.sessions)) {
    const target = dayRec.sessions.find((s) => Number(s.start) === numStart);
    if (target) {
      target.note = note;
      saveStore();
      updated = true;
    }
  }
  broadcast('stats:updated', null);
  return { ok: updated, date: key, start: numStart, note };
}

function getStudySummary(daysCount = 7) {
  const n = Math.max(1, Math.min(90, Math.round(Number(daysCount) || 7)));
  const now = new Date();
  const days = [];
  let totalSecs = 0;
  let totalRounds = 0;
  for (let i = 0; i < n; i++) {
    const dt = new Date(now);
    dt.setDate(now.getDate() - i);
    const key = todayKey(dt);
    const detail = getDayDetailStats(key);
    totalSecs += detail.secs;
    totalRounds += detail.rounds;
    days.push(detail);
  }
  const streaks = computeStreaks();
  return {
    daysCount: n,
    today: todayKey(now),
    totalSecs,
    totalMins: Math.floor(totalSecs / 60),
    totalRounds,
    currentStreak: streaks.current,
    longestStreak: streaks.longest,
    days,
  };
}

function startFocusWithTask(minutes, rawNote = '') {
  if (supervise.active) {
    stopSuperviseSession();
  }
  const mins = Math.max(1, Math.min(180, Math.round(Number(minutes) || 25)));
  const note = String(rawNote ?? '').trim().slice(0, 120);
  resetPomodoroToIdle();
  store.settings.time_work_secs = mins * 60;
  timer.round_type = 'work';
  timer.total_secs = mins * 60;
  timer.elapsed_secs = 0;
  timer.is_running = true;
  timer.is_paused = false;
  const now = new Date();
  segmentStartMs = now.getTime();
  segmentElapsedSecs = 0;
  segmentDateKey = todayKey(now);
  segmentNote = note;
  segmentNoteUserEdited = Boolean(note);
  saveStore();
  startTickLoop();
  const snap = snapshot();
  broadcast('timer:reset', snap);
  broadcast('timer:resumed', { elapsed_secs: 0 });
  broadcast('stats:updated', null);
  return snap;
}

function startBreakTimer() {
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

function controlTimerAction(payload = {}) {
  const action = String(payload.action || '').trim();
  switch (action) {
    case 'start_focus': {
      const mins = payload.minutes ?? Math.round((store.settings.time_work_secs || 25 * 60) / 60);
      const taskNote = payload.taskTitle ?? payload.note ?? '';
      return { ok: true, action, timer: startFocusWithTask(mins, taskNote) };
    }
    case 'start_break':
      return { ok: true, action, timer: startBreakTimer() };
    case 'pause':
      if (supervise.active && supervise.status !== 'paused_manual') {
        supervise.status = 'paused_manual';
        supervise.last_reason = '已通过外部指令暂停';
        stopSuperviseTickLoop();
        if (superviseUnsavedTicks > 0) {
          saveStore();
          superviseUnsavedTicks = 0;
          broadcast('stats:updated', null);
        }
        broadcastSupervise();
      } else if (timer.is_running) {
        timer.is_running = false;
        timer.is_paused = true;
        stopTickLoop();
        if (timer.round_type === 'work' && unsavedTicks > 0) {
          saveStore();
          unsavedTicks = 0;
          broadcast('stats:updated', null);
        }
        broadcast('timer:paused', { elapsed_secs: timer.elapsed_secs });
      }
      return { ok: true, action, timer: snapshot(), supervise: superviseSnapshot() };
    case 'resume':
      if (supervise.active && supervise.status === 'paused_manual') {
        supervise.status = 'studying';
        supervise.last_reason = '继续监督计时';
        startSuperviseTickLoop();
        broadcastSupervise();
      } else if (!timer.is_running) {
        stopRinging(true);
        timer.is_running = true;
        timer.is_paused = false;
        startTickLoop();
        broadcast('timer:resumed', { elapsed_secs: timer.elapsed_secs });
      }
      return { ok: true, action, timer: snapshot(), supervise: superviseSnapshot() };
    case 'toggle':
      if (timer.is_ringing) {
        stopRinging(true);
      } else if (timer.is_running) {
        return controlTimerAction({ action: 'pause' });
      } else {
        return controlTimerAction({ action: 'resume' });
      }
      return { ok: true, action, timer: snapshot(), supervise: superviseSnapshot() };
    case 'reset':
      if (supervise.active) stopSuperviseSession();
      resetPomodoroToIdle();
      broadcast('timer:reset', snapshot());
      broadcast('stats:updated', null);
      return { ok: true, action, timer: snapshot() };
    case 'stop_alarm':
      stopRinging(true);
      if (supervise.alarm_active) {
        stopSuperviseAlarm();
        supervise.distract_streak = 0;
        supervise.status = 'studying';
        supervise.last_reason = '已确认回到学习';
        startSuperviseTickLoop();
        broadcastSupervise();
      }
      return { ok: true, action, timer: snapshot(), supervise: superviseSnapshot() };
    case 'enter_orb':
      enterOrbMode();
      return { ok: true, action, windowMode: 'orb' };
    case 'exit_orb':
      exitOrbMode();
      return { ok: true, action, windowMode: store.settings.window_expanded ? 'expanded' : 'compact' };
    case 'expand_drawer':
      if (isOrbMode) exitOrbMode();
      setWindowExpanded(true);
      return { ok: true, action, windowMode: 'expanded' };
    case 'collapse_drawer':
      if (isOrbMode) exitOrbMode();
      setWindowExpanded(false);
      return { ok: true, action, windowMode: 'compact' };
    default:
      return { ok: false, error: `未知动作: ${action}` };
  }
}

// --- Localhost-Only Control HTTP API (127.0.0.1:13140) for External AI / MCP ---
const LOCAL_API_HOST = '127.0.0.1';
const LOCAL_API_PORT = Number(process.env.POMO_API_PORT || 13140);
let localApiServer = null;

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > 512 * 1024) {
        reject(new Error('Request body too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (chunks.length === 0) return resolve({});
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(new Error('Invalid JSON body'));
      }
    });
    req.on('error', reject);
  });
}

function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function startLocalApiServer() {
  if (localApiServer) return;
  localApiServer = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url || '/', `http://${LOCAL_API_HOST}:${LOCAL_API_PORT}`);
      const pathname = url.pathname;
      const method = (req.method || 'GET').toUpperCase();

      if (method === 'GET' && pathname === '/api/health') {
        const windowMode = isOrbMode ? 'orb' : store.settings.window_expanded ? 'expanded' : 'compact';
        return sendJson(res, 200, {
          ok: true,
          running: true,
          pid: process.pid,
          today: todayKey(),
          windowMode,
          currentSchedule: getCurrentScheduleBlock(),
          timer: snapshot(),
          supervise: superviseSnapshot(),
        });
      }

      if (method === 'GET' && pathname === '/api/stats/summary') {
        const days = Number(url.searchParams.get('days') || 7);
        return sendJson(res, 200, getStudySummary(days));
      }

      if (method === 'GET' && pathname === '/api/stats/day') {
        const date = url.searchParams.get('date') || todayKey();
        return sendJson(res, 200, {
          ...getDayDetailStats(date),
          schedule: getDaySchedule(date),
        });
      }

      if (method === 'POST' && pathname === '/api/stats/note') {
        const body = await readJsonBody(req);
        if (body.start === undefined || body.start === null) {
          return sendJson(res, 400, { ok: false, error: 'Missing required field: start' });
        }
        return sendJson(res, 200, updateSessionNote(body.date, body.start, body.note));
      }

      if (method === 'GET' && pathname === '/api/schedule') {
        const date = url.searchParams.get('date') || todayKey();
        return sendJson(res, 200, getDaySchedule(date));
      }

      if (method === 'POST' && pathname === '/api/schedule') {
        const body = await readJsonBody(req);
        if (!Array.isArray(body.blocks)) {
          return sendJson(res, 400, { ok: false, error: 'blocks must be an array' });
        }
        const saved = saveDaySchedule(body.date, body.blocks, Boolean(body.saveAsTemplate));
        return sendJson(res, 200, { ok: true, ...saved });
      }

      if (method === 'POST' && pathname === '/api/timer/control') {
        const body = await readJsonBody(req);
        const result = controlTimerAction(body);
        return sendJson(res, result.ok ? 200 : 400, result);
      }

      return sendJson(res, 404, { ok: false, error: 'Not found' });
    } catch (err) {
      return sendJson(res, 500, { ok: false, error: err?.message || String(err) });
    }
  });

  localApiServer.on('error', (err) => {
    writeLog(`localApiServer warning: ${err?.message || err}`);
  });

  localApiServer.listen(LOCAL_API_PORT, LOCAL_API_HOST, () => {
    writeLog(`localApiServer listening on http://${LOCAL_API_HOST}:${LOCAL_API_PORT}`);
  });
}

function stopLocalApiServer() {
  if (localApiServer) {
    try {
      localApiServer.close();
    } catch {}
    localApiServer = null;
  }
}

function clampToWorkArea(x, y, width, height) {
  try {
    const display = screen.getDisplayNearestPoint({ x: Math.round(x), y: Math.round(y) });
    const wa = display.workArea;
    return {
      x: Math.max(wa.x, Math.min(Math.round(x), wa.x + wa.width - width)),
      y: Math.max(wa.y, Math.min(Math.round(y), wa.y + wa.height - height)),
    };
  } catch {
    return { x: Math.round(x), y: Math.round(y) };
  }
}

let mainPassthroughTimer = null;
let lastMainIgnored = false;

function stopMainPassthroughPoller() {
  if (mainPassthroughTimer) {
    clearInterval(mainPassthroughTimer);
    mainPassthroughTimer = null;
  }
  lastMainIgnored = false;
  if (mainWindow && !mainWindow.isDestroyed()) {
    try {
      mainWindow.setIgnoreMouseEvents(false);
    } catch {}
  }
}

function startMainPassthroughPoller() {
  stopMainPassthroughPoller();
  mainPassthroughTimer = setInterval(() => {
    if (
      store.settings.window_expanded ||
      isOrbMode ||
      !mainWindow ||
      mainWindow.isDestroyed() ||
      !mainWindow.isVisible() ||
      mainWindow.isMaximized()
    ) {
      return;
    }
    try {
      const pt = screen.getCursorScreenPoint();
      const b = mainWindow.getBounds();
      // Right card occupies the right 430px of the fixed 860px canvas
      const rightCardLeft = b.x + Math.max(0, b.width - COMPACT_W);
      const inLeftTransparentHalf =
        pt.x >= b.x && pt.x < rightCardLeft && pt.y >= b.y && pt.y <= b.y + b.height;
      if (inLeftTransparentHalf !== lastMainIgnored) {
        lastMainIgnored = inLeftTransparentHalf;
        mainWindow.setIgnoreMouseEvents(inLeftTransparentHalf, { forward: true });
      }
    } catch {}
  }, 35);
}

function prepareExpandBounds() {
  store.settings.window_expanded = true;
  stopMainPassthroughPoller();
  saveStore();
  return true;
}

function commitCollapseBounds() {
  store.settings.window_expanded = false;
  startMainPassthroughPoller();
  saveStore();
  return false;
}

function setWindowExpanded(nextExpanded) {
  const expanded = Boolean(nextExpanded);
  if (expanded) prepareExpandBounds();
  else commitCollapseBounds();
  broadcast('window:expanded', { expanded });
  return expanded;
}

let orbSavePosTimer = null;
let orbSnapTimer = null;
let orbHoverTimer = null;
let orbFadeTimer = null;
let orbDragging = false;
let lastOrbHovered = false;

function stopOrbHoverPoller() {
  if (orbHoverTimer) {
    clearInterval(orbHoverTimer);
    orbHoverTimer = null;
  }
  lastOrbHovered = false;
}

function startOrbHoverPoller() {
  stopOrbHoverPoller();
  orbHoverTimer = setInterval(() => {
    if (!isOrbMode || !orbWindow || orbWindow.isDestroyed()) {
      stopOrbHoverPoller();
      return;
    }
    if (orbDragging) return;
    try {
      const pt = screen.getCursorScreenPoint();
      const b = orbWindow.getBounds();
      const cx = b.x + b.width / 2;
      const cy = b.y + b.height / 2;
      const dx = pt.x - cx;
      const dy = pt.y - cy;
      const inside = dx * dx + dy * dy <= 57 * 57;
      if (inside !== lastOrbHovered) {
        lastOrbHovered = inside;
        orbWindow.webContents.send('host:event', { event: 'orb:hover', payload: { hovered: inside } });
      }
    } catch {}
  }, 55);
}

function fadeWindowOpacity(win, from, to, durationMs, onDone) {
  if (orbFadeTimer) {
    clearInterval(orbFadeTimer);
    orbFadeTimer = null;
  }
  if (!win || win.isDestroyed()) {
    onDone?.();
    return;
  }
  const t0 = Date.now();
  try {
    win.setOpacity(from);
  } catch {}
  orbFadeTimer = setInterval(() => {
    if (!win || win.isDestroyed()) {
      clearInterval(orbFadeTimer);
      orbFadeTimer = null;
      onDone?.();
      return;
    }
    const rawT = Math.min(1, (Date.now() - t0) / durationMs);
    const ease = 1 - Math.pow(1 - rawT, 3);
    const val = Math.max(0, Math.min(1, from + (to - from) * ease));
    try {
      win.setOpacity(val);
    } catch {}
    if (rawT >= 1) {
      clearInterval(orbFadeTimer);
      orbFadeTimer = null;
      onDone?.();
    }
  }, 14);
}
function scheduleSaveOrbPos(x, y) {
  store.settings.orb_x = Math.round(x);
  store.settings.orb_y = Math.round(y);
  if (orbSavePosTimer) clearTimeout(orbSavePosTimer);
  orbSavePosTimer = setTimeout(() => {
    orbSavePosTimer = null;
    saveStore();
  }, 450);
}

function snapOrbToNearestEdge() {
  if (!orbWindow || orbWindow.isDestroyed()) return;
  if (orbSnapTimer) {
    clearInterval(orbSnapTimer);
    orbSnapTimer = null;
  }
  const b = orbWindow.getBounds();
  const display = screen.getDisplayNearestPoint({
    x: b.x + Math.round(b.width / 2),
    y: b.y + Math.round(b.height / 2),
  });
  const wa = display.workArea;
  const SNAP_DIST = 30;
  const MARGIN = 12;

  let targetX = b.x;
  let targetY = b.y;
  if (b.x - wa.x <= SNAP_DIST) targetX = wa.x + MARGIN;
  else if (wa.x + wa.width - (b.x + b.width) <= SNAP_DIST) targetX = wa.x + wa.width - b.width - MARGIN;

  if (b.y - wa.y <= SNAP_DIST) targetY = wa.y + MARGIN;
  else if (wa.y + wa.height - (b.y + b.height) <= SNAP_DIST) targetY = wa.y + wa.height - b.height - MARGIN;

  if (targetX === b.x && targetY === b.y) return;

  const startX = b.x;
  const startY = b.y;
  const t0 = Date.now();
  const durationMs = 150;
  orbSnapTimer = setInterval(() => {
    if (!orbWindow || orbWindow.isDestroyed()) {
      clearInterval(orbSnapTimer);
      orbSnapTimer = null;
      return;
    }
    const rawT = Math.min(1, (Date.now() - t0) / durationMs);
    const ease = 1 - Math.pow(1 - rawT, 3);
    const nx = Math.round(startX + (targetX - startX) * ease);
    const ny = Math.round(startY + (targetY - startY) * ease);
    orbWindow.setPosition(nx, ny);
    if (rawT >= 1) {
      clearInterval(orbSnapTimer);
      orbSnapTimer = null;
      scheduleSaveOrbPos(targetX, targetY);
    }
  }, 14);
}

function ensureOrbWindow() {
  if (orbWindow && !orbWindow.isDestroyed()) {
    return orbWindow;
  }

  let initX = typeof store.settings.orb_x === 'number' ? store.settings.orb_x : null;
  let initY = typeof store.settings.orb_y === 'number' ? store.settings.orb_y : null;

  if (initX === null || initY === null) {
    if (mainWindow && !mainWindow.isDestroyed()) {
      const mb = mainWindow.getBounds();
      initX = mb.x + mb.width - ORB_SIZE - 16;
      initY = mb.y + 16;
    } else {
      const wa = screen.getPrimaryDisplay().workArea;
      initX = wa.x + wa.width - ORB_SIZE - 36;
      initY = wa.y + 48;
    }
  }
  const pos = clampToWorkArea(initX, initY, ORB_SIZE, ORB_SIZE);

  orbWindow = new BrowserWindow({
    x: pos.x,
    y: pos.y,
    width: ORB_SIZE,
    height: ORB_SIZE,
    frame: false,
    transparent: true,
    show: false,
    resizable: false,
    maximizable: false,
    minimizable: false,
    fullscreenable: false,
    thickFrame: false,
    hasShadow: false,
    alwaysOnTop: true,
    backgroundColor: '#00000000',
    icon: fs.existsSync(ICON_PATH) ? ICON_PATH : undefined,
    title: 'Pomotroid 悬浮球',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
    },
  });

  orbWindow.setAlwaysOnTop(true, 'floating');

  // Native Windows DWM message hooks: zero-lag drag lifecycle, double-click restore & edge snap
  if (process.platform === 'win32' && typeof orbWindow.hookWindowMessage === 'function') {
    const WM_NCLBUTTONDBLCLK = 0x00a3;
    const WM_ENTERSIZEMOVE = 0x0231;
    const WM_EXITSIZEMOVE = 0x0232;
    try {
      orbWindow.hookWindowMessage(WM_ENTERSIZEMOVE, () => {
        orbDragging = true;
        if (orbSnapTimer) {
          clearInterval(orbSnapTimer);
          orbSnapTimer = null;
        }
        if (lastOrbHovered) {
          lastOrbHovered = false;
          if (orbWindow && !orbWindow.isDestroyed()) {
            orbWindow.webContents.send('host:event', { event: 'orb:hover', payload: { hovered: false } });
          }
        }
      });
      orbWindow.hookWindowMessage(WM_EXITSIZEMOVE, () => {
        orbDragging = false;
        if (orbWindow && !orbWindow.isDestroyed()) {
          const b = orbWindow.getBounds();
          scheduleSaveOrbPos(b.x, b.y);
          snapOrbToNearestEdge();
        }
      });
      orbWindow.hookWindowMessage(WM_NCLBUTTONDBLCLK, () => {
        exitOrbMode();
      });
    } catch (e) {
      writeLog(`orb hookWindowMessage warning: ${e?.message || e}`);
    }
  }

  orbWindow.on('moved', () => {
    if (!orbWindow || orbWindow.isDestroyed()) return;
    const b = orbWindow.getBounds();
    scheduleSaveOrbPos(b.x, b.y);
  });

  orbWindow.on('closed', () => {
    stopOrbHoverPoller();
    orbDragging = false;
    orbWindow = null;
    if (isOrbMode) {
      isOrbMode = false;
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.setOpacity(1);
        mainWindow.show();
        mainWindow.focus();
      }
    }
  });

  orbWindow.loadURL('pomo://app/orb');
  return orbWindow;
}

function enterOrbMode() {
  const orb = ensureOrbWindow();
  const reveal = () => {
    if (!orb || orb.isDestroyed()) return;
    isOrbMode = true;
    orbDragging = false;
    stopMainPassthroughPoller();
    orb.setAlwaysOnTop(true, 'floating');
    orb.show();
    orb.webContents.send('host:event', { event: 'orb:appear', payload: null });
    startOrbHoverPoller();
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.hide();
    }
  };
  if (orb.webContents.isLoading()) {
    orb.once('ready-to-show', reveal);
  } else {
    reveal();
  }
}

function exitOrbMode() {
  isOrbMode = false;
  orbDragging = false;
  stopOrbHoverPoller();
  if (orbWindow && !orbWindow.isDestroyed()) {
    const b = orbWindow.getBounds();
    scheduleSaveOrbPos(b.x, b.y);
    orbWindow.hide();
  }
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.show();
    mainWindow.focus();
    if (!store.settings.window_expanded) {
      startMainPassthroughPoller();
    }
  }
}

// --- Windows ---
function createMainWindow() {
  Menu.setApplicationMenu(null);

  const startExpanded = Boolean(store.settings.window_expanded);

  mainWindow = new BrowserWindow({
    width: EXPANDED_W,
    height: EXPANDED_H,
    frame: false,
    transparent: true,
    resizable: false,
    maximizable: false,
    fullscreenable: false,
    thickFrame: false,
    hasShadow: false,
    show: false,
    alwaysOnTop: store.settings.always_on_top,
    icon: fs.existsSync(ICON_PATH) ? ICON_PATH : undefined,
    title: 'Pomotroid',
    backgroundColor: '#00000000',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
    },
  });

  if (!startExpanded) {
    startMainPassthroughPoller();
  }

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
    isOrbMode = false;
    if (orbWindow && !orbWindow.isDestroyed()) {
      orbWindow.close();
    }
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
      { h: 9, m: 15, dur: 25 * 60, note: '高等数学第三章例题' },
      { h: 10, m: 30, dur: 35 * 60, note: '英语真题阅读两篇' },
      { h: 14, m: 10, dur: 25 * 60, note: '专业课核心笔记整理' },
    ]},
    { offset: 1, secs: 4200, sessions: [
      { h: 9, m: 0, dur: 45 * 60, note: '线代矩阵习题训练' },
      { h: 15, m: 20, dur: 25 * 60, note: '背诵高频词汇 80 个' },
    ]},
    { offset: 2, secs: 7800 },
    { offset: 3, secs: 2400 },
    { offset: 4, secs: 0 },
    { offset: 5, secs: 6300 },
    { offset: 6, secs: 3600 },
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
        sessions.push({ start: st, end: st + seg.dur * 1000, secs: seg.dur, note: seg.note || '' });
        byHourSecs[seg.h] += seg.dur;
      }
    }
    store.days[k] = { secs: s.secs, rounds: Math.max(1, Math.floor(s.secs / 1500)), byHourSecs, sessions };
  }
  store.scheduleTemplate = sanitizeScheduleBlocks([
    { id: 't1', startMin: 8 * 60 + 30, endMin: 10 * 60 + 30, title: '上午核心学习（高效时段）', color: 'focus', done: true },
    { id: 't2', startMin: 11 * 60, endMin: 12 * 60, title: '英语阅读与单词', color: 'blue', done: false },
    { id: 't3', startMin: 12 * 60, endMin: 14 * 60, title: '午饭与午休恢复', color: 'muted', done: false },
    { id: 't4', startMin: 14 * 60, endMin: 16 * 60 + 30, title: '下午深度专注模块', color: 'focus', done: false },
    { id: 't5', startMin: 19 * 60 + 30, endMin: 21 * 60 + 30, title: '晚间复盘与查漏补缺', color: 'amber', done: false },
  ]);
  // Force light mode first for baseline light-theme audit
  store.settings.theme_mode = 'light';
  broadcast('settings:changed', { ...store.settings });
  broadcast('stats:updated', null);
  broadcast('schedule:updated', { date: todayKey(now) });

  // 1. Wait for initial paint, then capture collapsed single-pane rounded transparent timer
  await sleep(1000);
  setWindowExpanded(false);
  await sleep(500);
  const bCollapsed = mainWindow.getBounds();
  fs.writeFileSync(path.join(CAPTURE_DIR, '01-light-compact.png'), (await mainWindow.webContents.capturePage()).toPNG());

  // 2. Light: Click real Expand button -> zero-setBounds pure GPU slide!
  const clickedExpand = await mainWindow.webContents.executeJavaScript(`(() => { const b = document.querySelector('button.expand-btn'); if (!b) return 'no-btn'; b.click(); return 'clicked'; })()`);
  await sleep(650);
  const bExpanded = mainWindow.getBounds();
  const isOpenClass = await mainWindow.webContents.executeJavaScript(`document.querySelector('.left-drawer')?.classList.contains('open')`);
  writeLog(`zero-flash check: click=${clickedExpand} isOpen=${isOpenClass} collapsed=(${bCollapsed.x},${bCollapsed.width}) expanded=(${bExpanded.x},${bExpanded.width})`);
  fs.writeFileSync(path.join(CAPTURE_DIR, '02-light-expanded-clock.png'), (await mainWindow.webContents.capturePage()).toPNG());

  // 3. Collapse via real button to verify clean GPU close
  await mainWindow.webContents.executeJavaScript(`document.querySelector('button.expand-btn')?.click();`);
  await sleep(650);
  const isOpenAfter = await mainWindow.webContents.executeJavaScript(`document.querySelector('.left-drawer')?.classList.contains('open')`);
  const bAfterCollapse = mainWindow.getBounds();
  writeLog(`after collapse: isOpen=${isOpenAfter} bounds=(${bAfterCollapse.x},${bAfterCollapse.width})`);

  // 4. Enter Orb mode & verify OS circular setShape
  enterOrbMode();
  await sleep(800);
  if (orbWindow && !orbWindow.isDestroyed()) {
    const ob = orbWindow.getBounds();
    writeLog(`orb bounds: ${ob.width}x${ob.height}, hasSetShape=${typeof orbWindow.setShape === 'function'}`);
    fs.writeFileSync(path.join(CAPTURE_DIR, '03-true-circle-orb.png'), (await orbWindow.webContents.capturePage()).toPNG());
  }

  writeLog('visual captures completed');
  app.quit();
}

app.on('second-instance', () => {
  if (isOrbMode) {
    exitOrbMode();
    return;
  }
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
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('host:event', { event: 'ui:open-panel', payload: { mode: 'settings' } });
      }
      return;
    case 'getExpanded':
      return Boolean(store.settings.window_expanded);
    case 'prepareExpand':
      return prepareExpandBounds();
    case 'commitCollapse':
      return commitCollapseBounds();
    case 'setExpanded':
      return setWindowExpanded(Boolean(arg));
    case 'toggleExpanded':
      return setWindowExpanded(!store.settings.window_expanded);
    case 'enterOrb':
      enterOrbMode();
      return;
    case 'exitOrb':
      exitOrbMode();
      return;
    case 'getOrbPos':
      if (orbWindow && !orbWindow.isDestroyed()) {
        const b = orbWindow.getBounds();
        return { x: b.x, y: b.y };
      }
      return null;
    case 'setOrbPos':
      if (orbWindow && !orbWindow.isDestroyed() && arg && typeof arg.x === 'number' && typeof arg.y === 'number') {
        if (orbSnapTimer) {
          clearInterval(orbSnapTimer);
          orbSnapTimer = null;
        }
        const pos = clampToWorkArea(arg.x, arg.y, ORB_SIZE, ORB_SIZE);
        orbWindow.setPosition(pos.x, pos.y);
        scheduleSaveOrbPos(pos.x, pos.y);
      }
      return;
    case 'snapOrbEdge':
      snapOrbToNearestEdge();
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

    case 'timer_start_break':
      return startBreakTimer();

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

    case 'timer_start_with_task':
      return startFocusWithTask(args.minutes, args.note);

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
      } else if (key === 'ai_camera_device_id') {
        store.settings.ai_camera_device_id = String(value ?? '').trim().slice(0, 200);
      } else if (key === 'ai_camera_label') {
        store.settings.ai_camera_label = String(value ?? '').trim().slice(0, 120);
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

    case 'stats_get_day_detail':
      return getDayDetailStats(args.date);

    case 'schedule_get_day':
      return getDaySchedule(args.date);

    case 'schedule_save_day':
      return saveDaySchedule(args.date, args.blocks, Boolean(args.saveAsTemplate));

    case 'schedule_reset_to_template': {
      const key =
        typeof args.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(args.date)
          ? args.date
          : todayKey();
      if (store.days[key] && 'schedule' in store.days[key]) {
        delete store.days[key].schedule;
        saveStore();
      }
      broadcast('schedule:updated', { date: key });
      return getDaySchedule(key);
    }

    case 'sessions_clear':
      store.days = {};
      saveStore();
      broadcast('sessions:cleared', null);
      broadcast('stats:updated', null);
      return;

    case 'session_update_note':
      return updateSessionNote(args.date, args.start, args.note);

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
      superviseActivityCounts.clear();
      segmentNoteUserEdited = false;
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
            scheduleContext: getCurrentScheduleContext(),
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
            if (result.activity) {
              recordSuperviseActivity(result.activity);
              const topAct = getTopSuperviseActivity();
              const defaultSupNote = getDefaultSuperviseNote();
              if (
                topAct &&
                !segmentNoteUserEdited &&
                (!segmentNote || segmentNote === 'AI 监督' || segmentNote === defaultSupNote)
              ) {
                segmentNote = topAct;
              }
            }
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

  startLocalApiServer();
  createMainWindow();
});

app.on('before-quit', () => {
  stopLocalApiServer();
  stopMainPassthroughPoller();
  stopOrbHoverPoller();
  if (orbSnapTimer) clearInterval(orbSnapTimer);
  if (orbFadeTimer) clearInterval(orbFadeTimer);
  phoneCam.stopServer();
  aiSupervisor.dispose();
});

app.on('window-all-closed', () => {
  stopLocalApiServer();
  stopTickLoop();
  stopSuperviseTickLoop();
  stopMainPassthroughPoller();
  stopOrbHoverPoller();
  if (orbSnapTimer) clearInterval(orbSnapTimer);
  if (orbFadeTimer) clearInterval(orbFadeTimer);
  phoneCam.stopServer();
  aiSupervisor.dispose();
  flushActiveSegment(15);
  saveStore();
  app.quit();
});
