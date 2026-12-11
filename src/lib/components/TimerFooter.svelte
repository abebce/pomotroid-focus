<script lang="ts">
  // Today's focus duration summary, reset button, and original Pomotroid volume slider.
  import { onMount } from 'svelte';
  import type { TimerState } from '$lib/types';
  import {
    timerReset,
    setSetting,
    statsGetDetailed,
    onRoundChange,
    onStatsUpdated,
    type UnlistenFn,
  } from '$lib/ipc';
  import { settings } from '$lib/stores/settings';
  import * as m from '$paraglide/messages.js';
  import Tooltip from './Tooltip.svelte';

  interface Props {
    snap: TimerState;
  }

  let { snap: _snap }: Props = $props();

  let showVolume = $state(false);
  let todayFocusMins = $state(0);

  let localVolume = $state($settings.volume);
  $effect(() => {
    localVolume = $settings.volume;
  });

  let premuteVolume = $state<number | null>(null);

  function fmtFocus(mins: number): string {
    if (mins < 60) return `${mins}分`;
    const h = Math.floor(mins / 60);
    const rem = mins % 60;
    return rem > 0 ? `${h}时${rem}分` : `${h}小时`;
  }

  async function refreshToday() {
    try {
      const d = await statsGetDetailed();
      todayFocusMins = d.today.focus_mins;
    } catch {
      // ignore
    }
  }

  onMount(() => {
    const cleanups: UnlistenFn[] = [];
    refreshToday();
    (async () => {
      cleanups.push(await onRoundChange(refreshToday), await onStatsUpdated(refreshToday));
    })();
    return () => {
      for (const fn of cleanups) fn();
    };
  });

  function handleVolumeChange(e: Event) {
    const val = (e.target as HTMLInputElement).valueAsNumber;
    localVolume = val;
    setSetting('volume', String(Math.round(val * 100)));
  }

  function toggleMute() {
    if (localVolume === 0) {
      const restore = premuteVolume ?? 1.0;
      premuteVolume = null;
      localVolume = restore;
      setSetting('volume', String(Math.round(restore * 100)));
    } else {
      premuteVolume = localVolume;
      localVolume = 0;
      setSetting('volume', '0');
    }
  }
</script>

<Tooltip text="今日累计专注时长">
  <span class="rounds">{fmtFocus(todayFocusMins)}</span>
</Tooltip>

<Tooltip text={m.tooltip_reset()}>
  <button class="btn-text" onclick={timerReset} aria-label={m.timer_reset()}>
    {m.timer_reset()}
  </button>
</Tooltip>

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div class="volume-wrapper">
  <Tooltip text={localVolume === 0 ? m.tooltip_unmute() : m.tooltip_mute()}>
    <button
      class="btn-icon"
      onclick={toggleMute}
      aria-label={localVolume === 0 ? 'Unmute' : 'Mute'}
      onmouseenter={() => (showVolume = true)}
      onmouseleave={() => (showVolume = false)}
    >
      {#if localVolume === 0}
        <svg width="16" height="16" viewBox="0 0 16 16">
          <polygon points="1,5 5,5 10,1 10,15 5,11 1,11" fill="currentColor" />
          <line
            x1="12"
            y1="5"
            x2="16"
            y2="11"
            stroke="currentColor"
            stroke-width="1.5"
            stroke-linecap="round"
          />
          <line
            x1="16"
            y1="5"
            x2="12"
            y2="11"
            stroke="currentColor"
            stroke-width="1.5"
            stroke-linecap="round"
          />
        </svg>
      {:else}
        <svg width="16" height="16" viewBox="0 0 16 16">
          <polygon points="1,5 5,5 10,1 10,15 5,11 1,11" fill="currentColor" />
          <path
            d="M12,5 Q15,8 12,11"
            fill="none"
            stroke="currentColor"
            stroke-width="1.5"
            stroke-linecap="round"
          />
        </svg>
      {/if}
    </button>
  </Tooltip>

  {#if showVolume}
    <div
      class="volume-slider-wrapper"
      onmouseenter={() => (showVolume = true)}
      onmouseleave={() => (showVolume = false)}
    >
      <input
        type="range"
        min="0"
        max="1"
        step="0.01"
        value={localVolume}
        oninput={handleVolumeChange}
        class="volume-slider"
        aria-label="Volume"
      />
    </div>
  {/if}
</div>

<style>
  .rounds {
    font-size: 0.78rem;
    color: var(--color-foreground-darker, var(--color-foreground));
    min-width: 48px;
    text-align: center;
    cursor: default;
    display: flex;
    align-items: center;
    justify-content: center;
    font-variant-numeric: tabular-nums;
  }

  .btn-text {
    background: none;
    border: none;
    cursor: pointer;
    color: var(--color-foreground-darker, var(--color-foreground));
    font-size: 0.8rem;
    padding: 4px 8px;
    border-radius: 4px;
    transition:
      color var(--transition-default),
      background var(--transition-default);
  }

  .btn-text:hover {
    color: var(--color-foreground);
    background: var(--color-hover);
  }

  .volume-wrapper {
    position: relative;
    display: flex;
    align-items: center;
    justify-content: center;
  }

  .btn-icon {
    background: none;
    border: none;
    cursor: pointer;
    color: var(--color-foreground-darker, var(--color-foreground));
    display: flex;
    align-items: center;
    justify-content: center;
    width: 32px;
    height: 32px;
    border-radius: 4px;
    transition:
      color var(--transition-default),
      background var(--transition-default);
  }

  .btn-icon:hover {
    color: var(--color-foreground);
    background: var(--color-hover);
  }

  .volume-slider-wrapper {
    position: absolute;
    bottom: 100%;
    padding: 8px 6px;
    background: var(--color-background-light);
    border-radius: 4px;
    display: flex;
    align-items: center;
    justify-content: center;
    box-shadow: 0 2px 8px rgba(0, 0, 0, 0.25);
  }

  .volume-slider {
    writing-mode: vertical-lr;
    direction: rtl;
    height: 80px;
    width: 4px;
    cursor: pointer;
    accent-color: var(--color-accent);
  }
</style>
