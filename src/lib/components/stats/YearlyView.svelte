<script lang="ts">
  // Redesigned Total Overview: Month heatmap calendar (default) + Year 4x3 mini-calendar matrix.
  // Zero scrollbars, 100% aligned with focus duration (hours/minutes) & Pomotroid theme tokens.
  import type { OverviewStats } from '$lib/types';

  let { overview }: { overview: OverviewStats | null } = $props();

  const WEEK_LABELS = ['一', '二', '三', '四', '五', '六', '日'];
  const now = new Date();
  const TODAY_KEY = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;

  type Mode = 'month' | 'year';
  let mode = $state<Mode>('month');
  let viewYear = $state(now.getFullYear());
  let viewMonth = $state(now.getMonth()); // 0..11
  let selectedDate = $state(TODAY_KEY);
  let hoveredDate = $state<string | null>(null);

  const daysMap = $derived(overview?.days ?? {});

  function fmtDateKey(y: number, m: number, d: number): string {
    return `${y}-${String(m + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  }

  function fmtShort(secs: number): string {
    const mins = Math.floor(Math.max(0, secs) / 60);
    if (mins <= 0) return '';
    if (mins < 60) return `${mins}m`;
    const h = mins / 60;
    return h >= 10 ? `${Math.round(h)}h` : `${Math.round(h * 10) / 10}h`;
  }

  function fmtCompact(secs: number): string {
    const mins = Math.floor(Math.max(0, secs) / 60);
    if (mins < 60) return `${mins}m`;
    const h = Math.floor(mins / 60);
    const m = mins % 60;
    return m === 0 ? `${h}h` : `${h}h ${m}m`;
  }

  function fmtCnFull(secs: number): string {
    const mins = Math.floor(Math.max(0, secs) / 60);
    if (mins < 60) return `${mins} 分钟`;
    const h = Math.floor(mins / 60);
    const m = mins % 60;
    return m === 0 ? `${h} 小时` : `${h} 小时 ${m} 分钟`;
  }

  function heatLevel(secs: number): 0 | 1 | 2 | 3 {
    const mins = Math.floor(secs / 60);
    if (mins >= 90) return 3;
    if (mins >= 30) return 2;
    if (mins >= 1) return 1;
    return 0;
  }

  // --- Month view data ---
  const monthCells = $derived.by(() => {
    const first = new Date(viewYear, viewMonth, 1);
    const totalDays = new Date(viewYear, viewMonth + 1, 0).getDate();
    const startOffset = (first.getDay() + 6) % 7; // Monday first

    const cells: Array<{
      empty: boolean;
      day?: number;
      key?: string;
      secs?: number;
      level?: 0 | 1 | 2 | 3;
      isFuture?: boolean;
    }> = [];

    for (let i = 0; i < startOffset; i++) cells.push({ empty: true });
    for (let d = 1; d <= totalDays; d++) {
      const key = fmtDateKey(viewYear, viewMonth, d);
      const secs = Number(daysMap[key] || 0);
      cells.push({
        empty: false,
        day: d,
        key,
        secs,
        level: heatLevel(secs),
        isFuture: key > TODAY_KEY,
      });
    }
    return cells;
  });

  const monthSummary = $derived.by(() => {
    const prefix = `${viewYear}-${String(viewMonth + 1).padStart(2, '0')}-`;
    let secs = 0;
    let activeDays = 0;
    for (const [k, v] of Object.entries(daysMap)) {
      if (k.startsWith(prefix)) {
        const s = Number(v) || 0;
        secs += s;
        if (s >= 60) activeDays += 1;
      }
    }
    return { secs, activeDays };
  });

  // --- Year 4x3 mini-calendar matrix data ---
  const yearMonths = $derived.by(() => {
    return Array.from({ length: 12 }, (_, m) => {
      const first = new Date(viewYear, m, 1);
      const totalDays = new Date(viewYear, m + 1, 0).getDate();
      const offset = (first.getDay() + 6) % 7;
      let monthSecs = 0;
      const dots: Array<{ empty: boolean; level?: 0 | 1 | 2 | 3; isToday?: boolean }> = [];
      for (let i = 0; i < offset; i++) dots.push({ empty: true });
      for (let d = 1; d <= totalDays; d++) {
        const key = fmtDateKey(viewYear, m, d);
        const s = Number(daysMap[key] || 0);
        monthSecs += s;
        dots.push({ empty: false, level: heatLevel(s), isToday: key === TODAY_KEY });
      }
      return {
        monthIndex: m,
        label: `${m + 1}月`,
        monthSecs,
        isCurrentMonth: viewYear === now.getFullYear() && m === now.getMonth(),
        dots,
      };
    });
  });

  const yearSummary = $derived.by(() => {
    const prefix = `${viewYear}-`;
    let secs = 0;
    let activeDays = 0;
    for (const [k, v] of Object.entries(daysMap)) {
      if (k.startsWith(prefix)) {
        const s = Number(v) || 0;
        secs += s;
        if (s >= 60) activeDays += 1;
      }
    }
    return { secs, activeDays };
  });

  const activeInfoKey = $derived(hoveredDate ?? selectedDate);
  const activeInfoText = $derived.by(() => {
    if (!activeInfoKey) return '';
    const [y, m, d] = activeInfoKey.split('-');
    const s = Number(daysMap[activeInfoKey] || 0);
    return s >= 60
      ? `${Number(m)}月${Number(d)}日 · 专注 ${fmtCnFull(s)}`
      : `${y}年${Number(m)}月${Number(d)}日 · 暂无记录`;
  });

  function prevPeriod() {
    if (mode === 'month') {
      if (viewMonth === 0) {
        viewMonth = 11;
        viewYear -= 1;
      } else {
        viewMonth -= 1;
      }
    } else {
      viewYear -= 1;
    }
  }

  function nextPeriod() {
    if (mode === 'month') {
      if (viewMonth === 11) {
        viewMonth = 0;
        viewYear += 1;
      } else {
        viewMonth += 1;
      }
    } else {
      viewYear += 1;
    }
  }

  function openMonthFromYear(monthIdx: number) {
    viewMonth = monthIdx;
    mode = 'month';
  }
</script>

<div class="view">
  <!-- Top bar: period navigation + Month/Year switch -->
  <div class="toolbar">
    <div class="nav-group">
      <button class="nav-btn" onclick={prevPeriod} aria-label="上一个周期">
        <svg width="13" height="13" viewBox="0 0 14 14" fill="none">
          <polyline
            points="9,2 4,7 9,12"
            stroke="currentColor"
            stroke-width="1.5"
            stroke-linecap="round"
            stroke-linejoin="round"
          />
        </svg>
      </button>
      <span class="period-title">
        {#if mode === 'month'}
          {viewYear}年 {viewMonth + 1}月
        {:else}
          {viewYear}年
        {/if}
      </span>
      <button class="nav-btn" onclick={nextPeriod} aria-label="下一个周期">
        <svg width="13" height="13" viewBox="0 0 14 14" fill="none">
          <polyline
            points="5,2 10,7 5,12"
            stroke="currentColor"
            stroke-width="1.5"
            stroke-linecap="round"
            stroke-linejoin="round"
          />
        </svg>
      </button>
    </div>

    <div class="mode-switch" role="tablist" aria-label="按月或按年查看">
      <button
        class="mode-pill"
        class:active={mode === 'month'}
        data-mode="month"
        onclick={() => (mode = 'month')}
      >
        月
      </button>
      <button
        class="mode-pill"
        class:active={mode === 'year'}
        data-mode="year"
        onclick={() => (mode = 'year')}
      >
        年
      </button>
    </div>
  </div>

  <!-- Main visualization -->
  <div class="body">
    {#if mode === 'month'}
      <div class="month-wrap">
        <div class="weekdays">
          {#each WEEK_LABELS as w}
            <span>{w}</span>
          {/each}
        </div>
        <div class="month-grid">
          {#each monthCells as c}
            {#if c.empty}
              <div class="m-cell empty"></div>
            {:else}
              <button
                class="m-cell lv-{c.level}"
                class:today={c.key === TODAY_KEY}
                class:selected={c.key === selectedDate}
                class:future={c.isFuture}
                onclick={() => {
                  if (c.key) selectedDate = c.key;
                }}
                onmouseenter={() => {
                  if (c.key) hoveredDate = c.key;
                }}
                onmouseleave={() => (hoveredDate = null)}
              >
                <span class="m-day">{c.day}</span>
                {#if (c.secs ?? 0) >= 60}
                  <span class="m-dur">{fmtShort(c.secs ?? 0)}</span>
                {/if}
              </button>
            {/if}
          {/each}
        </div>

        <div class="month-foot">
          <span class="detail-text">{activeInfoText}</span>
          <div class="legend">
            <span>少</span>
            <span class="leg lv-0"></span>
            <span class="leg lv-1"></span>
            <span class="leg lv-2"></span>
            <span class="leg lv-3"></span>
            <span>多</span>
          </div>
        </div>
      </div>
    {:else}
      <!-- 4 columns x 3 rows mini-calendar matrix (zero scrollbar, calendar-style year overview) -->
      <div class="year-grid">
        {#each yearMonths as mo}
          <button
            class="mini-month"
            class:current={mo.isCurrentMonth}
            onclick={() => openMonthFromYear(mo.monthIndex)}
            title="点击查看 {viewYear}年{mo.label} 详情"
          >
            <div class="mini-head">
              <span class="mini-title">{mo.label}</span>
              {#if mo.monthSecs >= 60}
                <span class="mini-dur">{fmtShort(mo.monthSecs)}</span>
              {/if}
            </div>
            <div class="mini-dots">
              {#each mo.dots as dot}
                {#if dot.empty}
                  <span class="dot empty"></span>
                {:else}
                  <span class="dot lv-{dot.level}" class:today-dot={dot.isToday}></span>
                {/if}
              {/each}
            </div>
          </button>
        {/each}
      </div>
    {/if}
  </div>

  <!-- Bottom summary metrics aligned strictly with focus duration -->
  <div class="totals">
    <div class="total-card">
      <span class="total-label">{mode === 'month' ? '本月专注' : '本年专注'}</span>
      <span class="total-value accent">
        {fmtCompact(mode === 'month' ? monthSummary.secs : yearSummary.secs)}
      </span>
    </div>
    <div class="total-divider"></div>
    <div class="total-card">
      <span class="total-label">活跃天数</span>
      <span class="total-value">
        {mode === 'month' ? monthSummary.activeDays : yearSummary.activeDays}<span class="unit">天</span>
      </span>
    </div>
    <div class="total-divider"></div>
    <div class="total-card">
      <span class="total-label">最长连续</span>
      <span class="total-value">
        {overview?.longest_streak ?? 0}<span class="unit">天</span>
      </span>
    </div>
  </div>
</div>

<style>
  .view {
    --heat-0: color-mix(in oklch, var(--color-foreground) 9%, var(--color-background));
    --heat-1: color-mix(in oklch, var(--color-focus-round) 28%, var(--color-background));
    --heat-2: color-mix(in oklch, var(--color-focus-round) 58%, var(--color-background));
    --heat-3: var(--color-focus-round);

    display: flex;
    flex-direction: column;
    height: 100%;
    overflow: hidden;
    animation: app-fade-in 0.2s ease;
  }

  /* ── Toolbar ─────────────────────────────────────────────── */
  .toolbar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 9px 18px;
    border-bottom: 1px solid var(--color-separator);
    flex-shrink: 0;
  }

  .nav-group {
    display: flex;
    align-items: center;
    gap: 6px;
  }

  .period-title {
    font-size: 0.8rem;
    font-weight: 600;
    font-variant-numeric: tabular-nums;
    color: var(--color-foreground);
    min-width: 5.8em;
    text-align: center;
  }

  .nav-btn {
    background: none;
    border: none;
    cursor: pointer;
    color: var(--color-foreground-darker);
    width: 24px;
    height: 24px;
    border-radius: 4px;
    display: flex;
    align-items: center;
    justify-content: center;
    transition:
      color 0.15s,
      background 0.15s;
  }

  .nav-btn:hover {
    color: var(--color-foreground);
    background: var(--color-hover);
  }

  .mode-switch {
    display: inline-flex;
    border: 1px solid var(--color-separator);
    border-radius: 5px;
    overflow: hidden;
  }

  .mode-pill {
    background: none;
    border: none;
    padding: 3px 11px;
    font-size: 0.72rem;
    font-weight: 600;
    color: var(--color-foreground-darker);
    cursor: pointer;
    font-family: inherit;
    transition:
      background 0.15s,
      color 0.15s;
  }

  .mode-pill:first-child {
    border-right: 1px solid var(--color-separator);
  }

  .mode-pill:hover {
    color: var(--color-foreground);
    background: var(--color-hover);
  }

  .mode-pill.active {
    background: color-mix(in oklch, var(--color-focus-round) 18%, transparent);
    color: var(--color-focus-round);
  }

  /* ── Body ────────────────────────────────────────────────── */
  .body {
    flex: 1;
    min-height: 0;
    padding: 10px 18px 8px;
    display: flex;
    flex-direction: column;
    overflow: hidden;
  }

  /* Month heatmap calendar */
  .month-wrap {
    flex: 1;
    min-height: 0;
    display: flex;
    flex-direction: column;
    justify-content: space-between;
    gap: 6px;
  }

  .weekdays {
    display: grid;
    grid-template-columns: repeat(7, 1fr);
    gap: 5px;
    text-align: center;
    font-size: 0.66rem;
    font-weight: 600;
    color: var(--color-foreground-darker);
    opacity: 0.8;
  }

  .month-grid {
    flex: 1;
    min-height: 0;
    display: grid;
    grid-template-columns: repeat(7, 1fr);
    grid-auto-rows: 1fr;
    gap: 5px;
  }

  .m-cell {
    position: relative;
    border: none;
    border-radius: 5px;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 1px;
    cursor: pointer;
    font-family: inherit;
    color: var(--color-foreground);
    padding: 2px;
    min-height: 0;
    transition:
      transform 0.1s,
      opacity 0.12s;
  }

  .m-cell.empty {
    background: transparent;
    pointer-events: none;
  }

  .m-cell.future {
    opacity: 0.42;
  }

  .m-cell.lv-0 {
    background: var(--heat-0);
  }
  .m-cell.lv-1 {
    background: var(--heat-1);
  }
  .m-cell.lv-2 {
    background: var(--heat-2);
  }
  .m-cell.lv-3 {
    background: var(--heat-3);
    color: var(--color-background);
  }

  .m-cell.today::after {
    content: '';
    position: absolute;
    top: 4px;
    right: 4px;
    width: 5px;
    height: 5px;
    border-radius: 50%;
    background: var(--color-accent);
  }

  .m-cell.selected {
    box-shadow: inset 0 0 0 1.5px var(--color-foreground);
  }

  .m-cell:hover:not(.empty) {
    transform: translateY(-1px);
  }

  .m-day {
    font-family: 'Mona Sans Mono', monospace;
    font-size: 0.72rem;
    font-weight: 500;
    line-height: 1.1;
  }

  .m-dur {
    font-family: 'Mona Sans Mono', monospace;
    font-size: 0.56rem;
    opacity: 0.9;
    line-height: 1;
  }

  .month-foot {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding-top: 2px;
    font-size: 0.7rem;
    color: var(--color-foreground-darker);
  }

  .detail-text {
    font-variant-numeric: tabular-nums;
    color: var(--color-foreground);
    opacity: 0.9;
  }

  .legend {
    display: flex;
    align-items: center;
    gap: 3px;
    font-size: 0.62rem;
  }

  .leg {
    width: 9px;
    height: 9px;
    border-radius: 2px;
    display: inline-block;
  }
  .leg.lv-0 { background: var(--heat-0); }
  .leg.lv-1 { background: var(--heat-1); }
  .leg.lv-2 { background: var(--heat-2); }
  .leg.lv-3 { background: var(--heat-3); }

  /* Year 4x3 calendar matrix */
  .year-grid {
    flex: 1;
    min-height: 0;
    display: grid;
    grid-template-columns: repeat(4, 1fr);
    grid-template-rows: repeat(3, 1fr);
    gap: 7px;
  }

  .mini-month {
    background: color-mix(in oklch, var(--color-foreground) 3%, var(--color-background));
    border: 1px solid var(--color-separator);
    border-radius: 6px;
    padding: 6px 7px;
    display: flex;
    flex-direction: column;
    gap: 5px;
    cursor: pointer;
    text-align: left;
    font-family: inherit;
    color: var(--color-foreground);
    min-width: 0;
    min-height: 0;
    transition:
      border-color 0.15s,
      background 0.15s;
  }

  .mini-month:hover {
    border-color: var(--color-foreground-darker);
    background: var(--color-hover);
  }

  .mini-month.current {
    border-color: color-mix(in oklch, var(--color-focus-round) 65%, transparent);
  }

  .mini-head {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 4px;
  }

  .mini-title {
    font-size: 0.68rem;
    font-weight: 600;
    color: var(--color-foreground);
  }

  .mini-dur {
    font-family: 'Mona Sans Mono', monospace;
    font-size: 0.58rem;
    color: var(--color-focus-round);
    font-variant-numeric: tabular-nums;
  }

  .mini-dots {
    flex: 1;
    display: grid;
    grid-template-columns: repeat(7, 1fr);
    grid-auto-rows: 1fr;
    gap: 2px;
    align-content: start;
  }

  .dot {
    width: 100%;
    aspect-ratio: 1;
    max-width: 9px;
    max-height: 9px;
    border-radius: 2px;
    justify-self: center;
    align-self: center;
  }

  .dot.empty {
    background: transparent;
  }
  .dot.lv-0 { background: var(--heat-0); }
  .dot.lv-1 { background: var(--heat-1); }
  .dot.lv-2 { background: var(--heat-2); }
  .dot.lv-3 { background: var(--heat-3); }
  .dot.today-dot {
    box-shadow: 0 0 0 1.2px var(--color-foreground);
  }

  /* ── Bottom summary metrics ──────────────────────────────── */
  .totals {
    display: flex;
    align-items: stretch;
    border-top: 1px solid var(--color-separator);
    flex-shrink: 0;
  }

  .total-card {
    flex: 1;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 4px;
    padding: 12px 8px;
  }

  .total-label {
    font-size: 0.66rem;
    font-weight: 600;
    letter-spacing: 0.08em;
    color: var(--color-foreground-darker);
  }

  .total-value {
    font-family: 'Mona Sans Mono', monospace;
    font-size: 1.25rem;
    font-weight: 500;
    font-variant-numeric: tabular-nums;
    letter-spacing: -0.02em;
    color: var(--color-foreground);
    line-height: 1.1;
  }

  .total-value.accent {
    color: var(--color-focus-round);
  }

  .unit {
    font-family: 'Mona Sans', system-ui, sans-serif;
    font-size: 0.74rem;
    font-weight: 400;
    color: var(--color-foreground-darker);
    margin-left: 2px;
  }

  .total-divider {
    width: 1px;
    background: var(--color-separator);
    margin: 10px 0;
  }
</style>
