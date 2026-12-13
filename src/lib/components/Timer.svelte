<script lang="ts">
  // Original Pomotroid Timer orchestrator — clean self-controlled focus timer.
  import { onMount } from 'svelte';
  import {
    timerToggle,
    timerStartBreak,
    timerReset,
    timerSetMinutes,
    getTimerState,
    statsGetDetailed,
    onTimerTick,
    onTimerPaused,
    onTimerResumed,
    onRoundChange,
    onTimerReset,
    onStatsUpdated,
    onAlarmState,
    notificationShow,
    type UnlistenFn,
  } from '$lib/ipc';
  import { timerState } from '$lib/stores/timer';
  import { fade } from 'svelte/transition';
  import TimerDial from './TimerDial.svelte';
  import TimerDisplay from './TimerDisplay.svelte';
  import AiSupervisePanel from './AiSupervisePanel.svelte';
  import * as m from '$paraglide/messages.js';

  interface Props {
    isCompact?: boolean;
    uiScale?: number;
  }

  let { isCompact = false, uiScale = 1 }: Props = $props();

  const PRESETS = [15, 20, 25, 45, 60];

  let snap = $derived($timerState);
  let activeMins = $derived(Math.round(snap.total_secs / 60));
  let isBreak = $derived(snap.round_type === 'short-break');
  let isRinging = $derived(Boolean(snap.is_ringing));
  let canEditTime = $derived(!snap.is_running && !snap.is_paused && !isBreak);
  let previewMins = $state<number | null>(null);
  let todayFocusMins = $state(0);
  let superviseMode = $state(false);

  function fmtTodayFocus(mins: number): string {
    if (mins < 60) return `${mins} 分钟`;
    const h = Math.floor(mins / 60);
    const rem = mins % 60;
    return rem > 0 ? `${h} 小时 ${rem} 分钟` : `${h} 小时`;
  }

  async function refreshTodayFocus() {
    try {
      const d = await statsGetDetailed();
      todayFocusMins = d.today.focus_mins;
    } catch {
      // ignore
    }
  }

  async function applyMinutes(mins: number) {
    previewMins = null;
    const updated = await timerSetMinutes(mins);
    timerState.set(updated);
  }

  async function startBreak() {
    previewMins = null;
    const updated = await timerStartBreak();
    timerState.set(updated);
  }

  onMount(() => {
    let disposed = false;
    const cleanups: UnlistenFn[] = [
      onTimerTick(({ elapsed_secs, total_secs }) => {
        timerState.update((s) => ({
          ...s,
          elapsed_secs,
          total_secs,
          is_running: true,
          is_paused: false,
        }));
      }),
      onTimerPaused(({ elapsed_secs }) => {
        timerState.update((s) => ({
          ...s,
          elapsed_secs,
          is_running: false,
          is_paused: true,
        }));
      }),
      onTimerResumed(({ elapsed_secs }) => {
        timerState.update((s) => ({
          ...s,
          elapsed_secs,
          is_running: true,
          is_paused: false,
        }));
      }),
      onRoundChange((nextSnap) => {
        timerState.set(nextSnap);
        refreshTodayFocus();
        if (nextSnap.previous_round_type === 'short-break') {
          notificationShow('休息结束', '15 分钟休息已结束，准备开始下一轮专注吧。').catch(() => {});
        } else {
          notificationShow('专注时间到', '已完成本轮专注，点绿色休息键休息一下吧。').catch(() => {});
        }
      }),
      onTimerReset((nextSnap) => {
        previewMins = null;
        timerState.set(nextSnap);
      }),
      onStatsUpdated(() => {
        refreshTodayFocus();
      }),
      onAlarmState(({ ringing }) => {
        timerState.update((s) => ({ ...s, is_ringing: ringing }));
      }),
    ];

    (async () => {
      const initial = await getTimerState();
      if (!disposed) timerState.set(initial);
      await refreshTodayFocus();
    })();

    const onKeydown = (e: KeyboardEvent) => {
      if (e.code !== 'Space' || e.repeat || superviseMode) return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.isContentEditable ||
          target.closest('button'))
      ) {
        return;
      }
      e.preventDefault();
      timerToggle().catch(() => {});
    };
    window.addEventListener('keydown', onKeydown);

    return () => {
      disposed = true;
      window.removeEventListener('keydown', onKeydown);
      for (const unlisten of cleanups) unlisten();
    };
  });
</script>

<div class="timer-outer" class:compact={isCompact}>
  <!-- Fixed top-right rounded-rectangle mode toggle: Camera (enter AI supervision) <-> Home (return to Pomodoro) -->
  <button
    class="mode-flip-btn"
    class:is-home={superviseMode}
    onclick={() => (superviseMode = !superviseMode)}
    title={superviseMode ? '保存并返回番茄钟主页' : '进入 AI 监督模式（自动开始正向计时）'}
    aria-label={superviseMode ? '返回番茄钟主页' : '进入 AI 监督模式'}
  >
    {#if superviseMode}
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
        <path d="M3 10.5L12 3l9 7.5" />
        <path d="M5 9.5V20a1 1 0 0 0 1 1h4.5v-6h3v6H18a1 1 0 0 0 1-1V9.5" />
      </svg>
    {:else}
      <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
        <path d="M16 10l4.553-2.276A1 1 0 0 1 22 8.618v6.764a1 1 0 0 1-1.447.894L16 14" />
        <rect x="2" y="6" width="14" height="12" rx="2.5" />
      </svg>
    {/if}
  </button>

  <div class="timer" style="zoom: {uiScale}">
    <div class="flip-scene">
      <div class="flip-card" class:flipped={superviseMode}>
        <!-- Front face: Classic Pomodoro countdown -->
        <div class="flip-face face-front" aria-hidden={superviseMode}>
          <div class="today-top">
            <span class="today-label">今日专注</span>
            <span class="today-val">{fmtTodayFocus(todayFocusMins)}</span>
          </div>

          <div class="dial-stack">
            <TimerDial
              {snap}
              countdown={true}
              editable={canEditTime}
              onSetMinutes={applyMinutes}
              onPreviewMinutes={(m) => (previewMins = m)}
            />
            <TimerDisplay
              state={snap}
              editable={canEditTime}
              previewMinutes={previewMins}
              onSetMinutes={applyMinutes}
            />
          </div>

          <!-- Direct quick-preset duration bar right on the panel -->
          <div class="preset-row" aria-label="快捷设定时间">
            {#each PRESETS as mins}
              <button
                class="preset-chip"
                class:active={!isBreak && (previewMins ?? activeMins) === mins}
                disabled={!canEditTime}
                onclick={() => applyMinutes(mins)}
              >
                {mins}分
              </button>
            {/each}
          </div>

          <!-- Clean controls: Play/Pause/Stop-Alarm + Green 15-min Break button + Reset -->
          <div class="controls-row">
            <div class="primary-actions">
              <button
                class="play-pause"
                class:ringing={isRinging}
                class:break-active={isBreak && !isRinging}
                onclick={timerToggle}
                title={isRinging ? '停止铃声' : snap.is_running ? '暂停' : '开始专注'}
                aria-label={isRinging ? '停止铃声' : snap.is_running ? 'Pause' : 'Play'}
              >
                {#key `${isRinging}-${snap.is_running}`}
                  <span class="icon" in:fade={{ duration: 120 }}>
                    {#if isRinging}
                      <svg width="18" height="18" viewBox="0 0 24 24">
                        <rect x="4" y="4" width="16" height="16" rx="3" fill="currentColor" />
                      </svg>
                    {:else if snap.is_running}
                      <svg width="24" height="24" viewBox="0 0 24 24">
                        <rect x="5" y="3" width="5" height="18" rx="1.5" fill="currentColor" />
                        <rect x="14" y="3" width="5" height="18" rx="1.5" fill="currentColor" />
                      </svg>
                    {:else}
                      <svg width="18" height="18" viewBox="0 0 24 24" style="overflow: visible;">
                        <polygon points="4,0 28,12 4,24" fill="currentColor" />
                      </svg>
                    {/if}
                  </span>
                {/key}
              </button>

              <button
                class="break-btn"
                class:active={isBreak}
                onclick={startBreak}
                title="休息 15 分钟"
                aria-label="休息 15 分钟"
              >
                <span class="icon">
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                    <path d="M17 8h1a4 4 0 1 1 0 8h-1" />
                    <path d="M3 8h14v9a4 4 0 0 1-4 4H7a4 4 0 0 1-4-4Z" />
                    <line x1="6" y1="2" x2="6" y2="4" />
                    <line x1="10" y1="2" x2="10" y2="4" />
                    <line x1="14" y1="2" x2="14" y2="4" />
                  </svg>
                </span>
              </button>
            </div>

            <button class="btn-reset" onclick={timerReset} aria-label={m.timer_reset()}>
              {isRinging ? '停止铃声' : m.timer_reset()}
            </button>
          </div>
        </div>

        <!-- Back face: AI Supervision auto-start forward timer -->
        <div class="flip-face face-back" aria-hidden={!superviseMode}>
          <AiSupervisePanel
            visible={superviseMode}
            todayFocusText={fmtTodayFocus(todayFocusMins)}
          />
        </div>
      </div>
    </div>
  </div>
</div>

<style>
  .timer-outer {
    display: flex;
    flex-direction: column;
    align-items: center;
    width: 100%;
  }

  .timer {
    display: flex;
    flex-direction: column;
    align-items: center;
    width: 310px;
  }

  .mode-flip-btn {
    position: absolute;
    top: 12px;
    right: 12px;
    z-index: 10;
    width: 42px;
    height: 28px;
    border-radius: 7px;
    border: 1px solid color-mix(in oklch, var(--color-accent) 44%, transparent);
    background: color-mix(in oklch, var(--color-accent) 16%, transparent);
    color: var(--color-accent);
    display: flex;
    align-items: center;
    justify-content: center;
    cursor: pointer;
    transition:
      color var(--transition-default),
      border-color var(--transition-default),
      background var(--transition-default),
      box-shadow var(--transition-default),
      transform var(--transition-default);
  }

  .mode-flip-btn:hover {
    color: var(--color-foreground);
    border-color: var(--color-accent);
    background: color-mix(in oklch, var(--color-accent) 30%, transparent);
    box-shadow: 0 2px 8px color-mix(in oklch, var(--color-accent) 24%, transparent);
    transform: translateY(-1px);
  }

  /* Lightweight 3D card flip container */
  .flip-scene {
    width: 100%;
    perspective: 1100px;
  }

  .flip-card {
    position: relative;
    width: 100%;
    display: grid;
    transform-style: preserve-3d;
    transition: transform 0.52s cubic-bezier(0.22, 1, 0.36, 1);
  }

  .flip-card.flipped {
    transform: rotateY(180deg);
  }

  .flip-face {
    grid-area: 1 / 1;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 12px;
    width: 100%;
    backface-visibility: hidden;
    -webkit-backface-visibility: hidden;
  }

  .face-front {
    transform: rotateY(0deg);
  }

  .flip-card.flipped .face-front {
    pointer-events: none;
  }

  .face-back {
    transform: rotateY(180deg);
    pointer-events: none;
  }

  .flip-card.flipped .face-back {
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

  .dial-stack {
    position: relative;
    display: flex;
    align-items: center;
    justify-content: center;
  }

  .preset-row {
    display: flex;
    align-items: center;
    gap: 4px;
    margin-top: 2px;
  }

  .preset-chip {
    background: none;
    border: 1px solid transparent;
    border-radius: 999px;
    padding: 3px 9px;
    font-size: 0.76rem;
    letter-spacing: 0.02em;
    color: var(--color-foreground-darker, var(--color-foreground));
    cursor: pointer;
    font-family: inherit;
    font-variant-numeric: tabular-nums;
    transition:
      color var(--transition-default),
      background var(--transition-default),
      border-color var(--transition-default);
  }

  .preset-chip:hover:not(:disabled) {
    color: var(--color-foreground);
    background: var(--color-hover);
  }

  .preset-chip.active {
    color: var(--color-focus-round);
    border-color: color-mix(in oklch, var(--color-focus-round) 50%, transparent);
    background: color-mix(in oklch, var(--color-focus-round) 12%, transparent);
    font-weight: 600;
  }

  .preset-chip:disabled {
    opacity: 0.45;
    cursor: default;
  }

  .controls-row {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 8px;
    margin-top: 2px;
  }

  .primary-actions {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 16px;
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
      border-color var(--transition-default),
      background var(--transition-default),
      box-shadow var(--transition-default);
  }

  .play-pause:hover {
    border-color: var(--color-accent);
    color: var(--color-accent);
  }

  .play-pause.break-active {
    border-color: var(--color-short-round, #4ec98b);
    color: var(--color-short-round, #4ec98b);
  }

  .play-pause.ringing {
    border-color: var(--color-focus-round);
    color: var(--color-focus-round);
    background: color-mix(in oklch, var(--color-focus-round) 16%, transparent);
    animation: alarm-pulse 1.1s ease-in-out infinite;
  }

  @keyframes alarm-pulse {
    0%, 100% {
      box-shadow: 0 0 0 0 color-mix(in oklch, var(--color-focus-round) 45%, transparent);
    }
    50% {
      box-shadow: 0 0 0 8px color-mix(in oklch, var(--color-focus-round) 0%, transparent);
    }
  }

  .break-btn {
    background: color-mix(in oklch, var(--color-short-round, #4ec98b) 14%, transparent);
    cursor: pointer;
    color: var(--color-short-round, #4ec98b);
    display: flex;
    align-items: center;
    justify-content: center;
    width: 48px;
    height: 48px;
    border-radius: 50%;
    border: 2px solid var(--color-short-round, #4ec98b);
    transition:
      color var(--transition-default),
      border-color var(--transition-default),
      background var(--transition-default),
      transform var(--transition-default);
  }

  .break-btn:hover {
    background: color-mix(in oklch, var(--color-short-round, #4ec98b) 26%, transparent);
    transform: translateY(-1px);
  }

  .break-btn.active {
    background: var(--color-short-round, #4ec98b);
    color: var(--color-background);
  }

  .btn-reset {
    background: none;
    border: none;
    cursor: pointer;
    color: var(--color-foreground-darker, var(--color-foreground));
    font-size: 0.8rem;
    padding: 4px 12px;
    border-radius: 4px;
    transition:
      color var(--transition-default),
      background var(--transition-default);
  }

  .btn-reset:hover {
    color: var(--color-foreground);
    background: var(--color-hover);
  }

  .icon {
    display: flex;
    align-items: center;
    justify-content: center;
  }
</style>
