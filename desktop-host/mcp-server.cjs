#!/usr/bin/env node
'use strict';

/**
 * Zero-dependency MCP (Model Context Protocol) Stdio Server for Pomotroid Desktop Edition.
 * - Live mode: communicates with Pomotroid's localhost-only HTTP API (127.0.0.1:13140)
 *   for real-time UI sync and full timer/window remote control.
 * - Offline mode: safely reads/writes pomotroid-custom-store.json atomically for stats/schedule/notes,
 *   and auto-launches Pomotroid when live timer/window control commands are invoked.
 */

const fs = require('fs');
const path = require('path');
const os = require('os');
const http = require('http');
const { spawn } = require('child_process');

const PROJECT_ROOT = path.resolve(__dirname, '..');
const ELECTRON_EXE = path.join(PROJECT_ROOT, 'electron-runtime', 'electron.exe');
const HOST_DIR = __dirname;
const LOCAL_API_HOST = '127.0.0.1';
const LOCAL_API_PORT = Number(process.env.POMO_API_PORT || 13140);
const STORE_PATH =
  process.env.POMO_STORE_PATH ||
  path.join(
    process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming'),
    'Pomotroid',
    'pomotroid-custom-store.json'
  );

const VALID_COLORS = new Set(['focus', 'green', 'blue', 'amber', 'muted']);

function todayKey(d = new Date()) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function fmtMin(mins) {
  const clamped = Math.max(0, Math.min(1440, Math.round(Number(mins) || 0)));
  const h = Math.floor(clamped / 60);
  const m = clamped % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

function fmtDuration(secs) {
  const s = Math.max(0, Math.floor(Number(secs) || 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (h > 0) return `${h}小时${m}分钟`;
  if (m > 0) return `${m}分钟`;
  return `${s}秒`;
}

function parseTimeToMin(val) {
  if (typeof val === 'number' && Number.isFinite(val)) {
    return Math.round(val);
  }
  if (typeof val === 'string') {
    const trimmed = val.trim();
    const m = /^(\d{1,2}):(\d{2})$/.exec(trimmed);
    if (m) {
      return Number(m[1]) * 60 + Number(m[2]);
    }
    const num = Number(trimmed);
    if (Number.isFinite(num)) return Math.round(num);
  }
  return null;
}

function normalizeInputBlocks(rawBlocks) {
  if (!Array.isArray(rawBlocks)) return [];
  const out = [];
  for (const item of rawBlocks) {
    if (!item || typeof item !== 'object') continue;
    const startVal = parseTimeToMin(item.startTime ?? item.startMin ?? item.start);
    const endVal = parseTimeToMin(item.endTime ?? item.endMin ?? item.end);
    if (startVal === null) continue;
    const startMin = Math.max(0, Math.min(1435, startVal));
    const endMin = Math.max(startMin + 5, Math.min(1440, endVal === null ? startMin + 30 : endVal));
    const title = String(item.title ?? '').trim().slice(0, 60);
    if (!title) continue;
    const color = VALID_COLORS.has(item.color) ? item.color : 'focus';
    const id =
      typeof item.id === 'string' && item.id.trim()
        ? item.id.trim().slice(0, 48)
        : `blk-${startMin}-${endMin}-${Math.random().toString(36).slice(2, 7)}`;
    out.push({ id, startMin, endMin, title, color, done: Boolean(item.done) });
  }
  out.sort((a, b) => a.startMin - b.startMin || a.endMin - b.endMin);
  return out;
}

// --- Local HTTP Client ---
function httpJson(method, pathname, body = null, timeoutMs = 2000) {
  return new Promise((resolve, reject) => {
    const payload = body !== null ? JSON.stringify(body) : null;
    const req = http.request(
      {
        hostname: LOCAL_API_HOST,
        port: LOCAL_API_PORT,
        path: pathname,
        method,
        timeout: timeoutMs,
        headers: payload
          ? {
              'Content-Type': 'application/json; charset=utf-8',
              'Content-Length': Buffer.byteLength(payload),
            }
          : {},
      },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          let parsed = null;
          try {
            parsed = text ? JSON.parse(text) : {};
          } catch {
            parsed = { raw: text };
          }
          if (res.statusCode >= 200 && res.statusCode < 300) {
            resolve(parsed);
          } else {
            reject(new Error(parsed?.error || `HTTP ${res.statusCode}`));
          }
        });
      }
    );
    req.on('timeout', () => {
      req.destroy(new Error('LOCAL_API_TIMEOUT'));
    });
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

async function isAppRunning() {
  try {
    const health = await httpJson('GET', '/api/health', null, 800);
    return Boolean(health && health.ok);
  } catch {
    return false;
  }
}

async function ensureAppRunning() {
  if (await isAppRunning()) return true;
  if (!fs.existsSync(ELECTRON_EXE)) {
    throw new Error(`未找到番茄钟可执行文件：${ELECTRON_EXE}`);
  }
  const child = spawn(ELECTRON_EXE, [HOST_DIR], {
    cwd: PROJECT_ROOT,
    detached: true,
    stdio: 'ignore',
    windowsHide: false,
  });
  child.unref();

  const deadline = Date.now() + 6500;
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 350));
    if (await isAppRunning()) return true;
  }
  throw new Error('已尝试启动 Pomotroid，但在 6.5 秒内本机接口尚未就绪，请稍后再试');
}

// --- Offline Safe Atomic Store Helpers ---
function loadStoreOffline() {
  if (!fs.existsSync(STORE_PATH)) {
    return { settings: {}, days: {}, scheduleTemplate: [] };
  }
  const raw = fs.readFileSync(STORE_PATH, 'utf8');
  const parsed = JSON.parse(raw);
  if (!parsed || typeof parsed !== 'object') {
    throw new Error('pomotroid-custom-store.json 格式异常，为保护数据安全已中止写入');
  }
  if (!parsed.days || typeof parsed.days !== 'object') parsed.days = {};
  if (!Array.isArray(parsed.scheduleTemplate)) parsed.scheduleTemplate = [];
  if (!parsed.settings || typeof parsed.settings !== 'object') parsed.settings = {};
  return parsed;
}

function saveStoreOfflineAtomic(data) {
  const dir = path.dirname(STORE_PATH);
  fs.mkdirSync(dir, { recursive: true });
  const tmpPath = `${STORE_PATH}.mcp.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tmpPath, STORE_PATH);
}

function ensureOfflineDay(storeObj, key) {
  if (!storeObj.days[key]) {
    storeObj.days[key] = { secs: 0, rounds: 0, byHourSecs: new Array(24).fill(0), sessions: [] };
  }
  const d = storeObj.days[key];
  if (!Array.isArray(d.byHourSecs) || d.byHourSecs.length !== 24) d.byHourSecs = new Array(24).fill(0);
  if (!Array.isArray(d.sessions)) d.sessions = [];
  return d;
}

function computeOfflineStreaks(daysMap) {
  const isActive = (d) => Boolean(d && (d.secs || 0) >= 60);
  const allKeys = Object.keys(daysMap).filter((k) => isActive(daysMap[k])).sort();
  if (allKeys.length === 0) return { current: 0, longest: 0 };
  let longest = 1;
  let run = 1;
  for (let i = 1; i < allKeys.length; i++) {
    const prev = new Date(allKeys[i - 1] + 'T00:00:00');
    const curr = new Date(allKeys[i] + 'T00:00:00');
    const diff = Math.round((curr - prev) / 86400000);
    if (diff === 1) {
      run += 1;
      if (run > longest) longest = run;
    } else if (diff > 1) {
      run = 1;
    }
  }
  let current = 0;
  const cursor = new Date();
  cursor.setHours(0, 0, 0, 0);
  if (!isActive(daysMap[todayKey(cursor)])) {
    cursor.setDate(cursor.getDate() - 1);
  }
  while (isActive(daysMap[todayKey(cursor)])) {
    current += 1;
    cursor.setDate(cursor.getDate() - 1);
  }
  return { current, longest: Math.max(longest, current) };
}

function enrichScheduleForDisplay(sched) {
  return {
    ...sched,
    blocks: (sched.blocks || []).map((b) => ({
      ...b,
      startTime: fmtMin(b.startMin),
      endTime: fmtMin(b.endMin),
    })),
  };
}

// --- Tool Definitions ---
const TOOLS = [
  {
    name: 'pomotroid_get_status',
    description:
      '查看本地 Pomotroid 专注番茄钟的实时运行状态（是否打开、倒计时/休息/AI监督状态、窗口形态、当前时段日程块）。',
    inputSchema: {
      type: 'object',
      properties: {},
    },
  },
  {
    name: 'pomotroid_get_study_summary',
    description:
      '读取最近 N 天（默认 7 天）的真实专注学习记录，包含每天总时长、专注轮数、连续天数以及每段专注的起止时间与学习备注。软件未启动时也能直接安全读取。',
    inputSchema: {
      type: 'object',
      properties: {
        days: {
          type: 'integer',
          description: '查看最近多少天（1-90，默认 7）',
          minimum: 1,
          maximum: 90,
          default: 7,
        },
      },
    },
  },
  {
    name: 'pomotroid_get_schedule',
    description:
      '查看指定日期（默认今天）的 24 小时日程时间表。软件未启动时也能直接安全读取。',
    inputSchema: {
      type: 'object',
      properties: {
        date: {
          type: 'string',
          description: '日期，格式 YYYY-MM-DD（留空则默认今天）',
        },
      },
    },
  },
  {
    name: 'pomotroid_set_schedule',
    description:
      '为指定日期（默认今天）排表或更新 24 小时日程时间表。支持整天替换（replace）或保留旧块合并追加（merge），也支持存为每日模板。软件运行中时桌面界面会立即刷新。',
    inputSchema: {
      type: 'object',
      properties: {
        date: {
          type: 'string',
          description: '日期，格式 YYYY-MM-DD（留空则默认今天）',
        },
        mode: {
          type: 'string',
          enum: ['replace', 'merge'],
          description: 'replace=替换为传入日程块（默认）；merge=保留已有日程并追加/合并新块',
          default: 'replace',
        },
        saveAsTemplate: {
          type: 'boolean',
          description: '是否同时保存为每日通用默认模板（默认 false）',
          default: false,
        },
        blocks: {
          type: 'array',
          description: '日程块列表',
          items: {
            type: 'object',
            properties: {
              id: { type: 'string', description: '可选块 ID' },
              startTime: { type: 'string', description: '开始时间，如 "09:00" 或 "14:30"' },
              endTime: { type: 'string', description: '结束时间，如 "11:00" 或 "16:30"' },
              startMin: { type: 'integer', description: '也可用当天第几分钟（0-1435）替代 startTime' },
              endMin: { type: 'integer', description: '也可用当天第几分钟（5-1440）替代 endTime' },
              title: { type: 'string', description: '日程任务标题（最多 60 字）' },
              color: {
                type: 'string',
                enum: ['focus', 'green', 'blue', 'amber', 'muted'],
                description: '色块主题色：focus(红/核心) green(绿) blue(蓝) amber(琥珀) muted(灰/休息)',
                default: 'focus',
              },
              done: { type: 'boolean', description: '是否已完成（默认 false）', default: false },
            },
            required: ['title'],
          },
        },
      },
      required: ['blocks'],
    },
  },
  {
    name: 'pomotroid_update_session_note',
    description:
      '为指定日期某条专注明细补充或修改学习备注（绝不删除历史数据）。',
    inputSchema: {
      type: 'object',
      properties: {
        date: {
          type: 'string',
          description: '日期 YYYY-MM-DD（留空默认今天）',
        },
        start: {
          type: 'number',
          description: '该专注明细的 start 毫秒时间戳（可从 pomotroid_get_study_summary 获取）',
        },
        note: {
          type: 'string',
          description: '新的备注内容（最多 120 字）',
        },
      },
      required: ['start', 'note'],
    },
  },
  {
    name: 'pomotroid_control_timer',
    description:
      '全权遥控 Pomotroid 计时器与窗口形态（开始指定分钟专注、15分钟休息、暂停/继续/重置、停止响铃、切换悬浮球/还原主窗、展开/收起左侧抽屉）。若桌面番茄钟当时未运行，会自动拉起软件再执行指令。',
    inputSchema: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: [
            'start_focus',
            'start_break',
            'pause',
            'resume',
            'toggle',
            'reset',
            'stop_alarm',
            'enter_orb',
            'exit_orb',
            'expand_drawer',
            'collapse_drawer',
          ],
          description: '要执行的遥控动作',
        },
        minutes: {
          type: 'integer',
          description: '仅 action=start_focus 时有效：专注时长（分钟，1-180，默认沿用上次设置或 25）',
          minimum: 1,
          maximum: 180,
        },
        taskTitle: {
          type: 'string',
          description: '仅 action=start_focus 时有效：本轮专注的任务备注（如“高数第三章刷题”）',
        },
      },
      required: ['action'],
    },
  },
];

// --- Tool Execution ---
async function handleToolCall(name, args = {}) {
  switch (name) {
    case 'pomotroid_get_status': {
      try {
        const health = await httpJson('GET', '/api/health', null, 1200);
        return {
          mode: 'live',
          ...health,
          currentSchedule: health.currentSchedule
            ? {
                ...health.currentSchedule,
                startTime: fmtMin(health.currentSchedule.startMin),
                endTime: fmtMin(health.currentSchedule.endMin),
              }
            : null,
        };
      } catch {
        const storeObj = loadStoreOffline();
        const key = todayKey();
        const rec = storeObj.days[key];
        const blocks = Array.isArray(rec?.schedule) ? rec.schedule : storeObj.scheduleTemplate || [];
        const now = new Date();
        const nowMin = now.getHours() * 60 + now.getMinutes();
        const active =
          blocks.find((b) => !b.done && b.startMin <= nowMin && nowMin < b.endMin) ||
          blocks.find((b) => b.startMin <= nowMin && nowMin < b.endMin) ||
          null;
        return {
          mode: 'offline',
          running: false,
          today: key,
          todayFocusSecs: Math.floor(rec?.secs || 0),
          todayFocusText: fmtDuration(rec?.secs || 0),
          currentSchedule: active
            ? { ...active, startTime: fmtMin(active.startMin), endTime: fmtMin(active.endMin) }
            : null,
          hint: 'Pomotroid 当前未运行；查统计和排日程可直接使用，下达计时指令时会自动启动软件。',
        };
      }
    }

    case 'pomotroid_get_study_summary': {
      const days = Math.max(1, Math.min(90, Math.round(Number(args.days) || 7)));
      if (await isAppRunning()) {
        const res = await httpJson('GET', `/api/stats/summary?days=${days}`, null, 2500);
        return {
          mode: 'live',
          ...res,
          totalText: fmtDuration(res.totalSecs),
          days: (res.days || []).map((d) => ({
            ...d,
            durationText: fmtDuration(d.secs),
          })),
        };
      }
      const storeObj = loadStoreOffline();
      const now = new Date();
      const list = [];
      let totalSecs = 0;
      let totalRounds = 0;
      for (let i = 0; i < days; i++) {
        const dt = new Date(now);
        dt.setDate(now.getDate() - i);
        const key = todayKey(dt);
        const rec = storeObj.days[key];
        const secs = Math.floor(rec?.secs || 0);
        const rounds = Math.floor(rec?.rounds || 0);
        totalSecs += secs;
        totalRounds += rounds;
        list.push({
          date: key,
          secs,
          durationText: fmtDuration(secs),
          rounds,
          sessions: Array.isArray(rec?.sessions) ? rec.sessions : [],
        });
      }
      const streaks = computeOfflineStreaks(storeObj.days);
      return {
        mode: 'offline',
        daysCount: days,
        today: todayKey(now),
        totalSecs,
        totalMins: Math.floor(totalSecs / 60),
        totalText: fmtDuration(totalSecs),
        totalRounds,
        currentStreak: streaks.current,
        longestStreak: streaks.longest,
        days: list,
      };
    }

    case 'pomotroid_get_schedule': {
      const date = typeof args.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(args.date) ? args.date : todayKey();
      if (await isAppRunning()) {
        const res = await httpJson('GET', `/api/schedule?date=${encodeURIComponent(date)}`, null, 2500);
        return { mode: 'live', ...enrichScheduleForDisplay(res) };
      }
      const storeObj = loadStoreOffline();
      const rec = storeObj.days[date];
      const hasCustom = Boolean(rec && Array.isArray(rec.schedule));
      const blocks = hasCustom ? rec.schedule : storeObj.scheduleTemplate || [];
      return {
        mode: 'offline',
        ...enrichScheduleForDisplay({
          date,
          blocks,
          isCustom: hasCustom,
          hasTemplate: (storeObj.scheduleTemplate || []).length > 0,
        }),
      };
    }

    case 'pomotroid_set_schedule': {
      const date = typeof args.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(args.date) ? args.date : todayKey();
      const mode = args.mode === 'merge' ? 'merge' : 'replace';
      const saveAsTemplate = Boolean(args.saveAsTemplate);
      const incoming = normalizeInputBlocks(args.blocks);

      const running = await isAppRunning();
      let finalBlocks = incoming;

      if (mode === 'merge') {
        let existing = [];
        if (running) {
          const cur = await httpJson('GET', `/api/schedule?date=${encodeURIComponent(date)}`, null, 2500);
          existing = Array.isArray(cur.blocks) ? cur.blocks : [];
        } else {
          const storeObj = loadStoreOffline();
          const rec = storeObj.days[date];
          existing = Array.isArray(rec?.schedule) ? rec.schedule : storeObj.scheduleTemplate || [];
        }
        const byId = new Map();
        for (const b of existing) byId.set(b.id, b);
        for (const b of incoming) byId.set(b.id, b);
        finalBlocks = normalizeInputBlocks(Array.from(byId.values()));
      }

      if (running) {
        const saved = await httpJson(
          'POST',
          '/api/schedule',
          { date, blocks: finalBlocks, saveAsTemplate },
          3000
        );
        return {
          mode: 'live',
          message: `已实时更新 ${date} 的 24 小时日程（共 ${saved.blocks.length} 个时段），桌面端已自动刷新。`,
          ...enrichScheduleForDisplay(saved),
        };
      }

      const storeObj = loadStoreOffline();
      if (saveAsTemplate) {
        storeObj.scheduleTemplate = finalBlocks.map((b) => ({ ...b, done: false }));
        if (finalBlocks.some((b) => b.done)) {
          const dayRec = ensureOfflineDay(storeObj, date);
          dayRec.schedule = finalBlocks;
        } else if (storeObj.days[date] && 'schedule' in storeObj.days[date]) {
          delete storeObj.days[date].schedule;
        }
      } else {
        const dayRec = ensureOfflineDay(storeObj, date);
        dayRec.schedule = finalBlocks;
      }
      saveStoreOfflineAtomic(storeObj);
      return {
        mode: 'offline',
        message: `已离线安全写入 ${date} 的 24 小时日程（共 ${finalBlocks.length} 个时段），下次打开番茄钟自动生效。`,
        ...enrichScheduleForDisplay({
          date,
          blocks: finalBlocks,
          isCustom: !saveAsTemplate || finalBlocks.some((b) => b.done),
          hasTemplate: storeObj.scheduleTemplate.length > 0,
        }),
      };
    }

    case 'pomotroid_update_session_note': {
      const date = typeof args.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(args.date) ? args.date : todayKey();
      const start = Number(args.start);
      const note = String(args.note ?? '').trim().slice(0, 120);
      if (!Number.isFinite(start)) {
        throw new Error('缺少有效的 start 毫秒时间戳');
      }
      if (await isAppRunning()) {
        const res = await httpJson('POST', '/api/stats/note', { date, start, note }, 2500);
        return { mode: 'live', ...res };
      }
      const storeObj = loadStoreOffline();
      const dayRec = storeObj.days[date];
      if (!dayRec || !Array.isArray(dayRec.sessions)) {
        return { mode: 'offline', ok: false, error: `${date} 暂无专注明细记录` };
      }
      const target = dayRec.sessions.find((s) => Number(s.start) === start);
      if (!target) {
        return { mode: 'offline', ok: false, error: `未找到 start=${start} 对应的专注明细` };
      }
      target.note = note;
      saveStoreOfflineAtomic(storeObj);
      return { mode: 'offline', ok: true, date, start, note };
    }

    case 'pomotroid_control_timer': {
      const action = String(args.action || '').trim();
      if (!action) throw new Error('必须指定 action');
      const wasRunning = await isAppRunning();
      if (!wasRunning) {
        await ensureAppRunning();
      }
      const payload = {
        action,
        minutes: args.minutes,
        taskTitle: args.taskTitle,
      };
      const res = await httpJson('POST', '/api/timer/control', payload, 3500);
      return {
        mode: 'live',
        autoLaunched: !wasRunning,
        ...res,
      };
    }

    default:
      throw new Error(`未知工具：${name}`);
  }
}

// --- JSON-RPC 2.0 over Stdio Transport ---
function writeMessage(obj) {
  process.stdout.write(JSON.stringify(obj) + '\n');
}

async function handleRequest(msg) {
  if (!msg || typeof msg !== 'object') return;
  const { id, method, params } = msg;

  // Notifications have no id and require no response
  if (id === undefined || id === null) {
    return;
  }

  try {
    if (method === 'initialize') {
      const clientProto = params?.protocolVersion || '2024-11-05';
      writeMessage({
        jsonrpc: '2.0',
        id,
        result: {
          protocolVersion: clientProto,
          capabilities: {
            tools: {},
          },
          serverInfo: {
            name: 'pomotroid',
            version: '1.7.1',
          },
        },
      });
      return;
    }

    if (method === 'ping') {
      writeMessage({ jsonrpc: '2.0', id, result: {} });
      return;
    }

    if (method === 'tools/list') {
      writeMessage({
        jsonrpc: '2.0',
        id,
        result: { tools: TOOLS },
      });
      return;
    }

    if (method === 'tools/call') {
      const toolName = params?.name;
      const toolArgs = params?.arguments || {};
      try {
        const output = await handleToolCall(toolName, toolArgs);
        writeMessage({
          jsonrpc: '2.0',
          id,
          result: {
            content: [
              {
                type: 'text',
                text: JSON.stringify(output, null, 2),
              },
            ],
          },
        });
      } catch (toolErr) {
        writeMessage({
          jsonrpc: '2.0',
          id,
          result: {
            isError: true,
            content: [
              {
                type: 'text',
                text: `执行失败：${toolErr?.message || String(toolErr)}`,
              },
            ],
          },
        });
      }
      return;
    }

    writeMessage({
      jsonrpc: '2.0',
      id,
      error: {
        code: -32601,
        message: `Method not found: ${method}`,
      },
    });
  } catch (err) {
    writeMessage({
      jsonrpc: '2.0',
      id,
      error: {
        code: -32603,
        message: err?.message || 'Internal error',
      },
    });
  }
}

let buffer = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk) => {
  buffer += chunk;
  while (true) {
    // Support both standard newline-delimited JSON and optional Content-Length headers
    const trimmed = buffer.trimStart();
    if (trimmed.startsWith('Content-Length:')) {
      const headerEnd = buffer.indexOf('\r\n\r\n');
      if (headerEnd === -1) break;
      const header = buffer.slice(0, headerEnd);
      const match = /Content-Length:\s*(\d+)/i.exec(header);
      if (!match) {
        buffer = buffer.slice(headerEnd + 4);
        continue;
      }
      const len = Number(match[1]);
      const bodyStart = headerEnd + 4;
      if (Buffer.byteLength(buffer.slice(bodyStart), 'utf8') < len) break;
      const body = buffer.slice(bodyStart, bodyStart + len);
      buffer = buffer.slice(bodyStart + len);
      try {
        handleRequest(JSON.parse(body));
      } catch {}
      continue;
    }

    const nlIdx = buffer.indexOf('\n');
    if (nlIdx === -1) break;
    const line = buffer.slice(0, nlIdx).trim();
    buffer = buffer.slice(nlIdx + 1);
    if (!line) continue;
    try {
      handleRequest(JSON.parse(line));
    } catch {}
  }
});

process.stdin.on('end', () => {
  process.exit(0);
});
