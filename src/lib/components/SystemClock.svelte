<script lang="ts">
  // Left-side system clock aligned pixel-for-pixel with the right-side Pomodoro dial.
  import { onMount } from 'svelte';
  import { tweened } from 'svelte/motion';
  import { cubicOut } from 'svelte/easing';

  interface Props {
    uiScale?: number;
  }

  let { uiScale = 1 }: Props = $props();

  const CIRCUMFERENCE = 691.15; // 2π × 110 ≈ 691.15 (matches TimerDial)
  const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

  let now = $state(new Date());
  const dashOffset = tweened(CIRCUMFERENCE, { duration: 600, easing: cubicOut });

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
    const id = setInterval(() => {
      now = new Date();
    }, 1000);
    return () => clearInterval(id);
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
</style>
