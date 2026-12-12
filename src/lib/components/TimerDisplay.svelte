<script lang="ts">
  // Displays remaining time (MM:SS) with subtle +/- minute steppers when idle.
  import type { TimerState } from '$lib/types';

  interface Props {
    state: TimerState;
    editable?: boolean;
    previewMinutes?: number | null;
    onSetMinutes?: (mins: number) => void;
  }

  let { state: snap, editable = false, previewMinutes = null, onSetMinutes }: Props = $props();

  let remaining = $derived(
    previewMinutes !== null ? previewMinutes * 60 : Math.max(0, snap.total_secs - snap.elapsed_secs)
  );
  let minutes = $derived(Math.floor(remaining / 60));
  let seconds = $derived(remaining % 60);
  let display = $derived(`${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`);
  let isBreak = $derived(snap.round_type === 'short-break');

  function stepMinutes(delta: number) {
    if (!editable || !onSetMinutes) return;
    const base = Math.max(1, Math.round(snap.total_secs / 60));
    onSetMinutes(Math.max(1, Math.min(180, base + delta)));
  }
</script>

<div class="display" class:idle={editable}>
  <div class="display-inner">
    <div class="time-row">
      {#if editable}
        <button
          class="step-btn"
          onclick={() => stepMinutes(-1)}
          title="减少 1 分钟"
          aria-label="减少 1 分钟">−</button
        >
      {/if}
      <span class="time">{display}</span>
      {#if editable}
        <button
          class="step-btn"
          onclick={() => stepMinutes(1)}
          title="增加 1 分钟"
          aria-label="增加 1 分钟">+</button
        >
      {/if}
    </div>
    {#if isBreak}
      <span class="mode-tag">休息中</span>
    {/if}
  </div>
</div>

<style>
  .display {
    position: absolute;
    inset: 28px;
    display: flex;
    align-items: center;
    justify-content: center;
    pointer-events: none;
  }

  .display.idle {
    pointer-events: auto;
  }

  .display-inner {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 2px;
  }

  .time-row {
    display: flex;
    align-items: center;
    gap: 4px;
  }

  .mode-tag {
    font-size: 0.72rem;
    font-weight: 600;
    letter-spacing: 0.08em;
    color: var(--color-short-round, #4ec98b);
    margin-top: 2px;
  }

  .time {
    font-family: 'Mona Sans Mono', monospace;
    font-size: 2.75rem;
    font-weight: 300;
    font-stretch: 85%;
    letter-spacing: -0.02em;
    color: var(--color-foreground);
    pointer-events: none;
  }

  .step-btn {
    background: none;
    border: none;
    color: var(--color-foreground-darker);
    font-family: 'Mona Sans Mono', monospace;
    font-size: 1.15rem;
    font-weight: 300;
    width: 24px;
    height: 28px;
    border-radius: 4px;
    cursor: pointer;
    opacity: 0.4;
    display: flex;
    align-items: center;
    justify-content: center;
    transition:
      opacity 0.15s,
      background 0.15s,
      color 0.15s;
  }

  .display.idle:hover .step-btn {
    opacity: 0.85;
  }

  .step-btn:hover {
    opacity: 1 !important;
    color: var(--color-foreground);
    background: var(--color-hover);
  }
</style>
