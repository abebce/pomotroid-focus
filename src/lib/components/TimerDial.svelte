<script lang="ts">
  // Original Pomotroid SVG arc dial, enhanced with rotary knob drag & mouse-wheel adjustment.
  import { tweened } from 'svelte/motion';
  import { cubicOut } from 'svelte/easing';
  import type { TimerState } from '$lib/types';

  interface Props {
    snap: TimerState;
    countdown?: boolean;
    editable?: boolean;
    onSetMinutes?: (mins: number) => void;
    onPreviewMinutes?: (mins: number | null) => void;
  }

  let { snap, countdown = true, editable = false, onSetMinutes, onPreviewMinutes }: Props = $props();

  const CIRCUMFERENCE = 691.15; // 2π × 110 ≈ 691.15
  const R = 110;
  const CX = 115;
  const CY = 115;
  const MAX_KNOB_MINS = 60;

  const dashOffset = tweened(0, { duration: 450, easing: cubicOut });

  let svgEl = $state<SVGSVGElement | undefined>(undefined);
  let dragging = $state(false);
  let dragMins = $state<number | null>(null);

  let currentMins = $derived(dragMins ?? Math.max(1, Math.round(snap.total_secs / 60)));
  let ringColor = $derived(
    snap.round_type === 'short-break' ? 'var(--color-short-round, #4ec98b)' : 'var(--color-focus-round)'
  );

  // Knob position around the dial (1..60 mins mapped around 360 deg when idle).
  let knobAngleRad = $derived.by(() => {
    const ratio = snap.is_running || snap.elapsed_secs > 0
      ? Math.max(0, (snap.total_secs - snap.elapsed_secs) / snap.total_secs)
      : Math.min(1, currentMins / MAX_KNOB_MINS);
    return ratio * Math.PI * 2 - Math.PI / 2;
  });

  let knobX = $derived(CX + R * Math.cos(knobAngleRad));
  let knobY = $derived(CY + R * Math.sin(knobAngleRad));

  $effect(() => {
    if (snap.is_running || snap.elapsed_secs > 0) {
      const progress = snap.total_secs > 0 ? snap.elapsed_secs / snap.total_secs : 0;
      const target = countdown ? CIRCUMFERENCE * progress : CIRCUMFERENCE * (1 - progress);
      dashOffset.set(target, { duration: dragging ? 0 : 450 });
    } else {
      // When idle at start, show arc length proportional to selected minutes (up to 60m = full circle)
      const ratio = Math.min(1, currentMins / MAX_KNOB_MINS);
      dashOffset.set(CIRCUMFERENCE * (1 - ratio), { duration: dragging ? 0 : 300 });
    }
  });

  function computeMinsFromPointer(clientX: number, clientY: number): number | null {
    if (!svgEl || !editable) return null;
    const rect = svgEl.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    let angle = Math.atan2(clientY - cy, clientX - cx) + Math.PI / 2;
    if (angle < 0) angle += Math.PI * 2;
    const frac = angle / (Math.PI * 2);
    return Math.max(1, Math.min(MAX_KNOB_MINS, Math.round(frac * MAX_KNOB_MINS) || 1));
  }

  function onPointerDown(e: PointerEvent) {
    if (!editable || !onSetMinutes) return;
    dragging = true;
    (e.currentTarget as Element).setPointerCapture(e.pointerId);
    const mins = computeMinsFromPointer(e.clientX, e.clientY);
    if (mins !== null) {
      dragMins = mins;
      onPreviewMinutes?.(mins);
    }
  }

  function onPointerMove(e: PointerEvent) {
    if (!dragging) return;
    const mins = computeMinsFromPointer(e.clientX, e.clientY);
    if (mins !== null && mins !== dragMins) {
      dragMins = mins;
      onPreviewMinutes?.(mins);
    }
  }

  function onPointerUp() {
    if (!dragging) return;
    dragging = false;
    const committed = dragMins;
    dragMins = null;
    onPreviewMinutes?.(null);
    if (committed !== null && onSetMinutes) {
      const savedMins = Math.max(1, Math.round(snap.total_secs / 60));
      if (committed !== savedMins) {
        onSetMinutes(committed);
      }
    }
  }

  function onWheel(e: WheelEvent) {
    if (!editable || !onSetMinutes) return;
    e.preventDefault();
    const delta = e.deltaY < 0 ? 1 : -1;
    const next = Math.max(1, Math.min(180, currentMins + delta));
    if (next !== currentMins) onSetMinutes(next);
  }
</script>

<!-- svelte-ignore a11y_no_static_element_interactions -->
<svg
  bind:this={svgEl}
  class="dial"
  class:editable={editable}
  viewBox="0 0 230 230"
  onwheel={onWheel}
>
  <!-- Background track -->
  <path
    class="track"
    d="M115,5c60.8,0,110,49.2,110,110s-49.2,110-110,110S5,175.8,5,115S54.2,5,115,5"
    fill="none"
    stroke="var(--color-background-light)"
    stroke-width="2"
  />
  <!-- Progress arc -->
  <path
    class="progress"
    d="M115,5c60.8,0,110,49.2,110,110s-49.2,110-110,110S5,175.8,5,115S54.2,5,115,5"
    fill="none"
    stroke={ringColor}
    stroke-width="10"
    stroke-linecap="round"
    stroke-dasharray={CIRCUMFERENCE}
    stroke-dashoffset={$dashOffset}
  />

  <!-- Invisible wider ring hit-area + rotary knob handle when editable -->
  {#if editable}
    <circle
      cx={CX}
      cy={CY}
      r={R}
      fill="none"
      stroke="transparent"
      stroke-width="26"
      class="ring-hit"
      onpointerdown={onPointerDown}
      onpointermove={onPointerMove}
      onpointerup={onPointerUp}
      onpointercancel={onPointerUp}
    />
    <circle
      cx={knobX}
      cy={knobY}
      r="7"
      fill="var(--color-foreground)"
      stroke={ringColor}
      stroke-width="3"
      class="knob-handle"
      onpointerdown={onPointerDown}
      onpointermove={onPointerMove}
      onpointerup={onPointerUp}
      onpointercancel={onPointerUp}
    />
  {/if}
</svg>

<style>
  .dial {
    width: 220px;
    height: 220px;
    display: block;
    overflow: visible;
  }

  .ring-hit,
  .knob-handle {
    cursor: grab;
  }

  .ring-hit:active,
  .knob-handle:active {
    cursor: grabbing;
  }

  .knob-handle {
    transition: transform 0.12s ease;
    transform-origin: center;
    transform-box: fill-box;
  }

  .knob-handle:hover {
    transform: scale(1.2);
  }
</style>
