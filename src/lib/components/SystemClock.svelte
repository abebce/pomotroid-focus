<script lang="ts">
  // Left-side system clock aligned pixel-for-pixel with the right-side Pomodoro dial.
  import { onMount } from 'svelte';
  import { tweened } from 'svelte/motion';
  import { cubicOut } from 'svelte/easing';
  import { scheduleGetDay, onScheduleUpdated, type UnlistenFn } from '$lib/ipc';
  import { leftPanelMode } from '$lib/stores/ui';
  import type { ScheduleBlock } from '$lib/types';

  interface Props {
    uiScale?: number;
  }

  let { uiScale = 1 }: Props = $props();

  const CIRCUMFERENCE = 691.15; // 2π × 110 ≈ 691.15 (matches TimerDial)
  const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

  let now = $state(new Date());
  let scheduleBlocks = $state<ScheduleBlock[]>([]);
  const dashOffset = tweened(CIRCUMFERENCE, { duration: 600, easing: cubicOut });

  function minToHHMM(min: number): string {
    const c = Math.max(0, Math.min(1440, Math.round(min)));
    if (c === 1440) return '24:00';
    return `${String(Math.floor(c / 60)).padStart(2, '0')}:${String(c % 60).padStart(2, '0')}`;
  }

  let currentScheduleHint = $derived.by(() => {
    const curMin = now.getHours() * 60 + now.getMinutes();
    const active = scheduleBlocks.find((b) => curMin >= b.startMin && curMin < b.endMin);
    if (active) {
      const rem = Math.max(1, active.endMin - curMin);
      const remStr = rem >= 60 ? `${Math.floor(rem / 60)}h${rem % 60 ? `${rem % 60}m` : ''}` : `${rem}分`;
      return {
        live: true,
        text: `${active.title} · 剩 ${remStr}`,
      };
    }
    const next = scheduleBlocks.find((b) => b.startMin > curMin);
    if (next) {
      return {
        live: false,
        text: `下段 ${minToHHMM(next.startMin)} · ${next.title}`,
      };
    }
    return { live: false, text: '打开 24h 日程时间表 ›' };
  });

  async function refreshSchedule() {
    try {
      const res = await scheduleGetDay();
      scheduleBlocks = res.blocks ?? [];
    } catch {
      // ignore
    }
  }

  let hoursStr = $derived(String(now.getHours()).padStart(2, '0'));
  let minsStr = $derived(String(now.getMinutes()).padStart(2, '0'));
  let dateStr = $derived(
    `${now.getFullYear()}年${now.getMonth() + 1}月${now.getDate()}日 · ${WEEKDAYS[now.getDay()]}`
  );
  let passedMins = $derived(now.getMinutes());
  let remainMins = $derived(60 - now.getMinutes());
  let hourProgress = $derived((now.getMinutes() * 60 + now.getSeconds()) / 3600);
  let hourPct = $derived(Math.round(hourProgress * 100));

  $effect(() => {
    dashOffset.set(CIRCUMFERENCE * (1 - hourProgress));
  });

  onMount(() => {
    refreshSchedule();
    const unlisten: UnlistenFn = onScheduleUpdated(() => refreshSchedule());
    const id = setInterval(() => {
      now = new Date();
    }, 1000);
    return () => {
      clearInterval(id);
      unlisten();
    };
  });
</script>

<div class="clock-outer">
  <div class="clock" style="zoom: {uiScale}">
    <!-- Top date caption mirrors the right-side "今日专注" row so both dials sit on the exact same horizontal axis -->
    <div class="date-top">{dateStr}</div>

    <div class="dial-stack">
      <svg class="dial" viewBox="0 0 230 230" aria-hidden="true">
        <path
          d="M115,5c60.8,0,110,49.2,110,110s-49.2,110-110,110S5,175.8,5,115S54.2,5,115,5"
          fill="none"
          stroke="var(--color-background-light)"
          stroke-width="2"
        />
        <path
          d="M115,5c60.8,0,110,49.2,110,110s-49.2,110-110,110S5,175.8,5,115S54.2,5,115,5"
          fill="none"
          stroke="var(--color-short-round)"
          stroke-width="10"
          stroke-linecap="round"
          stroke-dasharray={CIRCUMFERENCE}
          stroke-dashoffset={$dashOffset}
        />
      </svg>

      <div class="display">
        <span class="time">{hoursStr}:{minsStr}</span>
      </div>
    </div>

    <div class="clock-label">当前时间</div>

    <div class="hour-meta">
      <div class="meta-row">
        <span>本小时已过 <strong>{passedMins}</strong> 分 ({hourPct}%)</span>
      </div>
      <div class="bar-track">
        <div class="bar-fill" style="width: {hourPct}%"></div>
      </div>
      <div class="meta-remain">距下一整点还有 <strong>{remainMins}</strong> 分钟</div>
      <button
        type="button"
        class="schedule-pill"
        class:live={currentScheduleHint.live}
        onclick={() => leftPanelMode.set('schedule')}
        title="点击打开 24 小时日程时间表"
      >
        <span class="pill-dot"></span>
        <span class="pill-text">{currentScheduleHint.text}</span>
      </button>
    </div>
  </div>
</div>

<style>
  .clock-outer {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
  }

  .clock {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 12px;
  }

  .date-top {
    font-size: 0.78rem;
    letter-spacing: 0.04em;
    color: var(--color-foreground-darker, var(--color-foreground));
    font-variant-numeric: tabular-nums;
  }

  .dial-stack {
    position: relative;
    display: flex;
    align-items: center;
    justify-content: center;
  }

  .dial {
    width: 220px;
    height: 220px;
    display: block;
  }

  .display {
    position: absolute;
    inset: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    pointer-events: none;
  }

  .time {
    font-family: 'Mona Sans Mono', monospace;
    font-size: 3.25rem;
    font-weight: 300;
    font-stretch: 85%;
    letter-spacing: -0.02em;
    line-height: 1;
    color: var(--color-foreground);
  }

  .clock-label {
    font-size: 0.8rem;
    letter-spacing: 0.08em;
    color: var(--color-short-round);
    margin-top: 2px;
  }

  .hour-meta {
    width: 210px;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 7px;
    padding-top: 4px;
  }

  .meta-row,
  .meta-remain {
    font-size: 0.76rem;
    color: var(--color-foreground-darker, var(--color-foreground));
    font-variant-numeric: tabular-nums;
  }

  .meta-row strong,
  .meta-remain strong {
    color: var(--color-foreground);
    font-weight: 600;
  }

  .bar-track {
    width: 100%;
    height: 4px;
    border-radius: 999px;
    background: var(--color-background-light);
    overflow: hidden;
  }

  .bar-fill {
    height: 100%;
    border-radius: 999px;
    background: var(--color-short-round);
    transition: width 0.5s ease;
  }

  .schedule-pill {
    margin-top: 4px;
    max-width: 248px;
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 4px 11px;
    border-radius: 999px;
    border: 1px solid var(--color-separator);
    background: color-mix(in oklch, var(--color-foreground) 5%, transparent);
    color: var(--color-foreground-darker);
    font-size: 0.71rem;
    font-family: inherit;
    cursor: pointer;
    transition: all 0.16s ease;
  }

  .schedule-pill:hover {
    color: var(--color-foreground);
    border-color: color-mix(in oklch, var(--color-accent) 45%, transparent);
    background: color-mix(in oklch, var(--color-accent) 12%, transparent);
  }

  .schedule-pill.live {
    color: var(--color-foreground);
    border-color: color-mix(in oklch, var(--color-focus-round) 45%, transparent);
    background: color-mix(in oklch, var(--color-focus-round) 12%, transparent);
  }

  .pill-dot {
    width: 6px;
    height: 6px;
    border-radius: 50%;
    flex-shrink: 0;
    background: var(--color-foreground-darker);
    opacity: 0.55;
  }

  .schedule-pill.live .pill-dot {
    background: var(--color-focus-round);
    opacity: 1;
    box-shadow: 0 0 6px var(--color-focus-round);
  }

  .pill-text {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
</style>
