<script lang="ts">
  // Redesigned Daily view centered on real focus duration, hourly distribution strip & session timeline.
  import type { DailyStats } from '$lib/types';
  import { sessionUpdateNote } from '$lib/ipc';

  let { today }: { today: DailyStats | null } = $props();

  let hoveredHour = $state<number | null>(null);
  let editingStart = $state<number | null>(null);
  let draftNotes = $state<Record<number, string>>({});

  function getNoteValue(start: number, saved?: string): string {
    if (editingStart === start && start in draftNotes) {
      return draftNotes[start];
    }
    return saved ?? '';
  }

  function handleFocus(start: number, saved?: string) {
    editingStart = start;
    draftNotes = { ...draftNotes, [start]: saved ?? '' };
  }

  function handleInput(start: number, value: string) {
    draftNotes = { ...draftNotes, [start]: value };
  }

  async function commitNote(start: number, saved?: string) {
    const next = (draftNotes[start] ?? saved ?? '').trim();
    if (editingStart === start) {
      editingStart = null;
    }
    if (next !== (saved ?? '').trim()) {
      try {
        await sessionUpdateNote(start, next);
      } catch {
        // ignore
      }
    }
  }

  function handleKeydown(e: KeyboardEvent, start: number, saved?: string) {
    if (e.key === 'Enter') {
      (e.currentTarget as HTMLInputElement).blur();
    } else if (e.key === 'Escape') {
      draftNotes = { ...draftNotes, [start]: saved ?? '' };
      editingStart = null;
      (e.currentTarget as HTMLInputElement).blur();
    }
  }

  function fmtDuration(secs: number): string {
    const mins = Math.floor(Math.max(0, secs) / 60);
    if (mins < 60) return `${mins}m`;
    const h = Math.floor(mins / 60);
    const m = mins % 60;
    return m === 0 ? `${h}h` : `${h}h ${m}m`;
  }

  function fmtCnDuration(secs: number): string {
    const mins = Math.floor(Math.max(0, secs) / 60);
    if (mins < 60) return `${mins} 分钟`;
    const h = Math.floor(mins / 60);
    const m = mins % 60;
    return m === 0 ? `${h} 小时` : `${h} 小时 ${m} 分钟`;
  }

  function fmtClock(ms: number): string {
    const d = new Date(ms);
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  }

  const byHour = $derived(today?.by_hour_secs ?? Array(24).fill(0));
  const maxHourSecs = $derived(Math.max(60 * 15, ...byHour));
  const sessions = $derived(today?.sessions ?? []);

  const hoveredHint = $derived.by(() => {
    if (hoveredHour === null) return '00:00 — 24:00';
    const hStr = String(hoveredHour).padStart(2, '0');
    const nextStr = String((hoveredHour + 1) % 24).padStart(2, '0');
    const s = byHour[hoveredHour] ?? 0;
    return s >= 60 ? `${hStr}:00–${nextStr}:00 · ${fmtCnDuration(s)}` : `${hStr}:00–${nextStr}:00 · 无记录`;
  });
</script>

<div class="view">
  <!-- Core focus duration metrics -->
  <div class="cards">
    <div class="card" style="--delay: 0ms">
      <span class="card-label">今日专注</span>
      <span class="card-value accent">{today ? fmtDuration(today.focus_secs) : '0m'}</span>
    </div>
    <div class="card-divider"></div>
    <div class="card" style="--delay: 50ms">
      <span class="card-label">专注次数</span>
      <span class="card-value">{today?.session_count ?? 0}</span>
    </div>
    <div class="card-divider"></div>
    <div class="card" style="--delay: 100ms">
      <span class="card-label">最长单次</span>
      <span class="card-value">{today && today.longest_secs >= 60 ? fmtDuration(today.longest_secs) : '—'}</span>
    </div>
  </div>

  <!-- Compact 24-hour focus distribution strip (100% responsive, zero horizontal scrollbar) -->
  <div class="section">
    <div class="section-header">
      <span class="section-title">今日时段分布</span>
      <span class="section-hint">{hoveredHint}</span>
    </div>

    <div class="hour-chart" role="img" aria-label="今日 24 小时专注分布">
      <div class="bars-row">
        {#each byHour as secs, h}
          {@const pct = secs > 0 ? Math.max(12, Math.round((secs / maxHourSecs) * 100)) : 0}
          <div
            class="bar-slot"
            class:hovered={hoveredHour === h}
            onmouseenter={() => (hoveredHour = h)}
            onmouseleave={() => (hoveredHour = null)}
            role="presentation"
          >
            <div class="bar-fill" class:empty={secs === 0} style="height: {secs > 0 ? pct : 6}%"></div>
          </div>
        {/each}
      </div>
      <div class="axis-labels">
        <span>00:00</span>
        <span>06:00</span>
        <span>12:00</span>
        <span>18:00</span>
        <span>24:00</span>
      </div>
    </div>
  </div>

  <!-- Today's focus session timeline -->
  <div class="timeline-section">
    <div class="section-header">
      <span class="section-title">专注明细</span>
      {#if sessions.length > 0}
        <span class="section-hint">共 {sessions.length} 段</span>
      {/if}
    </div>

    {#if sessions.length === 0}
      <div class="empty-state">今天还没有专注记录，在右侧开启第一轮专注吧</div>
    {:else}
      <div class="session-list">
        {#each sessions as seg (seg.start)}
          <div class="session-row">
            <span class="seg-dot"></span>
            <span class="seg-range">{fmtClock(seg.start)}–{fmtClock(seg.end)}</span>
            <input
              class="seg-note"
              type="text"
              maxlength="120"
              placeholder="添加备注..."
              aria-label="专注内容备注"
              value={getNoteValue(seg.start, seg.note)}
              onfocus={() => handleFocus(seg.start, seg.note)}
              oninput={(e) => handleInput(seg.start, (e.currentTarget as HTMLInputElement).value)}
              onblur={() => commitNote(seg.start, seg.note)}
              onkeydown={(e) => handleKeydown(e, seg.start, seg.note)}
            />
            <span class="seg-dur">{fmtCnDuration(seg.secs)}</span>
          </div>
        {/each}
      </div>
    {/if}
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
    animation: card-rise 0.3s cubic-bezier(0.22, 1, 0.36, 1) both;
    animation-delay: var(--delay, 0ms);
  }

  @keyframes card-rise {
    from {
      opacity: 0;
      transform: translateY(6px);
    }
    to {
      opacity: 1;
      transform: translateY(0);
    }
  }

  .card-label {
    font-size: 0.68rem;
    font-weight: 600;
    letter-spacing: 0.08em;
    color: var(--color-foreground-darker);
  }

  .card-value {
    font-family: 'Mona Sans Mono', monospace;
    font-size: 1.45rem;
    font-weight: 500;
    font-variant-numeric: tabular-nums;
    letter-spacing: -0.02em;
    color: var(--color-foreground);
    line-height: 1.1;
  }

  .card-value.accent {
    color: var(--color-focus-round);
  }

  .card-divider {
    width: 1px;
    background: var(--color-separator);
    margin: 12px 0;
  }

  .section {
    padding: 14px 20px 10px;
    border-bottom: 1px solid var(--color-separator);
    flex-shrink: 0;
    display: flex;
    flex-direction: column;
    gap: 10px;
  }

  .section-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }

  .section-title {
    font-size: 0.7rem;
    font-weight: 600;
    letter-spacing: 0.08em;
    color: var(--color-foreground-darker);
  }

  .section-hint {
    font-family: 'Mona Sans Mono', monospace;
    font-size: 0.7rem;
    color: var(--color-foreground-darker);
    opacity: 0.85;
  }

  .hour-chart {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  .bars-row {
    display: grid;
    grid-template-columns: repeat(24, 1fr);
    gap: 3px;
    height: 54px;
    align-items: end;
    border-bottom: 1px solid var(--color-separator);
    padding-bottom: 2px;
  }

  .bar-slot {
    height: 100%;
    display: flex;
    align-items: flex-end;
    cursor: default;
  }

  .bar-fill {
    width: 100%;
    border-radius: 2px 2px 1px 1px;
    background: var(--color-focus-round);
    opacity: 0.82;
    transition:
      opacity 0.12s,
      height 0.25s ease;
  }

  .bar-fill.empty {
    background: color-mix(in oklch, var(--color-foreground) 9%, transparent);
    opacity: 1;
  }

  .bar-slot.hovered .bar-fill:not(.empty) {
    opacity: 1;
  }

  .bar-slot.hovered .bar-fill.empty {
    background: color-mix(in oklch, var(--color-foreground) 22%, transparent);
  }

  .axis-labels {
    display: flex;
    justify-content: space-between;
    font-family: 'Mona Sans Mono', monospace;
    font-size: 0.64rem;
    color: var(--color-foreground-darker);
    opacity: 0.7;
  }

  .timeline-section {
    flex: 1;
    min-height: 0;
    padding: 12px 20px 14px;
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  .empty-state {
    flex: 1;
    display: flex;
    align-items: center;
    justify-content: center;
    font-size: 0.78rem;
    color: var(--color-foreground-darker);
    opacity: 0.68;
    text-align: center;
  }

  .session-list {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    display: flex;
    flex-direction: column;
    gap: 6px;
    scrollbar-width: none;
  }

  .session-list::-webkit-scrollbar {
    display: none;
    width: 0;
  }

  .session-row {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 6px 10px;
    border-radius: 6px;
    background: color-mix(in oklch, var(--color-foreground) 4%, transparent);
    font-size: 0.76rem;
  }

  .seg-dot {
    width: 6px;
    height: 6px;
    border-radius: 50%;
    background: var(--color-focus-round);
    flex-shrink: 0;
  }

  .seg-range {
    font-family: 'Mona Sans Mono', monospace;
    color: var(--color-foreground-darker);
    font-variant-numeric: tabular-nums;
    flex-shrink: 0;
  }

  .seg-note {
    flex: 1;
    min-width: 0;
    background: transparent;
    border: 1px solid transparent;
    border-radius: 4px;
    padding: 2px 6px;
    font-family: inherit;
    font-size: 0.75rem;
    color: var(--color-foreground);
    outline: none;
    transition:
      background var(--transition-default),
      border-color var(--transition-default);
  }

  .seg-note::placeholder {
    color: var(--color-foreground-darker);
    opacity: 0.45;
  }

  .seg-note:hover {
    background: color-mix(in oklch, var(--color-foreground) 5%, transparent);
  }

  .seg-note:focus {
    background: color-mix(in oklch, var(--color-background) 65%, transparent);
    border-color: color-mix(in oklch, var(--color-focus-round) 55%, transparent);
  }

  .seg-dur {
    flex-shrink: 0;
    font-family: 'Mona Sans Mono', monospace;
    font-weight: 500;
    color: var(--color-foreground);
    font-variant-numeric: tabular-nums;
  }
</style>
