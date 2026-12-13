// AI Supervision helper: persistent low-overhead Windows active-window worker,
// screen capture, and OpenAI-compatible Vision LLM analysis.

const { desktopCapturer, net } = require('electron');
const { spawn } = require('child_process');

function httpFetch(url, options) {
  if (net && typeof net.fetch === 'function') {
    return net.fetch(url, options);
  }
  return fetch(url, options);
}

const PRIVACY_APPS = new Set([
  'wechat',
  'weixin',
  'qq',
  'tim',
  'telegram',
  'discord',
  'keepass',
  'keepassxc',
  '1password',
  'bitwarden',
]);

const PRIVACY_TITLE_KEYWORDS = ['密码', '银行', '支付宝', '微信支付', 'bank', 'password', 'wallet', '支付'];

const BROWSER_APPS = new Set([
  'chrome',
  'msedge',
  'firefox',
  'brave',
  'opera',
  'arc',
  'vivaldi',
  '360chrome',
  'qqbrowser',
]);

const STUDY_APPS = new Set([
  'winword',
  'excel',
  'powerpnt',
  'wps',
  'et',
  'wpp',
  'code',
  'cursor',
  'antigravity',
  'pycharm64',
  'idea64',
  'devenv',
  'obsidian',
  'notion',
  'typora',
  'acrobat',
  'acrord32',
  'sumatrapdf',
  'foxitpdfreader',
  'cajviewer',
  'zotero',
  'anki',
  'onenote',
  'xmind',
  'matlab',
  'spss',
  'notepad',
]);

const DISTRACT_APPS = new Set([
  'steam',
  'steamwebhelper',
  'epicgameslauncher',
  'wegame',
  'yuanshen',
  'starrail',
  'leagueclient',
  'valorant',
  'dota2',
  'cs2',
  'bilibili',
  'douyin',
  'kuaishou',
  'potplayer',
  'potplayermini64',
  'vlc',
  'cloudmusic',
  'qqmusic',
]);

// Persistent PowerShell worker: compiles Win32FG once, then serves foreground window queries in <5ms.
const PS_WORKER_BOOT = [
  '[Console]::OutputEncoding = [System.Text.Encoding]::UTF8',
  '[Console]::InputEncoding = [System.Text.Encoding]::UTF8',
  'Add-Type @"',
  'using System;',
  'using System.Runtime.InteropServices;',
  'using System.Text;',
  'public class Win32FG {',
  '  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();',
  '  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowText(IntPtr hWnd, StringBuilder text, int count);',
  '  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);',
  '}',
  '"@',
  'while (($line = [Console]::In.ReadLine()) -ne $null) {',
  '  if ($line -eq "EXIT") { break }',
  '  $hwnd = [Win32FG]::GetForegroundWindow()',
  '  $sb = New-Object System.Text.StringBuilder 256',
  '  [void][Win32FG]::GetWindowText($hwnd, $sb, 256)',
  '  $pidOut = 0',
  '  [void][Win32FG]::GetWindowThreadProcessId($hwnd, [ref]$pidOut)',
  '  $procName = ""',
  '  if ($pidOut -gt 0) {',
  '    try { $procName = (Get-Process -Id $pidOut -ErrorAction Stop).ProcessName } catch {}',
  '  }',
  '  $json = @{ processName = $procName; windowTitle = $sb.ToString() } | ConvertTo-Json -Compress',
  '  [Console]::Out.WriteLine($json)',
  '  [Console]::Out.Flush()',
  '}',
].join('\n');

const PS_WORKER_ENCODED = Buffer.from(PS_WORKER_BOOT, 'utf16le').toString('base64');

let psWorker = null;
let psStdoutBuf = '';
let pendingQueue = [];

function resetWorker() {
  if (psWorker) {
    try {
      psWorker.kill();
    } catch {}
    psWorker = null;
  }
  psStdoutBuf = '';
  const stale = pendingQueue.splice(0, pendingQueue.length);
  for (const item of stale) {
    clearTimeout(item.timer);
    item.resolve({ processName: '', windowTitle: '' });
  }
}

function ensureWorker() {
  if (psWorker && !psWorker.killed && psWorker.exitCode === null) {
    return psWorker;
  }
  resetWorker();
  try {
    const child = spawn(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-EncodedCommand', PS_WORKER_ENCODED],
      {
        windowsHide: true,
        stdio: ['pipe', 'pipe', 'ignore'],
      }
    );
    psWorker = child;

    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk) => {
      psStdoutBuf += chunk;
      let idx;
      while ((idx = psStdoutBuf.indexOf('\n')) !== -1) {
        const line = psStdoutBuf.slice(0, idx).trim();
        psStdoutBuf = psStdoutBuf.slice(idx + 1);
        if (!line) continue;
        const item = pendingQueue.shift();
        if (!item) continue;
        clearTimeout(item.timer);
        try {
          const parsed = JSON.parse(line);
          item.resolve({
            processName: String(parsed.processName || ''),
            windowTitle: String(parsed.windowTitle || ''),
          });
        } catch {
          item.resolve({ processName: '', windowTitle: '' });
        }
      }
    });

    child.on('exit', () => {
      if (psWorker === child) {
        psWorker = null;
      }
      const stale = pendingQueue.splice(0, pendingQueue.length);
      for (const item of stale) {
        clearTimeout(item.timer);
        item.resolve({ processName: '', windowTitle: '' });
      }
    });

    child.on('error', () => {
      if (psWorker === child) resetWorker();
    });

    return child;
  } catch {
    psWorker = null;
    return null;
  }
}

function getActiveWindowInfo() {
  return new Promise((resolve) => {
    const worker = ensureWorker();
    if (!worker || !worker.stdin.writable) {
      resolve({ processName: '', windowTitle: '' });
      return;
    }
    const timer = setTimeout(() => {
      const i = pendingQueue.findIndex((p) => p.resolve === resolve);
      if (i !== -1) pendingQueue.splice(i, 1);
      resolve({ processName: '', windowTitle: '' });
    }, 3500);

    pendingQueue.push({ resolve, timer });
    try {
      worker.stdin.write('QUERY\n');
    } catch {
      clearTimeout(timer);
      const i = pendingQueue.findIndex((p) => p.resolve === resolve);
      if (i !== -1) pendingQueue.splice(i, 1);
      resolve({ processName: '', windowTitle: '' });
    }
  });
}

function dispose() {
  if (psWorker && psWorker.stdin && psWorker.stdin.writable) {
    try {
      psWorker.stdin.write('EXIT\n');
    } catch {}
  }
  resetWorker();
}

function isPrivacyWindow(procLower, titleLower) {
  if (PRIVACY_APPS.has(procLower)) return true;
  return PRIVACY_TITLE_KEYWORDS.some((kw) => titleLower.includes(kw));
}

async function captureScreenDataUrl() {
  try {
    const sources = await desktopCapturer.getSources({
      types: ['screen'],
      thumbnailSize: { width: 854, height: 480 },
    });
    if (!sources || sources.length === 0) return null;
    const jpegBuf = sources[0].thumbnail.toJPEG(62);
    if (!jpegBuf || jpegBuf.length === 0) return null;
    return `data:image/jpeg;base64,${jpegBuf.toString('base64')}`;
  } catch {
    return null;
  }
}

function normalizeEndpoint(baseUrl) {
  let clean = String(baseUrl || '').trim().replace(/\/+$/, '');
  if (!clean) return '';
  if (!/^https?:\/\//i.test(clean)) {
    clean = `https://${clean}`;
  }
  if (clean.endsWith('/chat/completions')) return clean;
  return `${clean}/chat/completions`;
}

function extractJsonObject(text) {
  const raw = String(text || '').trim();
  const fenced = raw.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
  try {
    return JSON.parse(fenced);
  } catch {
    const match = fenced.match(/\{[\s\S]*\}/);
    if (match) {
      try {
        return JSON.parse(match[0]);
      } catch {}
    }
    return null;
  }
}

function formatFetchError(err, timeoutSecs) {
  if (err && (err.name === 'AbortError' || /aborted/i.test(String(err.message || '')))) {
    return `API 请求超时（${timeoutSecs}秒），请检查网络或接口地址`;
  }
  const msg = err?.message || String(err);
  if (/Invalid URL/i.test(msg)) {
    return 'API 地址格式不正确，请检查是否填写完整';
  }
  return `网络或接口错误：${msg}`;
}

async function analyzeFrame({ cameraDataUrl, apiBaseUrl, apiKey, model, studyGoal, scheduleContext, signal }) {
  const endpoint = normalizeEndpoint(apiBaseUrl);
  if (!endpoint || !apiKey || !model) {
    throw new Error('请先在设置中填写视觉模型的 API 地址、模型名称和 API Key');
  }

  const winInfo = await getActiveWindowInfo();
  const procLower = winInfo.processName.toLowerCase();
  const titleLower = winInfo.windowTitle.toLowerCase();
  const privacySkipped = isPrivacyWindow(procLower, titleLower);
  const isBrowser = BROWSER_APPS.has(procLower);
  const isStudyApp = STUDY_APPS.has(procLower);
  const isDistractApp = DISTRACT_APPS.has(procLower);

  let screenDataUrl = null;
  if (!privacySkipped && (isBrowser || (!isStudyApp && !isDistractApp && procLower !== 'electron'))) {
    screenDataUrl = await captureScreenDataUrl();
  }

  let windowHint = `当前电脑前台窗口：${winInfo.processName || '未知'}`;
  if (winInfo.windowTitle) {
    windowHint += ` - "${winInfo.windowTitle.slice(0, 80)}"`;
  }
  if (privacySkipped) {
    windowHint += '（属于聊天/隐私类软件，出于隐私保护未提供屏幕截图）';
  } else if (isStudyApp) {
    windowHint += '（常见学习/办公软件）';
  } else if (isDistractApp) {
    windowHint += '（常见娱乐/游戏软件）';
  } else if (screenDataUrl) {
    windowHint += '（已附上电脑屏幕缩略图，请结合判断屏幕内容是否属于学习）';
  }

  const contextParts = [];
  if (scheduleContext) {
    contextParts.push(
      `用户 24 小时日程表当前时段安排：「${scheduleContext}」（若屏幕、网课、资料或纸笔内容与此安排一致，请明确判定为 studying，避免误判）。`
    );
  }
  if (studyGoal) {
    contextParts.push(`用户补充学习目标：「${studyGoal}」。`);
  }
  const goalLine = contextParts.join('\n');

  const systemPrompt = [
    '你是一个严格但公正的个人学习监督助手。请根据用户摄像头画面、电脑前台信息和当前日程安排，判断用户当前状态。',
    '只允许返回纯 JSON，不要包含多余解释，格式为：{"state":"studying"|"distracted"|"away","reason":"不超过10个字的中文简短说明","activity":"不超过14个字的当前具体学习内容，仅studying时填写，否则为空字符串"}。',
    '判定标准：',
    '1. "away"：摄像头画面中没有人、空椅子、或人明显离开座位。',
    '2. "studying"：',
    '   - 人在座位上低头看书、写作业、做纸笔笔记（且手中没有拿手机刷屏）；',
    '   - 人在座位上抬头看电脑屏幕，且前台窗口/屏幕内容属于学习、看网课、查资料、读论文、写文档、写代码，或与当前日程安排相符。',
    '3. "distracted"：',
    '   - 人在座位上但手里拿着/低头刷手机；',
    '   - 人趴在桌上睡觉、明显发呆玩乐；',
    '   - 人看着电脑屏幕，但前台窗口或屏幕内容明显是娱乐视频、聊天社交、逛微博/推特/B站娱乐区、玩游戏等非学习内容。',
  ].join('\n');

  const userContent = [
    {
      type: 'text',
      text: `${goalLine ? goalLine + '\n' : ''}${windowHint}\n图1是摄像头画面${screenDataUrl ? '，图2是当前电脑屏幕缩略图' : ''}。请输出 JSON。`,
    },
  ];

  if (cameraDataUrl) {
    userContent.push({
      type: 'image_url',
      image_url: { url: cameraDataUrl },
    });
  }
  if (screenDataUrl) {
    userContent.push({
      type: 'image_url',
      image_url: { url: screenDataUrl },
    });
  }

  const controller = new AbortController();
  let timedOut = false;
  const timeoutId = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, 20000);

  const onExternalAbort = () => controller.abort();
  if (signal) {
    if (signal.aborted) {
      clearTimeout(timeoutId);
      throw new Error('已取消检测');
    }
    signal.addEventListener('abort', onExternalAbort, { once: true });
  }

  try {
    const res = await httpFetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model,
        temperature: 0.1,
        max_tokens: 300,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userContent },
        ],
      }),
      signal: controller.signal,
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new Error(`API 请求失败 (${res.status}): ${errText.slice(0, 120)}`);
    }

    const data = await res.json();
    const content = data?.choices?.[0]?.message?.content || '';
    const parsed = extractJsonObject(content);
    const validStates = new Set(['studying', 'distracted', 'away']);
    if (!parsed || !validStates.has(parsed.state)) {
      throw new Error('模型未返回有效识别结果，请确认当前模型支持图片/视觉输入');
    }

    const state = parsed.state;
    const reason =
      typeof parsed.reason === 'string' && parsed.reason.trim()
        ? parsed.reason.trim().slice(0, 20)
        : state === 'away'
          ? '离开座位'
          : state === 'distracted'
            ? '检测到分心'
            : '正在专注学习';

    const activity =
      state === 'studying' && typeof parsed.activity === 'string'
        ? parsed.activity
            .trim()
            .replace(/^[「"'\u201c]+|[」"'\u201d]+$/g, '')
            .slice(0, 14)
        : '';

    return {
      state,
      reason,
      activity,
      screenChecked: Boolean(screenDataUrl),
      activeApp: winInfo.processName || '',
    };
  } catch (err) {
    if (signal && signal.aborted && !timedOut) {
      throw new Error('已取消检测');
    }
    if (err instanceof Error && (err.message.startsWith('API 请求失败') || err.message.startsWith('模型未返回有效'))) {
      throw err;
    }
    throw new Error(formatFetchError(err, 20));
  } finally {
    clearTimeout(timeoutId);
    if (signal) {
      signal.removeEventListener('abort', onExternalAbort);
    }
  }
}

async function testVisionConnection({ apiBaseUrl, apiKey, model }) {
  const endpoint = normalizeEndpoint(apiBaseUrl);
  if (!endpoint || !apiKey || !model) {
    return { ok: false, message: '请先填写 API 地址、模型名称和 API Key' };
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 12000);
  try {
    const res = await httpFetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model,
        max_tokens: 32,
        messages: [{ role: 'user', content: '请只回复 OK' }],
      }),
      signal: controller.signal,
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      let hint = '';
      if (res.status === 401 && endpoint.includes('dashscope.aliyuncs.com')) {
        hint = '（若为国际站/新加坡 Key，请将地址改为 dashscope-intl.aliyuncs.com）';
      }
      return { ok: false, message: `连接失败 (${res.status})：${errText.slice(0, 100)}${hint}` };
    }
    return { ok: true, message: '连接成功！可以开启 AI 监督模式了。' };
  } catch (e) {
    return { ok: false, message: formatFetchError(e, 12) };
  } finally {
    clearTimeout(timeoutId);
  }
}

module.exports = {
  analyzeFrame,
  testVisionConnection,
  getActiveWindowInfo,
  dispose,
};
