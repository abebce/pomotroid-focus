<script lang="ts">
  // Redesigned Weekly view centered on focus duration (hours & minutes) with zero scrollbars.
  import type { DayFocusStat, StreakInfo } from '$lib/types';

  let { week, streak }: { week: DayFocusStat[] | null; streak: StreakInfo | null } = $props();

  const WEEK_SHORT = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
  let hoveredIdx = $state<number | null>(null);

  function fmtShort(secs: number): string {
    const mins = Math.floor(Math.max(0, secs) / 60);
    if (mins <= 0) return '';
    if (mins < 60) return `${mins}m`;
    const h = Math.floor(mins / 60);
    const m = mins % 60;
    return m === 0 ? `${h}h` : `${h}h${m}m`;
  }

  function fmtFull(secs: number): string {
    const mins = Math.floor(Math.max(0, secs) / 60);
    if (mins < 60) return `${mins} 分钟`;
    const h = Math.floor(mins / 60);
    const m = mins % 60;
    return m === 0 ? `${h} 小时` : `${h} 小时 ${m} 分钟`;
  }

  function fmtCompact(secs: number): string {
    const mins = Math.floor(Math.max(0, secs) / 60);
    if (mins < 60) return `${mins}m`;
    const h = Math.floor(mins / 60);
    const m = mins % 60;
    return m === 0 ? `${h}h` : `${h}h ${m}m`;
  }

  const days = $derived.by(() => {
    const map = new Map((week ?? []).map((d) => [d.date, d.secs]));
    const today = new Date();
    today.setHours(0, 0, 0, 0);

    return Array.from({ length: 7 }, (_, i) => {
      const d = new Date(today);
      d.setDate(today.getDate() - (6 - i));
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      return {
        date: key,
        dateLabel: `${d.getMonth() + 1}月${d.getDate()}日`,
        label: i === 6 ? '今天' : WEEK_SHORT[d.getDay()],
        secs: map.get(key) ?? 0,
        isToday: i === 6,
      };
    });
  });

  const totalWeekSecs = $derived(days.reduce((sum, d) => sum + d.secs, 0));
  const avgDailySecs = $derived(Math.round(totalWeekSecs / 7));
  const maxDaySecs = $derived(Math.max(60 * 30, ...days.map((d) => d.secs)));

  const hoveredText = $derived.by(() => {
    if (hoveredIdx === null) return '近 7 天每日专注时长';
    const d = days[hoveredIdx];
    if (!d) return '近 7 天每日专注时长';
    return d.secs >= 60 ? `${d.dateLabel} · 专注 ${fmtFull(d.secs)}` : `${d.dateLabel} · 暂无记录`;
  });
</script>

<div class="view">
  <!-- Summary metrics -->
  <div class="cards">
    <div class="card">
      <span class="card-label">近 7 天累计</span>
      <span class="card-value accent">{fmtCompact(totalWeekSecs)}</span>
    </div>
    <div class="card-divider"></div>
    <div class="card">
      <span class="card-label">日均专注</span>
      <span class="card-value">{fmtCompact(avgDailySecs)}</span>
    </div>
    <div class="card-divider"></div>
    <div class="card">
      <span class="card-label">当前连续</span>
      <span class="card-value">
        {#if streak && streak.current > 0}
          {streak.current}<span class="unit">天</span>
        {:else}
          0<span class="unit">天</span>
        {/if}
      </span>
    </div>
  </div>

  <!-- 7-day duration bar chart (100% responsive, zero scrollbars) -->
  <div class="chart-section">
    <div class="chart-header">
      <span class="chart-hint">{hoveredText}</span>
    </div>

    <div class="bars-grid">
      {#each days as day, i}
        {@const pct = day.secs > 0 ? Math.max(8, Math.round((day.secs / maxDaySecs) * 100)) : 0}
        <div
          class="day-col"
          class:is-today={day.isToday}
          class:hovered={hoveredIdx === i}
          onmouseenter={() => (hoveredIdx = i)}
          onmouseleave={() => (hoveredIdx = null)}
          role="presentation"
        >
          <span class="top-val">{fmtShort(day.secs)}</span>
          <div class="bar-track">
            <div
              class="bar-fill"
              class:empty={day.secs === 0}
              class:today-bar={day.isToday}
              style="height: {day.secs > 0 ? pct : 3}%"
            ></div>
          </div>
          <span class="day-label" class:today-label={day.isToday}>{day.label}</span>
        </div>
      {/each}
    </div>
  </div>
</div>

<style>
  .view {
    display: flex;
    flex-direction: column;
    height: 100%;
    overflow: hidden;
    animation: app-fade-in 0.2s ease;
  }

  .cards {
    display: flex;
    align-items: stretch;
    border-bottom: 1px solid var(--color-separator);
    flex-shrink: 0;
  }

  .card {
    flex: 1;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 5px;
    padding: 16px 10px;
  }

  .card-label {
    font-size: 0.68rem;
    font-weight: 600;
    letter-spacing: 0.08em;
    color: var(--color-foreground-darker);
  }

  .card-value {
    font-family: 'Mona Sans Mono', monospace;
    font-size: 1.4rem;
    font-weight: 500;
    font-variant-numeric: tabular-nums;
    letter-spacing: -0.02em;
    color: var(--color-foreground);
    line-height: 1.1;
  }

  .card-value.accent {
    color: var(--color-focus-round);
  }

  .unit {
    font-family: 'Mona Sans', system-ui, sans-serif;
    font-size: 0.78rem;
    font-weight: 400;
    color: var(--color-foreground-darker);
    margin-left: 2px;
  }

  .card-divider {
    width: 1px;
    background: var(--color-separator);
    margin: 12px 0;
  }

  .chart-section {
    flex: 1;
    min-height: 0;
    padding: 14px 22px 18px;
    display: flex;
    flex-direction: column;
    gap: 12px;
  }

  .chart-header {
    display: flex;
    align-items: center;
    justify-content: center;
  }

  .chart-hint {
    font-size: 0.74rem;
    color: var(--color-foreground-darker);
    font-variant-numeric: tabular-nums;
  }

  .bars-grid {
    flex: 1;
    min-height: 0;
    display: grid;
    grid-template-columns: repeat(7, 1fr);
    gap: 10px;
    align-items: stretch;
  }

  .day-col {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 6px;
    cursor: default;
  }

  .top-val {
    height: 16px;
    font-family: 'Mona Sans Mono', monospace;
    font-size: 0.66rem;
    color: var(--color-foreground-darker);
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }

  .bar-track {
    flex: 1;
    width: 100%;
    max-width: 34px;
    display: flex;
    align-items: flex-end;
    border-bottom: 1px solid var(--color-separator);
    padding-bottom: 2px;
  }

  .bar-fill {
    width: 100%;
    border-radius: 4px 4px 2px 2px;
    background: color-mix(in oklch, var(--color-focus-round) 58%, var(--color-background-light));
    transition:
      height 0.35s cubic-bezier(0.22, 1, 0.36, 1),
      background 0.15s;
  }

  .bar-fill.today-bar {
    background: var(--color-focus-round);
  }

  .bar-fill.empty {
    background: color-mix(in oklch, var(--color-foreground) 8%, transparent);
  }

  .day-col.hovered .bar-fill:not(.empty) {
    background: var(--color-focus-round);
  }

  .day-label {
    font-size: 0.72rem;
    color: var(--color-foreground-darker);
  }

  .day-label.today-label {
    color: var(--color-focus-round);
    font-weight: 600;
  }
</style>
