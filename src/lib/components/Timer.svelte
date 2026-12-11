<script lang="ts">
  // Original Pomotroid Timer orchestrator — clean self-controlled focus timer.
  import { onMount } from 'svelte';
  import {
    timerToggle,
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
    notificationShow,
    type UnlistenFn,
  } from '$lib/ipc';
  import { timerState } from '$lib/stores/timer';
  import { fade } from 'svelte/transition';
  import TimerDial from './TimerDial.svelte';
  import TimerDisplay from './TimerDisplay.svelte';
  import * as m from '$paraglide/messages.js';

  interface Props {
    isCompact?: boolean;
    uiScale?: number;
  }

  let { isCompact = false, uiScale = 1 }: Props = $props();

  const PRESETS = [15, 20, 25, 45, 60];

  let snap = $derived($timerState);
  let activeMins = $derived(Math.round(snap.total_secs / 60));
  let todayFocusMins = $state(0);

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
    const updated = await timerSetMinutes(mins);
    timerState.set(updated);
  }

  onMount(() => {
    const cleanups: UnlistenFn[] = [];

    (async () => {
      const initial = await getTimerState();
      timerState.set(initial);
      await refreshTodayFocus();

      cleanups.push(
        await onTimerTick(({ elapsed_secs, total_secs }) => {
          timerState.update((s) => ({
            ...s,
            elapsed_secs,
            total_secs,
            is_running: true,
            is_paused: false,
          }));
        }),
        await onTimerPaused(({ elapsed_secs }) => {
          timerState.update((s) => ({
            ...s,
            elapsed_secs,
            is_running: false,
            is_paused: true,
          }));
        }),
        await onTimerResumed(({ elapsed_secs }) => {
          timerState.update((s) => ({
            ...s,
            elapsed_secs,
            is_running: true,
            is_paused: false,
          }));
        }),
        await onRoundChange((nextSnap) => {
          timerState.set(nextSnap);
          refreshTodayFocus();
          notificationShow('专注时间到', '已完成本轮专注，休息一下吧。').catch(() => {});
        }),
        await onTimerReset((nextSnap) => {
          timerState.set(nextSnap);
        }),
        await onStatsUpdated(() => {
          refreshTodayFocus();
        })
      );
    })();

    return () => {
      for (const unlisten of cleanups) unlisten();
    };
  });
</script>

<div class="timer-outer" class:compact={isCompact}>
  <div class="timer" style="zoom: {uiScale}">
    <!-- Today's cumulative focus time placed above the dial -->
    <div class="today-top">
      <span class="today-label">今日专注</span>
      <span class="today-val">{fmtTodayFocus(todayFocusMins)}</span>
    </div>

    <div class="dial-stack">
      <TimerDial {snap} countdown={true} onSetMinutes={applyMinutes} />
      <TimerDisplay state={snap} onSetMinutes={applyMinutes} />
    </div>

    <!-- Direct quick-preset duration bar right on the panel -->
    <div class="preset-row" aria-label="快捷设定时间">
      {#each PRESETS as mins}
        <button
          class="preset-chip"
          class:active={activeMins === mins}
          disabled={snap.is_running}
          onclick={() => applyMinutes(mins)}
        >
          {mins}分
        </button>
      {/each}
    </div>

    <!-- Clean controls: Play/Pause + single Reset button -->
    <div class="controls-row">
      <button
        class="play-pause"
        onclick={timerToggle}
        aria-label={snap.is_running ? 'Pause' : 'Play'}
      >
        {#key snap.is_running}
          <span class="icon" in:fade={{ duration: 120 }}>
            {#if snap.is_running}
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

      <button class="btn-reset" onclick={timerReset} aria-label={m.timer_reset()}>
        {m.timer_reset()}
      </button>
    </div>
  </div>
</div>

<style>
  .timer-outer {
    display: flex;
    flex-direction: column;
    align-items: center;
  }

  .timer {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 12px;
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
