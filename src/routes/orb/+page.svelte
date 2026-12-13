<script lang="ts">
  // Transparent circular floating orb window powered by native Windows DWM dragging
  // (-webkit-app-region: drag) + OS message hooks for zero-lag movement, hover & edge snap.
  import '../../app.css';
  import { onMount } from 'svelte';
  import { fade, scale } from 'svelte/transition';
  import { cubicOut } from 'svelte/easing';
  import {
    getSettings,
    getThemes,
    getTimerState,
    superviseGetState,
    timerToggle,
    superviseTogglePause,
    superviseConfirmDistraction,
    windowExitOrb,
    onSettingsChanged,
    onThemesChanged,
    onTimerTick,
    onTimerPaused,
    onTimerResumed,
    onRoundChange,
    onTimerReset,
    onAlarmState,
    onSuperviseState,
    onOrbHover,
    onOrbAppear,
    type UnlistenFn,
  } from '$lib/ipc';
  import { settings } from '$lib/stores/settings';
  import { applyTheme } from '$lib/stores/theme';
  import { resolveThemeName } from '$lib/utils/theme';
  import type { TimerState, SuperviseState } from '$lib/types';

  const CIRCUMFERENCE = 314.16; // 2π × 50

  let snap = $state<TimerState>({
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
  });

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

  let hovered = $state(false);
  let appearPop = $state(false);
  let popTimer: ReturnType<typeof setTimeout> | null = null;

  function triggerAppearPop() {
    appearPop = true;
    if (popTimer) clearTimeout(popTimer);
    popTimer = setTimeout(() => {
      appearPop = false;
    }, 240);
  }

  function fmtCountdown(remainingSecs: number): string {
    const s = Math.max(0, Math.floor(remainingSecs));
    const m = Math.floor(s / 60);
    const rem = s % 60;
    return `${String(m).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
  }

  function fmtForward(totalSecs: number): string {
    const s = Math.max(0, Math.floor(totalSecs));
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const sec = s % 60;
    if (h > 0) {
      return `${h}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
    }
    return `${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
  }

  let isSup = $derived(sup.active);
  let isBreak = $derived(!isSup && snap.round_type === 'short-break');
  let isAlert = $derived(isSup ? sup.alarm_active : Boolean(snap.is_ringing));

  let timeText = $derived.by(() => {
    if (isSup) return fmtForward(sup.elapsed_secs);
    const remain = Math.max(0, snap.total_secs - snap.elapsed_secs);
    return fmtCountdown(remain);
  });

  let statusText = $derived.by(() => {
    if (isSup) {
      if (sup.alarm_active) return '分心提醒';
      if (sup.status === 'away') return '暂离暂停';
      if (sup.status === 'paused_manual') return '已暂停';
      return 'AI 监督';
    }
    if (snap.is_ringing) return '时间到';
    if (isBreak) return snap.is_running ? '休息中' : '休息暂停';
    if (snap.is_running) return '专注中';
    if (snap.is_paused) return '已暂停';
    return '就绪';
  });

  let ringMode = $derived.by(() => {
    if (isAlert) return 'alert';
    if (isSup) {
      if (sup.status === 'away') return 'away';
      if (sup.status === 'paused_manual') return 'paused';
      return 'studying';
    }
    if (isBreak) return 'studying';
    if (snap.is_running) return 'focus';
    return 'paused';
  });

  let dashOffset = $derived.by(() => {
    if (isSup) return 0;
    if (snap.total_secs <= 0) return 0;
    const progress = Math.min(1, Math.max(0, snap.elapsed_secs / snap.total_secs));
    return CIRCUMFERENCE * progress;
  });

  let isPaused = $derived(isSup ? sup.status === 'paused_manual' : !snap.is_running);

  async function handlePrimaryAction(e: MouseEvent) {
    e.stopPropagation();
    if (isSup) {
      if (sup.alarm_active) {
        sup = await superviseConfirmDistraction();
      } else {
        sup = await superviseTogglePause();
      }
    } else {
      await timerToggle();
    }
  }

  async function handleRestore(e: MouseEvent) {
    e.stopPropagation();
    await windowExitOrb();
  }

  onMount(() => {
    let disposed = false;
    document.documentElement.style.backgroundColor = 'transparent';
    document.body.style.backgroundColor = 'transparent';

    const cleanups: UnlistenFn[] = [
      onOrbHover(({ hovered: h }) => {
        hovered = Boolean(h);
      }),
      onOrbAppear(() => {
        hovered = false;
        triggerAppearPop();
      }),
      onSettingsChanged(async (updated) => {
        settings.set(updated);
        const allThemes = await getThemes();
        if (disposed) return;
        const dark = window.matchMedia('(prefers-color-scheme: dark)').matches;
        const t = allThemes.find((th) => th.name === resolveThemeName(updated, dark)) ?? allThemes[0];
        if (t) applyTheme(t);
      }),
      onThemesChanged((updated) => {
        const dark = window.matchMedia('(prefers-color-scheme: dark)').matches;
        const t = updated.find((th) => th.name === resolveThemeName($settings, dark)) ?? updated[0];
        if (t) applyTheme(t);
      }),
      onTimerTick(({ elapsed_secs, total_secs }) => {
        snap = { ...snap, elapsed_secs, total_secs, is_running: true, is_paused: false };
      }),
      onTimerPaused(({ elapsed_secs }) => {
        snap = { ...snap, elapsed_secs, is_running: false, is_paused: true };
      }),
      onTimerResumed(({ elapsed_secs }) => {
        snap = { ...snap, elapsed_secs, is_running: true, is_paused: false };
      }),
      onRoundChange((nextSnap) => {
        snap = nextSnap;
      }),
      onTimerReset((nextSnap) => {
        snap = nextSnap;
      }),
      onAlarmState(({ ringing }) => {
        snap = { ...snap, is_ringing: ringing };
      }),
      onSuperviseState((nextSup) => {
        sup = nextSup;
      }),
    ];

    (async () => {
      const [s, themes, initTimer, initSup] = await Promise.all([
        getSettings(),
        getThemes(),
        getTimerState(),
        superviseGetState(),
      ]);
      if (disposed) return;
      settings.set(s);
      snap = initTimer;
      sup = initSup;
      const dark = window.matchMedia('(prefers-color-scheme: dark)').matches;
      const active = themes.find((th) => th.name === resolveThemeName(s, dark)) ?? themes[0];
      if (active) applyTheme(active);
    })().catch(() => {});

    return () => {
      disposed = true;
      if (popTimer) clearTimeout(popTimer);
      for (const fn of cleanups) fn();
    };
  });
</script>

<div class="orb-stage">
  <div
    class="orb {ringMode}"
    class:hovered
    class:pop={appearPop}
    title="按住拖动 · 松手贴边 · 双击还原主窗"
  >
    <svg class="ring-svg" viewBox="0 0 112 112" aria-hidden="true">
      <circle cx="56" cy="56" r="50" fill="none" class="ring-track" stroke-width="5.5" />
      <circle
        cx="56"
        cy="56"
        r="50"
        fill="none"
        class="ring-arc {ringMode}"
        stroke-width="5.5"
        stroke-linecap="round"
        stroke-dasharray={ringMode === 'away' ? '8 7' : CIRCUMFERENCE}
        stroke-dashoffset={ringMode === 'away' ? 0 : dashOffset}
        transform="rotate(-90 56 56)"
      />
    </svg>

    <div class="orb-core">
      <span class="orb-time" class:long={timeText.length > 5}>{timeText}</span>
      <span class="orb-label {ringMode}">{statusText}</span>
    </div>

    {#if hovered || isAlert}
      <div
        class="orb-actions"
        class:always={isAlert}
        in:fade={{ duration: 130 }}
        out:fade={{ duration: 110 }}
      >
        <button
          class="orb-btn primary"
          class:alert={isAlert}
          onclick={handlePrimaryAction}
          in:scale={{ start: 0.84, duration: 150, easing: cubicOut }}
          title={isAlert ? '确认 / 停止铃声' : isPaused ? '开始 / 继续' : '暂停'}
          aria-label={isAlert ? '确认 / 停止铃声' : isPaused ? '开始' : '暂停'}
        >
          {#if isAlert}
            <svg width="13" height="13" viewBox="0 0 16 16" fill="none">
              <polyline
                points="3,8.5 6.5,12 13,4.5"
                stroke="currentColor"
                stroke-width="2"
                stroke-linecap="round"
                stroke-linejoin="round"
              />
            </svg>
          {:else if isPaused}
            <svg width="12" height="12" viewBox="0 0 24 24">
              <polygon points="5,2 22,12 5,22" fill="currentColor" />
            </svg>
          {:else}
            <svg width="12" height="12" viewBox="0 0 24 24">
              <rect x="5" y="3" width="5" height="18" rx="1.5" fill="currentColor" />
              <rect x="14" y="3" width="5" height="18" rx="1.5" fill="currentColor" />
            </svg>
          {/if}
        </button>

        <button
          class="orb-btn"
          onclick={handleRestore}
          in:scale={{ start: 0.84, duration: 150, easing: cubicOut }}
          title="还原主窗口"
          aria-label="还原主窗口"
        >
          <svg width="12" height="12" viewBox="0 0 16 16" fill="none">
            <polyline
              points="10,2.5 13.5,2.5 13.5,6"
              stroke="currentColor"
              stroke-width="1.6"
              stroke-linecap="round"
              stroke-linejoin="round"
            />
            <line x1="9" y1="7" x2="13.5" y2="2.5" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" />
            <polyline
              points="6,13.5 2.5,13.5 2.5,10"
              stroke="currentColor"
              stroke-width="1.6"
              stroke-linecap="round"
              stroke-linejoin="round"
            />
            <line x1="7" y1="9" x2="2.5" y2="13.5" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" />
          </svg>
        </button>
      </div>
    {/if}
  </div>
</div>

<style>
  :global(html:has(.orb-stage)),
  :global(body:has(.orb-stage)) {
    background: transparent !important;
  }

  .orb-stage {
    width: 100%;
    height: 100%;
    display: flex;
    align-items: center;
    justify-content: center;
    background: transparent;
    padding: 2px;
  }

  /* Native OS kernel drag region + 32-bit transparent alpha anti-aliased circle */
  .orb {
    position: relative;
    width: 100%;
    height: 100%;
    border-radius: 50%;
    -webkit-app-region: drag;
    background: var(--color-background);
    border: 1.5px solid color-mix(in oklch, var(--color-foreground) 20%, transparent);
    display: flex;
    align-items: center;
    justify-content: center;
    overflow: hidden;
    transition:
      opacity 0.2s ease,
      transform 0.2s cubic-bezier(0.22, 1, 0.36, 1),
      background-color 0.24s ease;
  }

  .orb.pop {
    animation: orb-pop-in 0.22s cubic-bezier(0.22, 1, 0.36, 1) both;
  }

  @keyframes orb-pop-in {
    from {
      transform: scale(0.84);
      opacity: 0.2;
    }
    to {
      transform: scale(1);
      opacity: 1;
    }
  }

  .orb.hovered {
    border-color: color-mix(in oklch, var(--color-accent) 55%, transparent);
  }

  .orb.alert {
    border-color: var(--color-focus-round);
    animation: orb-pulse 1s ease-in-out infinite;
  }

  @keyframes orb-pulse {
    0%, 100% {
      border-color: var(--color-focus-round);
    }
    50% {
      border-color: color-mix(in oklch, var(--color-focus-round) 35%, transparent);
    }
  }

  .ring-svg {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    pointer-events: none;
  }

  .ring-track {
    stroke: color-mix(in oklch, var(--color-foreground) 6%, transparent);
  }

  .ring-arc {
    transition: stroke-dashoffset 0.4s ease, stroke 0.25s ease;
  }

  .ring-arc.focus {
    stroke: var(--color-focus-round);
  }

  .ring-arc.studying {
    stroke: var(--color-short-round, #4ec98b);
    animation: ring-breathe 2.6s ease-in-out infinite;
  }

  .ring-arc.away {
    stroke: #e5b567;
    opacity: 0.85;
  }

  .ring-arc.paused {
    stroke: var(--color-foreground-darker);
    opacity: 0.45;
  }

  .ring-arc.alert {
    stroke: var(--color-focus-round);
  }

  @keyframes ring-breathe {
    0%, 100% { opacity: 0.72; }
    50% { opacity: 1; }
  }

  .orb-core {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 2px;
    pointer-events: none;
    z-index: 1;
  }

  .orb-time {
    font-family: 'Mona Sans Mono', monospace;
    font-size: 1.38rem;
    font-weight: 500;
    font-variant-numeric: tabular-nums;
    letter-spacing: -0.02em;
    color: var(--color-foreground);
    line-height: 1.05;
  }

  .orb-time.long {
    font-size: 1.06rem;
  }

  .orb-label {
    font-size: 0.62rem;
    font-weight: 600;
    letter-spacing: 0.04em;
    color: var(--color-foreground-darker);
  }

  .orb-label.studying {
    color: var(--color-short-round, #4ec98b);
  }

  .orb-label.away {
    color: #e5b567;
  }

  .orb-label.alert,
  .orb-label.focus {
    color: var(--color-focus-round);
  }

  /* Solid opaque hover layer so underlying timer text never ghosts behind buttons */
  .orb-actions {
    position: absolute;
    inset: 0;
    border-radius: 50%;
    -webkit-app-region: drag;
    background: var(--color-background);
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 10px;
    z-index: 3;
  }

  .orb-actions.always {
    inset: auto 0 11px 0;
    height: auto;
    border-radius: 0;
    background: transparent;
    backdrop-filter: none;
    gap: 8px;
  }

  /* Only the two circular micro-buttons opt out of drag so they remain 100% clickable */
  .orb-btn {
    -webkit-app-region: no-drag;
    width: 30px;
    height: 30px;
    border-radius: 50%;
    border: 1px solid color-mix(in oklch, var(--color-foreground) 24%, transparent);
    background: color-mix(in oklch, var(--color-background-light) 92%, transparent);
    color: var(--color-foreground);
    display: flex;
    align-items: center;
    justify-content: center;
    cursor: pointer;
    transition: all 0.15s ease;
  }

  .orb-btn:hover {
    border-color: var(--color-accent);
    color: var(--color-accent);
    transform: scale(1.08);
  }

  .orb-btn.primary.alert {
    background: var(--color-focus-round);
    border-color: var(--color-focus-round);
    color: var(--color-background);
  }
</style>
