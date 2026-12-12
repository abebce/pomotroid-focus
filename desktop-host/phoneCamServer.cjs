// Built-in HTTPS LAN server for using any phone browser
// as a wireless, zero-app, zero-album-storage AI supervision camera.

const https = require('https');
const crypto = require('crypto');
const os = require('os');
const fs = require('fs');
const path = require('path');

const DEFAULT_PORT = 18443;
const VIRTUAL_IFACE_RE =
  /tun|tap|vpn|clash|elephant|meta|mihomo|sing-box|tailscale|wireguard|zerotier|vethernet|wsl|docker|vmware|virtualbox|hyper-v/i;

function isPrivateLanIpv4(ip) {
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some((n) => Number.isNaN(n) || n < 0 || n > 255)) return false;
  const [a, b] = parts;
  if (a === 192 && b === 168) return true;
  if (a === 10) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  return false;
}

function getCandidateLanIps() {
  const ifaces = os.networkInterfaces();
  const ranked = [];

  for (const [name, addrs] of Object.entries(ifaces)) {
    if (!Array.isArray(addrs)) continue;
    const isVirtualName = VIRTUAL_IFACE_RE.test(name);
    for (const addr of addrs) {
      if (addr.family !== 'IPv4' || addr.internal) continue;
      if (addr.mac === '00:00:00:00:00:00') continue;
      const ip = addr.address;
      // Filter link-local (169.254.*), benchmark/Clash fake-IP (198.18-19.*), and CGNAT (100.64.*)
      if (ip.startsWith('169.254.') || ip.startsWith('198.18.') || ip.startsWith('198.19.')) continue;
      const parts = ip.split('.').map(Number);
      if (parts[0] === 100 && parts[1] >= 64 && parts[1] <= 127) continue;

      let score = 0;
      if (!isVirtualName) score += 100;
      if (isPrivateLanIpv4(ip)) score += 50;
      if (/wlan|wi-fi|wifi|ethernet|以太网/i.test(name)) score += 20;
      if (ip.startsWith('192.168.')) score += 10;
      ranked.push({ name, ip, score });
    }
  }

  ranked.sort((a, b) => b.score - a.score);
  return ranked;
}

// --- Pure Node.js X.509 v3 DER Self-Signed Certificate Builder (no openssl binary needed) ---

function derLen(len) {
  if (len < 0x80) return Buffer.from([len]);
  const bytes = [];
  let n = len;
  while (n > 0) {
    bytes.unshift(n & 0xff);
    n >>= 8;
  }
  return Buffer.from([0x80 | bytes.length, ...bytes]);
}

function derTag(tag, content) {
  return Buffer.concat([Buffer.from([tag]), derLen(content.length), content]);
}

function derSeq(items) {
  return derTag(0x30, Buffer.concat(items));
}

function derSet(items) {
  return derTag(0x31, Buffer.concat(items));
}

function derOid(oidStr) {
  const nums = oidStr.split('.').map(Number);
  const out = [40 * nums[0] + nums[1]];
  for (let i = 2; i < nums.length; i++) {
    let val = nums[i];
    if (val === 0) {
      out.push(0);
      continue;
    }
    const enc = [];
    while (val > 0) {
      enc.unshift((val & 0x7f) | (enc.length > 0 ? 0x80 : 0));
      val >>= 7;
    }
    out.push(...enc);
  }
  return derTag(0x06, Buffer.from(out));
}

function derUtf8(str) {
  return derTag(0x0c, Buffer.from(str, 'utf8'));
}

function derInt(buf) {
  let b = buf;
  if (b[0] & 0x80) {
    b = Buffer.concat([Buffer.from([0x00]), b]);
  }
  return derTag(0x02, b);
}

function derBitString(buf) {
  return derTag(0x03, Buffer.concat([Buffer.from([0x00]), buf]));
}

function derUtcTime(date) {
  const pad = (n) => String(n).padStart(2, '0');
  const yy = pad(date.getUTCFullYear() % 100);
  const mm = pad(date.getUTCMonth() + 1);
  const dd = pad(date.getUTCDate());
  const hh = pad(date.getUTCHours());
  const mi = pad(date.getUTCMinutes());
  const ss = pad(date.getUTCSeconds());
  return derTag(0x17, Buffer.from(`${yy}${mm}${dd}${hh}${mi}${ss}Z`, 'ascii'));
}

function generateSelfSignedCert(ipList) {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'der' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });

  const serialBytes = crypto.randomBytes(8);
  serialBytes[0] &= 0x7f; // ensure positive
  if (serialBytes[0] === 0) serialBytes[0] = 0x01;

  // sha256WithRSAEncryption: 1.2.840.113549.1.1.11
  const sigAlg = derSeq([derOid('1.2.840.113549.1.1.11'), Buffer.from([0x05, 0x00])]);
  // CN=Pomotroid Local Cam
  const cnName = derSeq([derSet([derSeq([derOid('2.5.4.3'), derUtf8('Pomotroid Local Cam')])])]);

  const notBefore = new Date(Date.now() - 24 * 3600 * 1000);
  const notAfter = new Date(Date.now() + 5 * 365 * 24 * 3600 * 1000);
  const validity = derSeq([derUtcTime(notBefore), derUtcTime(notAfter)]);

  // SAN extension (2.5.29.17): dNSName localhost + all candidate LAN IPv4s + 127.0.0.1
  const sanEntries = [derTag(0x82, Buffer.from('localhost', 'ascii'))];
  const uniqueIps = Array.from(new Set(['127.0.0.1', ...ipList]));
  for (const ip of uniqueIps) {
    const octets = ip.split('.').map(Number);
    if (octets.length === 4 && octets.every((n) => n >= 0 && n <= 255)) {
      sanEntries.push(derTag(0x87, Buffer.from(octets)));
    }
  }
  const sanExt = derSeq([derOid('2.5.29.17'), derTag(0x04, derSeq(sanEntries))]);
  const bcExt = derSeq([
    derOid('2.5.29.19'),
    Buffer.from([0x01, 0x01, 0xff]), // critical = TRUE
    derTag(0x04, derSeq([])), // CA:FALSE
  ]);
  const kuExt = derSeq([
    derOid('2.5.29.15'),
    Buffer.from([0x01, 0x01, 0xff]),
    derTag(0x04, derBitString(Buffer.from([0xa0]))), // digitalSignature | keyEncipherment
  ]);

  const extensions = derTag(0xa3, derSeq([bcExt, kuExt, sanExt]));
  const version = derTag(0xa0, derInt(Buffer.from([0x02]))); // v3

  const tbs = derSeq([
    version,
    derInt(serialBytes),
    sigAlg,
    cnName,
    validity,
    cnName,
    publicKey,
    extensions,
  ]);

  const signer = crypto.createSign('SHA256');
  signer.update(tbs);
  const sig = signer.sign(privateKey);

  const certDer = derSeq([tbs, sigAlg, derBitString(sig)]);
  const b64 = certDer.toString('base64').match(/.{1,64}/g).join('\n');
  const certPem = `-----BEGIN CERTIFICATE-----\n${b64}\n-----END CERTIFICATE-----\n`;

  return { key: privateKey, cert: certPem };
}

function loadOrCreateCert(cachePath, ipList) {
  const sigKey = Array.from(new Set(ipList)).sort().join(',');
  try {
    if (cachePath && fs.existsSync(cachePath)) {
      const cached = JSON.parse(fs.readFileSync(cachePath, 'utf8'));
      if (cached && cached.key && cached.cert && cached.sigKey === sigKey) {
        return { key: cached.key, cert: cached.cert };
      }
    }
  } catch {}

  const pair = generateSelfSignedCert(ipList);
  try {
    if (cachePath) {
      fs.mkdirSync(path.dirname(cachePath), { recursive: true });
      fs.writeFileSync(cachePath, JSON.stringify({ ...pair, sigKey }), 'utf8');
    }
  } catch {}
  return pair;
}

// --- Mobile Camera Web Page (served to Phone Browser) ---

function buildMobileHtml(token) {
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no" />
  <title>Pomotroid 手机超级镜头</title>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; -webkit-tap-highlight-color: transparent; }
    html, body {
      width: 100%; height: 100%;
      background: #141821; color: #e6ecf8;
      font-family: -apple-system, BlinkMacSystemFont, "HarmonyOS Sans SC", "PingFang SC", sans-serif;
      overflow: hidden;
    }
    .wrap {
      height: 100%; display: flex; flex-direction: column;
      padding: 16px; gap: 12px; max-width: 520px; margin: 0 auto;
    }
    .header {
      display: flex; align-items: center; justify-content: space-between;
      padding: 10px 14px; border-radius: 12px;
      background: rgba(255,255,255,0.06);
    }
    .title { font-size: 15px; font-weight: 600; }
    .badge {
      font-size: 12px; padding: 4px 10px; border-radius: 999px;
      background: rgba(78,201,139,0.16); color: #4ec98b;
    }
    .badge.wait { background: rgba(229,181,103,0.16); color: #e5b567; }
    .badge.err { background: rgba(235,87,87,0.18); color: #ff7a7a; }
    .stage {
      position: relative; flex: 1; min-height: 220px;
      background: #0b0e14; border-radius: 14px; overflow: hidden;
      border: 1px solid rgba(255,255,255,0.08);
      display: flex; align-items: center; justify-content: center;
    }
    video { width: 100%; height: 100%; object-fit: contain; background: #000; }
    .lens-hud {
      position: absolute; top: 8px; left: 8px;
      background: rgba(0,0,0,0.58); color: #cbd5e1;
      padding: 4px 9px; border-radius: 999px; font-size: 11px;
      backdrop-filter: blur(6px);
    }
    .tip-overlay {
      position: absolute; bottom: 10px; left: 10px; right: 10px;
      background: rgba(0,0,0,0.58); color: #d8e2f5;
      padding: 8px 12px; border-radius: 10px; font-size: 12px; line-height: 1.45;
      backdrop-filter: blur(6px);
    }
    .controls { display: grid; grid-template-columns: 1fr 1fr 1fr; gap: 8px; }
    button {
      border: none; border-radius: 12px; padding: 12px 8px;
      font-size: 13px; font-weight: 600; cursor: pointer;
      color: #e6ecf8; background: rgba(255,255,255,0.1);
    }
    button.wide-on {
      background: rgba(78,201,139,0.22);
      border: 1px solid rgba(78,201,139,0.5);
      color: #4ec98b;
    }
    button:active { opacity: 0.8; }
    .btn-primary {
      grid-column: 1 / -1;
      background: #1f2937; border: 1px solid rgba(78,201,139,0.45); color: #4ec98b;
      padding: 15px; font-size: 15px;
    }
    .footer {
      text-align: center; font-size: 12px; color: #8c98b0; line-height: 1.5;
    }
    .oled-black {
      display: none; position: fixed; inset: 0; z-index: 999;
      background: #000000; color: #475063;
      flex-direction: column; align-items: center; justify-content: center;
      gap: 10px; user-select: none; text-align: center; padding: 24px;
    }
    .oled-black.on { display: flex; }
    .oled-dot {
      width: 8px; height: 8px; border-radius: 50%; background: #266b48;
    }
    .oled-text { font-size: 13px; color: #424a59; }
  </style>
</head>
<body>
  <div class="wrap">
    <div class="header">
      <div class="title">Pomotroid 超级镜头</div>
      <div id="badge" class="badge wait">正在打开镜头...</div>
    </div>

    <div class="stage">
      <video id="video" autoplay playsinline muted></video>
      <div id="lensHud" class="lens-hud">4:3 全视野</div>
      <div id="tip" class="tip-overlay">
        如画面偏窄，可点下方<strong>「切广角镜头」</strong>轮换后置超广角，或<strong>横放手机</strong>获得更宽视野。
      </div>
    </div>

    <div class="controls">
      <button id="switchCam">切广角镜头</button>
      <button id="wideZoom">最广缩放</button>
      <button id="shootNow">立即传 1 帧</button>
      <button id="blackBtn" class="btn-primary">🌙 纯黑省电防烧屏模式</button>
    </div>

    <div class="footer" id="stats">
      仅在内存按需抓拍（0 张存相册），退出页面即停止。
    </div>
  </div>

  <div id="oledMask" class="oled-black">
    <div class="oled-dot"></div>
    <div id="oledInfo" class="oled-text">AI 监督连接中 · 双击屏幕恢复预览</div>
  </div>

  <script>
    const TOKEN = ${JSON.stringify(token)};
    const video = document.getElementById('video');
    const badge = document.getElementById('badge');
    const stats = document.getElementById('stats');
    const lensHud = document.getElementById('lensHud');
    const switchCamBtn = document.getElementById('switchCam');
    const wideZoomBtn = document.getElementById('wideZoom');
    const oledMask = document.getElementById('oledMask');
    const oledInfo = document.getElementById('oledInfo');

    let stream = null;
    let videoDevices = [];
    let deviceIdx = 0;
    let zoomCaps = null;
    let isMinZoom = true;
    let sentCount = 0;
    let wakeLock = null;
    let activePolling = true;
    let lastUploadAt = 0;
    let intervalSecs = 30;
    let pcSuperviseActive = false;

    function setBadge(text, cls) {
      badge.textContent = text;
      badge.className = 'badge ' + (cls || '');
    }

    async function keepAwake() {
      try {
        if ('wakeLock' in navigator && !wakeLock) {
          wakeLock = await navigator.wakeLock.request('screen');
          wakeLock.addEventListener('release', () => { wakeLock = null; });
        }
      } catch {}
    }

    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') keepAwake();
    });

    function stopStream() {
      if (stream) {
        for (const t of stream.getTracks()) { try { t.stop(); } catch {} }
        stream = null;
      }
    }

    function updateLensHud() {
      const vw = video.videoWidth || 0;
      const vh = video.videoHeight || 0;
      const idxText = videoDevices.length > 0 ? ('镜头 ' + (deviceIdx + 1) + '/' + videoDevices.length) : '默认镜头';
      switchCamBtn.textContent = videoDevices.length > 1 ? ('切换(' + (deviceIdx + 1) + '/' + videoDevices.length + ')') : '切广角镜头';
      let zText = '';
      if (zoomCaps) {
        const zVal = isMinZoom ? zoomCaps.min : Math.min(zoomCaps.max, Math.max(zoomCaps.min, 1));
        zText = ' · ' + Number(zVal).toFixed(1) + 'x';
        wideZoomBtn.textContent = isMinZoom ? ('广角 ' + Number(zoomCaps.min).toFixed(1) + 'x') : '标准 1.0x';
        wideZoomBtn.className = isMinZoom ? 'wide-on' : '';
      } else {
        wideZoomBtn.textContent = '原生视角';
        wideZoomBtn.className = '';
      }
      lensHud.textContent = idxText + (vw ? (' · ' + vw + '×' + vh) : '') + zText;
    }

    async function applyTrackZoom(useMin) {
      if (!stream) return;
      const track = stream.getVideoTracks()[0];
      if (!track || typeof track.getCapabilities !== 'function') {
        zoomCaps = null;
        updateLensHud();
        return;
      }
      try {
        const caps = track.getCapabilities();
        if (caps && caps.zoom && typeof caps.zoom.min === 'number') {
          zoomCaps = caps.zoom;
          isMinZoom = useMin;
          const targetZoom = useMin ? caps.zoom.min : Math.min(caps.zoom.max, Math.max(caps.zoom.min, 1));
          await track.applyConstraints({ advanced: [{ zoom: targetZoom }] });
        } else {
          zoomCaps = null;
        }
      } catch {
        zoomCaps = null;
      }
      updateLensHud();
    }

    async function refreshDeviceList(activeDeviceId) {
      try {
        const all = await navigator.mediaDevices.enumerateDevices();
        videoDevices = all.filter(d => d.kind === 'videoinput');
        // Sort rear/ultra-wide cameras first so switching immediately hits wide back lenses
        videoDevices.sort((a, b) => {
          const score = (d) => {
            const l = (d.label || '').toLowerCase();
            let s = 0;
            if (/back|rear|environment|后置/.test(l)) s += 10;
            if (/ultra|wide|0\.5|0\.6|广角/.test(l)) s += 20;
            if (/tele|macro|depth|长焦|微距/.test(l)) s -= 5;
            return s;
          };
          return score(b) - score(a);
        });
        if (activeDeviceId) {
          const matched = videoDevices.findIndex(d => d.deviceId === activeDeviceId);
          if (matched >= 0) deviceIdx = matched;
        }
      } catch {}
    }

    async function startCamera(specificDeviceId) {
      stopStream();
      try {
        // Request native 4:3 sensor resolution (1280x960) for ~33% taller FOV than cropped 16:9
        const baseVideo = {
          width: { ideal: 1280 },
          height: { ideal: 960 },
          aspectRatio: { ideal: 4 / 3 },
        };
        const constraints = specificDeviceId
          ? { video: { ...baseVideo, deviceId: { exact: specificDeviceId } }, audio: false }
          : { video: { ...baseVideo, facingMode: { ideal: 'environment' } }, audio: false };
        stream = await navigator.mediaDevices.getUserMedia(constraints);
        video.srcObject = stream;
        await video.play();

        const currentTrack = stream.getVideoTracks()[0];
        const currentId = currentTrack && currentTrack.getSettings ? currentTrack.getSettings().deviceId : '';
        if (!specificDeviceId) {
          await refreshDeviceList(currentId);
          // If an explicit ultra-wide rear lens exists and differs from the default opened lens, auto-switch to it!
          const ultraIdx = videoDevices.findIndex(d => /ultra|0\.5|0\.6|广角/i.test(d.label || '') && /back|rear|environment|后置/i.test(d.label || ''));
          if (ultraIdx >= 0 && videoDevices[ultraIdx].deviceId !== currentId) {
            deviceIdx = ultraIdx;
            await startCamera(videoDevices[ultraIdx].deviceId);
            return;
          }
        }
        await applyTrackZoom(true);
        setBadge('已连接电脑', '');
        await keepAwake();
        setTimeout(() => sendFrame(), 500);
      } catch (e) {
        setBadge('无法访问镜头', 'err');
        stats.textContent = '请点击浏览器提示允许使用摄像头（' + (e.message || e) + '）';
      }
    }

    async function sendFrame() {
      if (!stream || video.videoWidth === 0) return;
      try {
        const w = Math.min(960, video.videoWidth);
        const h = Math.max(240, Math.round((video.videoHeight / video.videoWidth) * w));
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(video, 0, 0, w, h);
        const dataUrl = canvas.toDataURL('image/jpeg', 0.78);
        const res = await fetch('/frame?k=' + encodeURIComponent(TOKEN), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ dataUrl }),
        });
        if (res.ok) {
          sentCount += 1;
          lastUploadAt = Date.now();
          const nowStr = new Date().toLocaleTimeString('zh-CN', { hour12: false });
          stats.textContent = '已发送 ' + sentCount + ' 帧 · 最近 ' + nowStr + ' · 相册 0 占用';
          oledInfo.textContent = 'AI 监督运行中（已传 ' + sentCount + ' 帧）· 双击恢复预览';
        }
      } catch {
        setBadge('网络波动', 'wait');
      }
    }

    async function pollLoop() {
      while (activePolling) {
        try {
          const res = await fetch('/poll?k=' + encodeURIComponent(TOKEN));
          if (res.ok) {
            const info = await res.json();
            intervalSecs = info.intervalSecs || 30;
            pcSuperviseActive = Boolean(info.active);
            setBadge(pcSuperviseActive ? 'AI 监督中' : '已连接待命', '');
            const elapsedSinceLast = (Date.now() - lastUploadAt) / 1000;
            if (info.captureNow || (pcSuperviseActive && elapsedSinceLast >= intervalSecs)) {
              await sendFrame();
            }
          } else {
            setBadge('已断开', 'err');
          }
        } catch {
          setBadge('等待电脑...', 'wait');
          await new Promise(r => setTimeout(r, 2000));
        }
      }
    }

    switchCamBtn.addEventListener('click', async () => {
      if (videoDevices.length <= 1) await refreshDeviceList();
      if (videoDevices.length > 0) {
        deviceIdx = (deviceIdx + 1) % videoDevices.length;
        await startCamera(videoDevices[deviceIdx].deviceId);
      } else {
        await startCamera();
      }
    });

    wideZoomBtn.addEventListener('click', async () => {
      if (zoomCaps) {
        await applyTrackZoom(!isMinZoom);
        setTimeout(() => sendFrame(), 300);
      } else {
        stats.textContent = '当前镜头不支持变焦，请点左侧「切换」尝试其他物理超广角镜头';
      }
    });

    document.getElementById('shootNow').addEventListener('click', () => {
      sendFrame();
    });

    document.getElementById('blackBtn').addEventListener('click', async () => {
      await keepAwake();
      oledMask.classList.add('on');
    });

    let lastTap = 0;
    oledMask.addEventListener('click', () => {
      const now = Date.now();
      if (now - lastTap < 350) {
        oledMask.classList.remove('on');
      }
      lastTap = now;
    });

    startCamera();
    pollLoop();
  </script>
</body>
</html>`;
}

// --- Server State Controller ---

let server = null;
let serverPort = DEFAULT_PORT;
let currentToken = '';
let selectedLanIp = '';
let latestFrameDataUrl = '';
let latestFrameAt = 0;
let lastSeenMs = 0;
let frameWaiters = [];
let pollWaiters = [];
let captureFlag = false;
let superviseStateRef = () => ({ active: false, intervalSecs: 30 });
let statusCallback = () => {};

function isConnected() {
  return Boolean(server && lastSeenMs > 0 && Date.now() - lastSeenMs < 15000);
}

function getStatusSnapshot() {
  const candidates = getCandidateLanIps();
  if (!selectedLanIp || !candidates.some((c) => c.ip === selectedLanIp)) {
    selectedLanIp = candidates[0]?.ip || '';
  }
  const url =
    server && selectedLanIp
      ? `https://${selectedLanIp}:${serverPort}/?k=${encodeURIComponent(currentToken)}`
      : '';
  return {
    running: Boolean(server),
    connected: isConnected(),
    url,
    lanIp: selectedLanIp,
    candidateIps: candidates.map((c) => ({ name: c.name, ip: c.ip })),
    port: serverPort,
    lastSeenMs,
    hasFrame: Boolean(latestFrameDataUrl),
    latestFrameAt,
  };
}

function notifyPollWaiters(captureNow) {
  if (captureNow) captureFlag = true;
  const waiters = pollWaiters.splice(0, pollWaiters.length);
  if (waiters.length === 0) return;
  const { active, intervalSecs } = superviseStateRef();
  const payload = JSON.stringify({
    active,
    intervalSecs,
    captureNow: Boolean(captureFlag),
  });
  captureFlag = false;
  for (const w of waiters) {
    clearTimeout(w.timer);
    try {
      w.res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      w.res.end(payload);
    } catch {}
  }
}

function handleHttpRequest(req, res) {
  const parsedUrl = new URL(req.url || '/', 'https://localhost');
  const k = parsedUrl.searchParams.get('k') || '';
  if (k !== currentToken) {
    res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('链接已过期，请在电脑端重新扫码。');
    return;
  }

  lastSeenMs = Date.now();
  statusCallback(getStatusSnapshot());

  if (req.method === 'GET' && parsedUrl.pathname === '/') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(buildMobileHtml(currentToken));
    return;
  }

  if (req.method === 'GET' && parsedUrl.pathname === '/poll') {
    if (captureFlag) {
      captureFlag = false;
      const { active, intervalSecs } = superviseStateRef();
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ active, intervalSecs, captureNow: true }));
      return;
    }

    // Hold long-poll for up to 6 seconds so PC capture requests wake phone instantly
    const waiter = { res, timer: null };
    waiter.timer = setTimeout(() => {
      const idx = pollWaiters.indexOf(waiter);
      if (idx !== -1) pollWaiters.splice(idx, 1);
      const { active, intervalSecs } = superviseStateRef();
      try {
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ active, intervalSecs, captureNow: false }));
      } catch {}
    }, 6000);

    req.on('close', () => {
      clearTimeout(waiter.timer);
      const idx = pollWaiters.indexOf(waiter);
      if (idx !== -1) pollWaiters.splice(idx, 1);
    });
    pollWaiters.push(waiter);
    return;
  }

  if (req.method === 'POST' && parsedUrl.pathname === '/frame') {
    const chunks = [];
    let totalBytes = 0;
    const MAX_BYTES = 2 * 1024 * 1024;
    let aborted = false;

    req.on('data', (chunk) => {
      if (aborted) return;
      totalBytes += chunk.length;
      if (totalBytes > MAX_BYTES) {
        aborted = true;
        res.writeHead(413);
        res.end('Payload too large');
        return;
      }
      chunks.push(chunk);
    });

    req.on('end', () => {
      if (aborted) return;
      try {
        const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        const dataUrl = String(body?.dataUrl || '');
        if (!dataUrl.startsWith('data:image/jpeg;base64,')) {
          res.writeHead(400);
          res.end('Invalid frame');
          return;
        }
        latestFrameDataUrl = dataUrl;
        latestFrameAt = Date.now();
        lastSeenMs = latestFrameAt;

        const waiting = frameWaiters.splice(0, frameWaiters.length);
        for (const w of waiting) {
          clearTimeout(w.timer);
          w.resolve(dataUrl);
        }
        statusCallback(getStatusSnapshot());
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end('{"ok":true}');
      } catch {
        res.writeHead(400);
        res.end('Bad JSON');
      }
    });
    return;
  }

  res.writeHead(404);
  res.end('Not Found');
}

function listenOnPort(srv, port) {
  return new Promise((resolve, reject) => {
    const onErr = (err) => {
      srv.removeListener('listening', onOk);
      reject(err);
    };
    const onOk = () => {
      srv.removeListener('error', onErr);
      resolve(srv.address().port);
    };
    srv.once('error', onErr);
    srv.once('listening', onOk);
    srv.listen(port, '0.0.0.0');
  });
}

async function startServer({ certCachePath, getSuperviseState, onStatusChange }) {
  if (getSuperviseState) superviseStateRef = getSuperviseState;
  if (onStatusChange) statusCallback = onStatusChange;

  if (server) {
    return getStatusSnapshot();
  }

  const candidates = getCandidateLanIps();
  if (candidates.length === 0) {
    throw new Error('未检测到可用的局域网 Wi-Fi/以太网 IPv4 地址，请先连接路由器');
  }
  if (!selectedLanIp || !candidates.some((c) => c.ip === selectedLanIp)) {
    selectedLanIp = candidates[0].ip;
  }

  currentToken = crypto.randomBytes(6).toString('hex');
  const certPair = loadOrCreateCert(
    certCachePath,
    candidates.map((c) => c.ip)
  );

  const srv = https.createServer({ key: certPair.key, cert: certPair.cert }, handleHttpRequest);
  try {
    serverPort = await listenOnPort(srv, DEFAULT_PORT);
  } catch {
    serverPort = await listenOnPort(srv, 0);
  }
  server = srv;
  return getStatusSnapshot();
}

function setLanIp(ip) {
  selectedLanIp = String(ip || '').trim();
  const snap = getStatusSnapshot();
  statusCallback(snap);
  return snap;
}

function stopServer() {
  captureFlag = false;
  for (const w of pollWaiters.splice(0, pollWaiters.length)) {
    clearTimeout(w.timer);
    try {
      w.res.end();
    } catch {}
  }
  for (const w of frameWaiters.splice(0, frameWaiters.length)) {
    clearTimeout(w.timer);
    w.resolve('');
  }
  if (server) {
    try {
      if (typeof server.closeAllConnections === 'function') {
        server.closeAllConnections();
      }
      server.close();
    } catch {}
    server = null;
  }
  lastSeenMs = 0;
  latestFrameDataUrl = '';
  latestFrameAt = 0;
  statusCallback(getStatusSnapshot());
}

function getLatestFrame() {
  return {
    dataUrl: latestFrameDataUrl,
    at: latestFrameAt,
  };
}

function requestFreshFrame(timeoutMs = 5500) {
  if (!server) return Promise.resolve('');
  return new Promise((resolve) => {
    const startAt = Date.now();
    // If a frame arrived within the last 3 seconds, use it directly
    if (latestFrameDataUrl && startAt - latestFrameAt <= 3000) {
      resolve(latestFrameDataUrl);
      return;
    }

    const waiter = {
      resolve,
      timer: setTimeout(() => {
        const idx = frameWaiters.indexOf(waiter);
        if (idx !== -1) frameWaiters.splice(idx, 1);
        // Fall back to recent frame (< 20s) if upload took slightly longer
        if (latestFrameDataUrl && Date.now() - latestFrameAt <= 20000) {
          resolve(latestFrameDataUrl);
        } else {
          resolve('');
        }
      }, timeoutMs),
    };

    frameWaiters.push(waiter);
    notifyPollWaiters(true);
  });
}

module.exports = {
  startServer,
  stopServer,
  setLanIp,
  getStatusSnapshot,
  getLatestFrame,
  requestFreshFrame,
};
