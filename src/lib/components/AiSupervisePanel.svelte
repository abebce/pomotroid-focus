<script lang="ts">
  // AI Supervision back-face panel: supports both PC webcam (with multi-camera switch)
  // and phone browser QR wireless camera, capturing crisp 960px frames in memory.
  import { onMount, onDestroy, untrack } from 'svelte';
  import QRCode from 'qrcode';
  import type { SuperviseState, PhoneCamStatus } from '$lib/types';
  import { settings } from '$lib/stores/settings';
  import {
    superviseGetState,
    superviseStart,
    superviseTogglePause,
    superviseConfirmDistraction,
    superviseStop,
    superviseAnalyzeFrame,
    onSuperviseState,
    phoneCamStart,
    phoneCamStop,
    phoneCamSetIp,
    phoneCamGetFrame,
    onPhoneCamStatus,
    setSetting,
    type UnlistenFn,
  } from '$lib/ipc';
  import { openLeftPanel } from '$lib/stores/ui';

  interface Props {
    visible: boolean;
    todayFocusText: string;
  }

  let { visible, todayFocusText }: Props = $props();

  let sup = $state<SuperviseState>({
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
  });

  let phoneStatus = $state<PhoneCamStatus>({
    running: false,
    connected: false,
    url: '',
    lanIp: '',
    candidateIps: [],
    port: 18443,
    lastSeenMs: 0,
    hasFrame: false,
    latestFrameAt: 0,
  });

  let qrSvg = $state('');
  let showQrModal = $state(false);
  let phonePreviewUrl = $state('');
  let phonePreviewTimer: ReturnType<typeof setInterval> | null = null;

  let localDevices = $state<MediaDeviceInfo[]>([]);
  let localDeviceIdx = $state(0);
  let cameraReady = $state(false);
  let cameraError = $state('');
  let showPreview = $state(false);
  let analyzing = $state(false);

  let videoEl = $state<HTMLVideoElement | undefined>(undefined);
  let mediaStream: MediaStream | null = null;
  let pollTimer: ReturnType<typeof setInterval> | null = null;
  let initialCheckTimer: ReturnType<typeof setTimeout> | null = null;
  let starting = false;
  let destroyed = false;

  let hasApiKey = $derived(Boolean($settings.ai_api_key && $settings.ai_api_key.trim().length > 0));
  let intervalSecs = $derived(Math.max(15, Math.min(120, Number($settings.ai_interval_secs) || 30)));
  let sourceMode = $derived<'local' | 'phone'>(
    $settings.ai_camera_source === 'phone' ? 'phone' : 'local'
  );

  function fmtForward(totalSecs: number): string {
    const s = Math.max(0, Math.floor(totalSecs));
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const sec = s % 60;
    if (h > 0) {
      return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
    }
    return `${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
  }

  function stopStreamTracks(stream: MediaStream | null) {
    if (!stream) return;
    for (const track of stream.getTracks()) {
      try {
        track.stop();
      } catch {}
    }
  }

  async function refreshLocalDevices() {
    try {
      const all = await navigator.mediaDevices.enumerateDevices();
      localDevices = all.filter((d) => d.kind === 'videoinput');
      const savedId = String($settings.ai_camera_device_id || '').trim();
      const savedLabel = String($settings.ai_camera_label || '').trim();
      let idx = -1;
      if (savedId) {
        idx = localDevices.findIndex((d) => d.deviceId === savedId);
      }
      if (idx < 0 && savedLabel) {
        idx = localDevices.findIndex((d) => d.label && d.label === savedLabel);
      }
      if (idx >= 0) {
        localDeviceIdx = idx;
      } else if (localDeviceIdx >= localDevices.length) {
        localDeviceIdx = 0;
      }
    } catch {}
  }

  let activeCameraLabel = $derived.by(() => {
    const dev = localDevices[localDeviceIdx];
    const raw = (dev?.label || $settings.ai_camera_label || '').trim();
    if (!raw) return '';
    // Strip trailing USB hardware VID:PID tags like "(046d:0825)" for readability
    const clean = raw.replace(/\s*\([0-9a-f]{4}:[0-9a-f]{4}\)\s*$/i, '').trim();
    return clean.length > 16 ? clean.slice(0, 15) + '…' : clean;
  });

  async function persistSelectedCamera(dev: MediaDeviceInfo | undefined) {
    if (!dev) return;
    if (dev.deviceId && dev.deviceId !== $settings.ai_camera_device_id) {
      await setSetting('ai_camera_device_id', dev.deviceId).catch(() => {});
    }
    if (dev.label && dev.label !== $settings.ai_camera_label) {
      await setSetting('ai_camera_label', dev.label).catch(() => {});
    }
  }

  async function ensureLocalCamera(specificDeviceId?: string): Promise<boolean> {
    if (!visible || destroyed || sourceMode !== 'local') return false;
    if (!specificDeviceId && mediaStream && cameraReady) return true;
    stopStreamTracks(mediaStream);
    mediaStream = null;
    cameraError = '';
    try {
      await refreshLocalDevices();
      const savedId = String($settings.ai_camera_device_id || '').trim();
      const chosenId =
        specificDeviceId ||
        localDevices[localDeviceIdx]?.deviceId ||
        (savedId && localDevices.some((d) => d.deviceId === savedId) ? savedId : '');
      const constraints: MediaStreamConstraints = chosenId
        ? { video: { deviceId: { exact: chosenId }, width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false }
        : { video: { width: { ideal: 1280 }, height: { ideal: 720 }, facingMode: 'user' }, audio: false };
      let stream: MediaStream;
      try {
        stream = await navigator.mediaDevices.getUserMedia(constraints);
      } catch {
        // Fallback if previously saved USB camera was unplugged
        stream = await navigator.mediaDevices.getUserMedia({
          video: { width: { ideal: 1280 }, height: { ideal: 720 }, facingMode: 'user' },
          audio: false,
        });
      }
      if (!visible || destroyed || sourceMode !== 'local') {
        stopStreamTracks(stream);
        return false;
      }
      mediaStream = stream;
      if (videoEl) {
        videoEl.srcObject = mediaStream;
        await videoEl.play().catch(() => {});
      }
      const activeTrackId = stream.getVideoTracks()[0]?.getSettings?.().deviceId || '';
      await refreshLocalDevices();
      if (activeTrackId) {
        const matchedIdx = localDevices.findIndex((d) => d.deviceId === activeTrackId);
        if (matchedIdx >= 0) {
          localDeviceIdx = matchedIdx;
          await persistSelectedCamera(localDevices[matchedIdx]);
        }
      }
      if (!visible || destroyed || sourceMode !== 'local') {
        releaseLocalCamera();
        return false;
      }
      cameraReady = true;
      return true;
    } catch {
      if (!destroyed) {
        cameraError = '无法打开电脑摄像头，可切换为「手机扫码」使用';
        cameraReady = false;
      }
      return false;
    }
  }

  function releaseLocalCamera() {
    stopStreamTracks(mediaStream);
    mediaStream = null;
    if (videoEl) {
      videoEl.srcObject = null;
    }
    cameraReady = false;
  }

  function clearPollingTimers() {
    if (pollTimer) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
    if (initialCheckTimer) {
      clearTimeout(initialCheckTimer);
      initialCheckTimer = null;
    }
    if (phonePreviewTimer) {
      clearInterval(phonePreviewTimer);
      phonePreviewTimer = null;
    }
  }

  function releaseAllResources() {
    clearPollingTimers();
    releaseLocalCamera();
    showPreview = false;
    showQrModal = false;
    phonePreviewUrl = '';
  }

  function grabLocalCameraDataUrl(): string {
    if (!videoEl || !cameraReady || videoEl.videoWidth === 0) return '';
    // Upgrade capture width to 960px so desk books, pens, and hands are crystal clear
    const w = Math.min(960, videoEl.videoWidth);
    const h = Math.max(240, Math.round((videoEl.videoHeight / videoEl.videoWidth) * w));
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) return '';
    ctx.drawImage(videoEl, 0, 0, w, h);
    return canvas.toDataURL('image/jpeg', 0.78);
  }

  async function updateQrSvg(url: string) {
    if (!url) {
      qrSvg = '';
      return;
    }
    try {
      qrSvg = await QRCode.toString(url, {
        type: 'svg',
        margin: 1,
        width: 146,
        color: { dark: '#111827', light: '#ffffff' },
      });
    } catch {
      qrSvg = '';
    }
  }

  async function ensurePhoneBridge(): Promise<boolean> {
    if (!visible || destroyed || sourceMode !== 'phone') return false;
    cameraError = '';
    try {
      const st = await phoneCamStart();
      if (!visible || destroyed || sourceMode !== 'phone') {
        await phoneCamStop().catch(() => {});
        return false;
      }
      phoneStatus = st;
      await updateQrSvg(st.url);
      if (!st.connected) {
        showQrModal = true;
      }
      return true;
    } catch (e) {
      cameraError = e instanceof Error ? e.message : String(e);
      return false;
    }
  }

  async function runOneCheck() {
    if (!visible || destroyed || !sup.active || sup.status === 'paused_manual' || sup.alarm_active || analyzing) {
      return;
    }
    if (!hasApiKey) return;

    analyzing = true;
    try {
      if (sourceMode === 'phone') {
        if (!phoneStatus.connected) return;
        sup = await superviseAnalyzeFrame('', true);
      } else {
        if (!cameraReady) {
          const ok = await ensureLocalCamera();
          if (!ok) return;
        }
        const frame = grabLocalCameraDataUrl();
        if (frame && visible && !destroyed) {
          sup = await superviseAnalyzeFrame(frame, false);
        }
      }
    } finally {
      analyzing = false;
    }
  }

  function startPolling(runInitial = true) {
    if (pollTimer) clearInterval(pollTimer);
    if (initialCheckTimer) clearTimeout(initialCheckTimer);
    if (runInitial) {
      initialCheckTimer = setTimeout(() => {
        runOneCheck();
      }, 2500);
    }
    pollTimer = setInterval(() => {
      runOneCheck();
    }, intervalSecs * 1000);
  }

  async function autoStartSupervision() {
    if (starting || !visible || destroyed) return;
    if (!hasApiKey) return;
    starting = true;
    try {
      if (sourceMode === 'phone') {
        releaseLocalCamera();
        const ok = await ensurePhoneBridge();
        if (!ok || !visible || destroyed) return;
        // Start forward supervision automatically once phone connects
        if (phoneStatus.connected) {
          showQrModal = false;
          sup = await superviseStart();
          startPolling(true);
        }
      } else {
        await phoneCamStop().catch(() => {});
        const ok = await ensureLocalCamera();
        if (!ok || !visible || destroyed) {
          releaseLocalCamera();
          return;
        }
        sup = await superviseStart();
        if (!visible || destroyed) {
          releaseAllResources();
          await superviseStop().catch(() => {});
          return;
        }
        startPolling(true);
      }
    } finally {
      starting = false;
    }
  }

  async function switchSource(nextSource: 'local' | 'phone') {
    if (nextSource === sourceMode) return;
    clearPollingTimers();
    showPreview = false;
    cameraError = '';
    if (sup.active) {
      sup = await superviseStop().catch(() => sup);
    }
    if (nextSource === 'phone') {
      releaseLocalCamera();
    } else {
      await phoneCamStop().catch(() => {});
      showQrModal = false;
    }
    await setSetting('ai_camera_source', nextSource);
    if (visible && hasApiKey) {
      await autoStartSupervision();
    } else if (visible && nextSource === 'phone') {
      await ensurePhoneBridge();
    }
  }

  async function cycleLocalCamera() {
    await refreshLocalDevices();
    if (localDevices.length <= 1) return;
    localDeviceIdx = (localDeviceIdx + 1) % localDevices.length;
    const nextDev = localDevices[localDeviceIdx];
    await persistSelectedCamera(nextDev);
    await ensureLocalCamera(nextDev.deviceId);
  }

  async function selectLanIp(ip: string) {
    const st = await phoneCamSetIp(ip);
    phoneStatus = st;
    await updateQrSvg(st.url);
  }

  function togglePreview() {
    showPreview = !showPreview;
    if (phonePreviewTimer) {
      clearInterval(phonePreviewTimer);
      phonePreviewTimer = null;
    }
    if (showPreview && sourceMode === 'phone') {
      const pull = async () => {
        const res = await phoneCamGetFrame().catch(() => ({ dataUrl: '', at: 0 }));
        if (res.dataUrl) phonePreviewUrl = res.dataUrl;
      };
      pull();
      phonePreviewTimer = setInterval(pull, 2000);
    }
  }

  // Only track `visible` so editing API Key in Settings never prematurely starts the camera
  $effect(() => {
    const isNowVisible = visible;
    untrack(() => {
      if (isNowVisible) {
        if (hasApiKey && !sup.active) {
          autoStartSupervision();
        } else if (!hasApiKey && sourceMode === 'phone') {
          ensurePhoneBridge();
        }
      } else {
        releaseAllResources();
        if (sourceMode === 'phone' || phoneStatus.running) {
          phoneCamStop().catch(() => {});
        }
        if (sup.active) {
          superviseStop()
            .then((next) => {
              sup = next;
            })
            .catch(() => {});
        }
      }
    });
  });

  // Live-update polling timer if user changes intervalSecs (30s <-> 60s) while running
  $effect(() => {
    const secs = intervalSecs;
    untrack(() => {
      if (visible && sup.active && pollTimer && secs > 0) {
        startPolling(false);
      }
    });
  });

  async function handleConfirmDistraction() {
    sup = await superviseConfirmDistraction();
  }

  async function handlePlayPause() {
    if (!hasApiKey) {
      await openLeftPanel('settings');
      return;
    }
    if (!sup.active) {
      await autoStartSupervision();
      return;
    }
    sup = await superviseTogglePause();
  }

  onMount(() => {
    const cleanups: UnlistenFn[] = [
      onSuperviseState((next) => {
        sup = next;
      }),
      onPhoneCamStatus((st) => {
        const wasConnected = phoneStatus.connected;
        phoneStatus = st;
        if (st.url && !qrSvg) {
          updateQrSvg(st.url);
        }
        // Once phone finishes scanning and connects, hide QR card and auto-start supervision!
        if (visible && sourceMode === 'phone' && st.connected && !wasConnected) {
          showQrModal = false;
          if (hasApiKey && !sup.active && !starting) {
            autoStartSupervision();
          }
        }
      }),
    ];
    superviseGetState()
      .then((initial) => {
        if (!destroyed) sup = initial;
      })
      .catch(() => {});

    return () => {
      for (const fn of cleanups) fn();
    };
  });

  onDestroy(() => {
    destroyed = true;
    releaseAllResources();
    if (phoneStatus.running) {
      phoneCamStop().catch(() => {});
    }
  });

  let statusLabel = $derived.by(() => {
    if (!hasApiKey) return '请先配置视觉模型 API Key';
    if (sourceMode === 'phone' && !phoneStatus.connected) return '等待手机扫码连接...';
    if (!sup.active) return '正在启动摄像头与 AI 监督...';
    if (sup.alarm_active) return '检测到分心 · 请确认回到学习';
    if (sup.status === 'away') return '未检测到人 · 已静默暂停';
    if (sup.status === 'paused_manual') return '已暂停';
    if (analyzing) return 'AI 正在分析状态...';
    return sup.last_reason || '正在学习（自动正向计时）';
  });

  let ringClass = $derived.by(() => {
    if (sup.alarm_active) return 'distracted';
    if (!sup.active || sup.status === 'paused_manual') return 'idle';
    if (sup.status === 'away') return 'away';
    return 'studying';
  });

  let isPaused = $derived(!sup.active || sup.status === 'paused_manual');
</script>

<div class="sup-panel" class:shake={sup.alarm_active}>
  <!-- Hidden video element for PC camera grabbing -->
  <video
    bind:this={videoEl}
    class="cam-video"
    class:visible={sourceMode === 'local' && showPreview && cameraReady && !showQrModal}
    muted
    playsinline
  ></video>

  <!-- Phone camera snapshot preview -->
  {#if sourceMode === 'phone' && showPreview && phonePreviewUrl && !showQrModal}
    <img class="cam-video visible" src={phonePreviewUrl} alt="手机镜头预览" />
  {/if}

  <div class="today-top">
    <span class="today-label">今日专注</span>
    <span class="today-val">{todayFocusText}</span>
  </div>

  <!-- Camera source selector pill -->
  <div class="source-switch" role="group" aria-label="镜头来源">
    <button
      class="src-btn"
      class:active={sourceMode === 'local'}
      onclick={() => switchSource('local')}
    >
      电脑镜头
    </button>
    <button
      class="src-btn"
      class:active={sourceMode === 'phone'}
      onclick={() => switchSource('phone')}
    >
      手机扫码{sourceMode === 'phone' && phoneStatus.connected ? ' · 已连' : ''}
    </button>
  </div>

  <!-- Either QR Scan Overlay Card or Forward-Counting Dial -->
  {#if sourceMode === 'phone' && showQrModal && qrSvg}
    <div class="qr-card">
      <div class="qr-box">
        {@html qrSvg}
      </div>
      <div class="qr-tips">
        <div class="qr-title">手机浏览器扫码连接</div>
        <div class="qr-step">1. 确认手机与电脑在同一 Wi-Fi</div>
        <div class="qr-step">2. 若提示风险，点「继续访问」并允许摄像头</div>
        <div class="qr-step">3. 不存相册，可一键开纯黑防烧屏</div>
      </div>
      {#if phoneStatus.candidateIps.length > 1}
        <div class="ip-pills">
          {#each phoneStatus.candidateIps as item}
            <button
              class="ip-pill"
              class:active={phoneStatus.lanIp === item.ip}
              onclick={() => selectLanIp(item.ip)}
            >
              {item.ip}
            </button>
          {/each}
        </div>
      {/if}
      {#if phoneStatus.connected}
        <button class="qr-close-btn" onclick={() => (showQrModal = false)}>
          手机已连接 · 进入计时界面
        </button>
      {/if}
    </div>
  {:else}
    <div class="sup-dial {ringClass}">
      <svg class="dial-svg" viewBox="0 0 230 230">
        <circle
          cx="115"
          cy="115"
          r="110"
          fill="none"
          stroke="var(--color-background-light)"
          stroke-width="2"
        />
        <circle
          cx="115"
          cy="115"
          r="110"
          fill="none"
          class="sup-ring"
          stroke-width="10"
          stroke-linecap="round"
        />
      </svg>
      <div class="dial-center">
        <span class="sup-badge {ringClass}">
          {#if sup.alarm_active}
            分心提醒
          {:else if sup.status === 'away'}
            暂离暂停
          {:else if sup.active && sup.status === 'studying'}
            {sourceMode === 'phone' ? '手机监督中' : 'AI 监督中'}
          {:else if sup.status === 'paused_manual'}
            已暂停
          {:else}
            正向计时
          {/if}
        </span>
        <span class="sup-time">{fmtForward(sup.elapsed_secs)}</span>
        <span class="sup-reason" title={statusLabel}>{statusLabel}</span>
      </div>
    </div>
  {/if}

  <!-- Compact status / quick preview strip -->
  {#if !hasApiKey}
    <button class="setup-pill" onclick={() => openLeftPanel('settings')}>
      尚未配置 API Key · 点击去设置
    </button>
  {:else if cameraError || sup.last_error}
    <div class="err-hint">{cameraError || sup.last_error}</div>
  {:else}
    <div class="meta-row">
      <span>每 {intervalSecs} 秒检测</span>
      {#if sourceMode === 'local' && cameraReady}
        <button class="link-btn" onclick={togglePreview}>
          {showPreview ? '隐藏镜头' : '预览镜头'}
        </button>
        {#if localDevices.length > 1}
          <button
            class="link-btn"
            onclick={cycleLocalCamera}
            title={localDevices[localDeviceIdx]?.label || '切换电脑摄像头'}
          >
            {activeCameraLabel ? `镜头：${activeCameraLabel}` : '切换镜头'}
          </button>
        {:else if activeCameraLabel}
          <span class="cam-name-tag" title={localDevices[localDeviceIdx]?.label || activeCameraLabel}>
            {activeCameraLabel}
          </span>
        {/if}
      {:else if sourceMode === 'phone'}
        <button class="link-btn" onclick={() => (showQrModal = !showQrModal)}>
          {showQrModal ? '收起二维码' : '查看二维码'}
        </button>
        {#if phoneStatus.connected}
          <button class="link-btn" onclick={togglePreview}>
            {showPreview ? '隐藏画面' : '预览画面'}
          </button>
        {/if}
      {/if}
      {#if sup.active && !sup.alarm_active && sup.status !== 'paused_manual'}
        <button class="link-btn" onclick={runOneCheck} disabled={analyzing}>
          {analyzing ? '检测中...' : '立即检测'}
        </button>
      {/if}
    </div>
  {/if}

  <!-- Minimal single primary control: Pause / Resume (or Confirm when distracted alarm rings) -->
  <div class="controls-row">
    {#if sup.alarm_active}
      <button class="confirm-btn" onclick={handleConfirmDistraction}>
        我知道了，回到学习（停止提示音）
      </button>
    {:else}
      <button
        class="play-pause"
        onclick={handlePlayPause}
        title={isPaused ? '继续监督计时' : '暂停监督计时'}
        aria-label={isPaused ? '继续监督计时' : '暂停监督计时'}
      >
        {#if isPaused}
          <svg width="18" height="18" viewBox="0 0 24 24" style="overflow: visible;">
            <polygon points="4,0 28,12 4,24" fill="currentColor" />
          </svg>
        {:else}
          <svg width="24" height="24" viewBox="0 0 24 24">
            <rect x="5" y="3" width="5" height="18" rx="1.5" fill="currentColor" />
            <rect x="14" y="3" width="5" height="18" rx="1.5" fill="currentColor" />
          </svg>
        {/if}
      </button>
    {/if}
  </div>
</div>

<style>
  .sup-panel {
    position: relative;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 10px;
    width: 100%;
  }

  .sup-panel.shake {
    animation: alert-shake 0.45s ease-in-out 2;
  }

  @keyframes alert-shake {
    0%, 100% { transform: translateX(0); }
    20% { transform: translateX(-5px); }
    40% { transform: translateX(5px); }
    60% { transform: translateX(-4px); }
    80% { transform: translateX(4px); }
  }

  .cam-video {
    position: absolute;
    width: 1px;
    height: 1px;
    opacity: 0;
    pointer-events: none;
  }

  .cam-video.visible {
    position: absolute;
    top: 26px;
    right: 0;
    width: 124px;
    height: 92px;
    opacity: 1;
    border-radius: 8px;
    object-fit: contain;
    background: #000;
    border: 1px solid var(--color-separator);
    z-index: 12;
    box-shadow: 0 4px 14px rgba(0, 0, 0, 0.35);
    pointer-events: auto;
  }

  .today-top {
    display: flex;
    align-items: baseline;
    gap: 8px;
    font-size: 0.78rem;
    letter-spacing: 0.04em;
    color: var(--color-foreground-darker, var(--color-foreground));
  }

  .today-val {
    color: var(--color-foreground);
    font-weight: 600;
    font-variant-numeric: tabular-nums;
  }

  .source-switch {
    display: inline-flex;
    padding: 2px;
    border-radius: 999px;
    background: color-mix(in oklch, var(--color-foreground) 6%, transparent);
    border: 1px solid var(--color-separator);
    gap: 2px;
  }

  .src-btn {
    border: none;
    background: transparent;
    color: var(--color-foreground-darker);
    font-size: 0.71rem;
    padding: 3px 10px;
    border-radius: 999px;
    cursor: pointer;
    font-family: inherit;
    transition: all var(--transition-default);
  }

  .src-btn.active {
    background: color-mix(in oklch, var(--color-short-round, #4ec98b) 20%, transparent);
    color: var(--color-short-round, #4ec98b);
    font-weight: 600;
  }

  .qr-card {
    width: 246px;
    min-height: 220px;
    padding: 12px;
    border-radius: 14px;
    border: 1px solid var(--color-separator);
    background: color-mix(in oklch, var(--color-foreground) 4%, transparent);
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 8px;
    text-align: center;
  }

  .qr-box {
    width: 134px;
    height: 134px;
    padding: 5px;
    border-radius: 10px;
    background: #ffffff;
    display: flex;
    align-items: center;
    justify-content: center;
  }

  .qr-box :global(svg) {
    width: 100%;
    height: 100%;
    display: block;
  }

  .qr-tips {
    display: flex;
    flex-direction: column;
    gap: 2px;
  }

  .qr-title {
    font-size: 0.76rem;
    font-weight: 600;
    color: var(--color-foreground);
  }

  .qr-step {
    font-size: 0.67rem;
    color: var(--color-foreground-darker);
    line-height: 1.35;
  }

  .ip-pills {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
    justify-content: center;
  }

  .ip-pill {
    border: 1px solid var(--color-separator);
    background: transparent;
    color: var(--color-foreground-darker);
    font-size: 0.66rem;
    padding: 2px 6px;
    border-radius: 4px;
    cursor: pointer;
    font-family: 'Mona Sans Mono', monospace;
  }

  .ip-pill.active {
    border-color: var(--color-short-round, #4ec98b);
    color: var(--color-short-round, #4ec98b);
  }

  .qr-close-btn {
    border: none;
    border-radius: 999px;
    padding: 4px 12px;
    font-size: 0.71rem;
    font-weight: 600;
    cursor: pointer;
    font-family: inherit;
    background: var(--color-short-round, #4ec98b);
    color: var(--color-background);
  }

  .sup-dial {
    position: relative;
    width: 214px;
    height: 214px;
    display: flex;
    align-items: center;
    justify-content: center;
  }

  .dial-svg {
    width: 214px;
    height: 214px;
    display: block;
    overflow: visible;
  }

  .sup-ring {
    stroke: var(--color-foreground-darker);
    opacity: 0.35;
    transition: stroke 0.3s ease, opacity 0.3s ease;
  }

  .sup-dial.studying .sup-ring {
    stroke: var(--color-short-round, #4ec98b);
    opacity: 0.92;
    animation: breathe-ring 2.4s ease-in-out infinite;
  }

  .sup-dial.away .sup-ring {
    stroke: #e5b567;
    opacity: 0.8;
    stroke-dasharray: 12 10;
  }

  .sup-dial.distracted .sup-ring {
    stroke: var(--color-focus-round);
    opacity: 1;
    animation: alarm-ring 0.9s ease-in-out infinite;
  }

  @keyframes breathe-ring {
    0%, 100% { opacity: 0.75; }
    50% { opacity: 1; }
  }

  @keyframes alarm-ring {
    0%, 100% { opacity: 1; stroke-width: 10; }
    50% { opacity: 0.45; stroke-width: 12; }
  }

  .dial-center {
    position: absolute;
    inset: 22px;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 4px;
    text-align: center;
  }

  .sup-badge {
    font-size: 0.68rem;
    font-weight: 600;
    letter-spacing: 0.06em;
    padding: 2px 8px;
    border-radius: 999px;
    background: color-mix(in oklch, var(--color-foreground) 8%, transparent);
    color: var(--color-foreground-darker);
  }

  .sup-badge.studying {
    color: var(--color-short-round, #4ec98b);
    background: color-mix(in oklch, var(--color-short-round, #4ec98b) 14%, transparent);
  }

  .sup-badge.away {
    color: #e5b567;
    background: color-mix(in oklch, #e5b567 15%, transparent);
  }

  .sup-badge.distracted {
    color: var(--color-focus-round);
    background: color-mix(in oklch, var(--color-focus-round) 16%, transparent);
  }

  .sup-time {
    font-family: 'Mona Sans Mono', monospace;
    font-size: 2.3rem;
    font-weight: 300;
    letter-spacing: -0.02em;
    color: var(--color-foreground);
    font-variant-numeric: tabular-nums;
  }

  .sup-reason {
    font-size: 0.72rem;
    color: var(--color-foreground-darker);
    max-width: 164px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .meta-row {
    display: flex;
    align-items: center;
    gap: 8px;
    font-size: 0.71rem;
    color: var(--color-foreground-darker);
    min-height: 22px;
    flex-wrap: wrap;
    justify-content: center;
  }

  .link-btn {
    background: none;
    border: none;
    padding: 2px 5px;
    border-radius: 4px;
    font-size: 0.71rem;
    color: var(--color-accent);
    cursor: pointer;
    font-family: inherit;
  }

  .link-btn:hover:not(:disabled) {
    background: var(--color-hover);
  }

  .link-btn:disabled {
    opacity: 0.5;
    cursor: default;
  }

  .cam-name-tag {
    font-size: 0.69rem;
    color: var(--color-foreground-darker);
    max-width: 118px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .setup-pill {
    background: color-mix(in oklch, var(--color-focus-round) 12%, transparent);
    border: 1px solid color-mix(in oklch, var(--color-focus-round) 45%, transparent);
    color: var(--color-focus-round);
    border-radius: 999px;
    padding: 4px 12px;
    font-size: 0.72rem;
    cursor: pointer;
    font-family: inherit;
  }

  .err-hint {
    font-size: 0.71rem;
    color: var(--color-focus-round);
    max-width: 260px;
    text-align: center;
    line-height: 1.35;
  }

  .controls-row {
    display: flex;
    flex-direction: column;
    align-items: center;
    margin-top: 2px;
    min-height: 50px;
    justify-content: center;
  }

  .play-pause {
    background: none;
    cursor: pointer;
    color: var(--color-foreground);
    display: flex;
    align-items: center;
    justify-content: center;
    width: 48px;
    height: 48px;
    border-radius: 50%;
    border: 2px solid var(--color-foreground-darker, var(--color-foreground));
    transition:
      color var(--transition-default),
      border-color var(--transition-default);
  }

  .play-pause:hover {
    border-color: var(--color-accent);
    color: var(--color-accent);
  }

  .confirm-btn {
    background: var(--color-focus-round);
    color: var(--color-background);
    border: none;
    border-radius: 999px;
    padding: 10px 18px;
    font-size: 0.8rem;
    font-weight: 600;
    cursor: pointer;
    font-family: inherit;
    animation: confirm-pulse 1.1s ease-in-out infinite;
  }

  @keyframes confirm-pulse {
    0%, 100% { box-shadow: 0 0 0 0 color-mix(in oklch, var(--color-focus-round) 50%, transparent); }
    50% { box-shadow: 0 0 0 8px color-mix(in oklch, var(--color-focus-round) 0%, transparent); }
  }
</style>
