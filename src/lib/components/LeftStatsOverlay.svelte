<script lang="ts">
  // Focus statistics overlay covering the left system-clock pane cleanly (Today / Week / Total).
  import { onMount } from 'svelte';
  import { fly } from 'svelte/transition';
  import { cubicOut } from 'svelte/easing';
  import {
    statsGetDetailed,
    statsGetOverview,
    onRoundChange,
    onSessionsCleared,
    onStatsUpdated,
    type UnlistenFn,
  } from '$lib/ipc';
  import { leftPanelMode } from '$lib/stores/ui';
  import type { DetailedStats, OverviewStats } from '$lib/types';
  import * as m from '$paraglide/messages.js';

  import DailyView from '$lib/components/stats/DailyView.svelte';
  import WeeklyView from '$lib/components/stats/WeeklyView.svelte';
  import YearlyView from '$lib/components/stats/YearlyView.svelte';

  type Tab = 'today' | 'week' | 'alltime';

  let activeTab = $state<Tab>('today');
  let detailed = $state<DetailedStats | null>(null);
  let overview = $state<OverviewStats | null>(null);

  async function refreshAll() {
    try {
      const [d, o] = await Promise.all([statsGetDetailed(), statsGetOverview()]);
      detailed = d;
      overview = o;
    } catch {
      // ignore transient errors
    }
  }

  onMount(() => {
    refreshAll();
    const cleanups: UnlistenFn[] = [
      onRoundChange(refreshAll),
      onSessionsCleared(refreshAll),
      onStatsUpdated(refreshAll),
    ];
    return () => {
      for (const fn of cleanups) fn();
    };
  });
</script>

<div
  class="stats-overlay"
  in:fly={{ y: 12, duration: 200, easing: cubicOut }}
  out:fly={{ y: 10, duration: 150, easing: cubicOut }}
>
  <div class="tabs-bar">
    <div class="tabs">
      <button class="tab" class:active={activeTab === 'today'} onclick={() => (activeTab = 'today')}
        >{m.stats_tab_today()}</button
      >
      <button class="tab" class:active={activeTab === 'week'} onclick={() => (activeTab = 'week')}
        >{m.stats_tab_week()}</button
      >
      <button
        class="tab"
        class:active={activeTab === 'alltime'}
        onclick={() => (activeTab = 'alltime')}>{m.stats_tab_alltime()}</button
      >
    </div>

    <button
      class="btn-back"
      onclick={() => leftPanelMode.set('clock')}
      aria-label="返回系统时间"
      title="返回系统时间"
    >
      <svg width="11" height="11" viewBox="0 0 12 12">
        <line
          x1="1"
          y1="1"
          x2="11"
          y2="11"
          stroke="currentColor"
          stroke-width="1.5"
          stroke-linecap="round"
        />
        <line
          x1="11"
          y1="1"
          x2="1"
          y2="11"
          stroke="currentColor"
          stroke-width="1.5"
          stroke-linecap="round"
        />
      </svg>
    </button>
  </div>

  <div class="content">
    {#if activeTab === 'today'}
      <DailyView today={detailed?.today ?? null} />
    {:else if activeTab === 'week'}
      <WeeklyView week={detailed?.week ?? null} streak={detailed?.streak ?? null} />
    {:else}
      <YearlyView {overview} />
    {/if}
  </div>
</div>

<style>
  .stats-overlay {
    position: absolute;
    inset: 0;
    background: var(--color-background);
    display: flex;
    flex-direction: column;
    overflow: hidden;
    z-index: 10;
    transition: background-color 0.24s ease;
  }

  .tabs-bar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    border-bottom: 1px solid var(--color-separator);
    padding: 0 10px 0 16px;
    flex-shrink: 0;
  }

  .tabs {
    display: flex;
    gap: 0;
  }

  .tab {
    background: none;
    border: none;
    border-bottom: 2px solid transparent;
    margin-bottom: -1px;
    padding: 10px 16px;
    font-size: 0.78rem;
    font-weight: 600;
    letter-spacing: 0.06em;
    text-transform: uppercase;
    color: var(--color-foreground-darker);
    cursor: pointer;
    transition:
      color 0.15s,
      border-color 0.15s;
  }

  .tab:hover {
    color: var(--color-foreground);
  }

  .tab.active {
    color: var(--color-focus-round);
    border-bottom-color: var(--color-focus-round);
  }

  .btn-back {
    background: none;
    border: none;
    cursor: pointer;
    color: var(--color-foreground-darker);
    width: 26px;
    height: 26px;
    border-radius: 4px;
    display: flex;
    align-items: center;
    justify-content: center;
    transition:
      color 0.15s,
      background 0.15s;
  }

  .btn-back:hover {
    color: var(--color-foreground);
    background: var(--color-hover);
  }

  .content {
    flex: 1;
    min-height: 0;
    overflow: hidden;
    display: flex;
    flex-direction: column;
  }
</style>
