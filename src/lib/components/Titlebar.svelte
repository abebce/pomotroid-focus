<script lang="ts">
  // Modular titlebar supporting 'left' drawer header (Appearance / Schedule / Stats)
  // and 'right' main timer header (Expand-Collapse / Floating Orb / Pin / Window Controls).
  import { onMount } from 'svelte';
  import {
    windowMinimize,
    windowClose,
    windowToggleAlwaysOnTop,
    windowGetAlwaysOnTop,
    windowEnterOrb,
  } from '$lib/ipc';
  import { isMac } from '$lib/utils/platform';
  import { leftPanelMode, drawerOpen, toggleDrawer, toggleLeftPanel } from '$lib/stores/ui';
  import { settings } from '$lib/stores/settings';
  import Tooltip from './Tooltip.svelte';
  import * as m from '$paraglide/messages.js';

  interface Props {
    side: 'left' | 'right';
  }

  let { side }: Props = $props();

  let pinned = $state(true);
  let suppressTitlebarHover = $state(false);

  $effect(() => {
    pinned = $settings.always_on_top;
  });

  function blurTitlebarControl() {
    const active = document.activeElement;
    if (active instanceof HTMLElement && active.closest('.titlebar')) active.blur();
  }

  function suppressRestoredTitlebarState() {
    suppressTitlebarHover = true;
    blurTitlebarControl();
  }

  onMount(() => {
    if (side !== 'right') return;
    windowGetAlwaysOnTop().then((v) => {
      if (typeof v === 'boolean') pinned = v;
    });
    const clearRestoredTitlebarFocus = () => {
      if (suppressTitlebarHover) requestAnimationFrame(blurTitlebarControl);
    };
    const clearSuppressedTitlebarHover = () => {
      suppressTitlebarHover = false;
    };
    window.addEventListener('focus', clearRestoredTitlebarFocus);
    document.addEventListener('pointermove', clearSuppressedTitlebarHover);
    return () => {
      window.removeEventListener('focus', clearRestoredTitlebarFocus);
      document.removeEventListener('pointermove', clearSuppressedTitlebarHover);
    };
  });

  function handleToggleExpand() {
    toggleDrawer();
  }

  async function handleEnterOrb() {
    suppressRestoredTitlebarState();
    await windowEnterOrb();
  }

  async function togglePin() {
    const next = await windowToggleAlwaysOnTop();
    if (typeof next === 'boolean') pinned = next;
  }

  async function minimize() {
    suppressRestoredTitlebarState();
    await windowMinimize();
  }

  async function close() {
    suppressRestoredTitlebarState();
    await windowClose();
  }
</script>

{#if side === 'left'}
  <nav class="titlebar left-bar">
    <div class="left-actions">
      <Tooltip text={m.nav_appearance()}>
        <button
          class="btn-icon"
          class:active={$leftPanelMode === 'settings'}
          onclick={() => toggleLeftPanel('settings')}
          aria-label="Appearance"
        >
          <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
            <line x1="2" y1="4" x2="14" y2="4" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" />
            <circle cx="5" cy="4" r="1.8" fill="var(--color-background)" stroke="currentColor" stroke-width="1.3" />
            <line x1="2" y1="8" x2="14" y2="8" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" />
            <circle cx="11" cy="8" r="1.8" fill="var(--color-background)" stroke="currentColor" stroke-width="1.3" />
            <line x1="2" y1="12" x2="14" y2="12" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" />
            <circle cx="7" cy="12" r="1.8" fill="var(--color-background)" stroke="currentColor" stroke-width="1.3" />
          </svg>
        </button>
      </Tooltip>

      <Tooltip text="24小时日程时间表">
        <button
          class="btn-icon"
          class:active={$leftPanelMode === 'schedule'}
          onclick={() => toggleLeftPanel('schedule')}
          aria-label="Schedule"
        >
          <svg width="15" height="15" viewBox="0 0 16 16" fill="none">
            <rect x="2" y="3" width="12" height="11" rx="1.8" stroke="currentColor" stroke-width="1.3" />
            <line x1="2" y1="6.4" x2="14" y2="6.4" stroke="currentColor" stroke-width="1.2" />
            <line x1="5.2" y1="1.6" x2="5.2" y2="4" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" />
            <line x1="10.8" y1="1.6" x2="10.8" y2="4" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" />
            <line x1="4.8" y1="9.2" x2="11.2" y2="9.2" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" />
            <line x1="4.8" y1="11.6" x2="8.8" y2="11.6" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" />
          </svg>
        </button>
      </Tooltip>

      <Tooltip text={m.tooltip_statistics()}>
        <button
          class="btn-icon"
          class:active={$leftPanelMode === 'stats'}
          onclick={() => toggleLeftPanel('stats')}
          aria-label="Statistics"
        >
          <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
            <rect x="2" y="9" width="3" height="5" rx="0.5" fill="currentColor" opacity="0.6" />
            <rect x="6.5" y="5" width="3" height="9" rx="0.5" fill="currentColor" opacity="0.8" />
            <rect x="11" y="2" width="3" height="12" rx="0.5" fill="currentColor" />
          </svg>
        </button>
      </Tooltip>
    </div>
  </nav>
{:else}
  <nav class="titlebar right-bar" class:suppress-hover={suppressTitlebarHover}>
    <div class="right-left-slot">
      <Tooltip text={$drawerOpen ? '收起左侧面板' : '展开时间与日程面板'}>
        <button
          class="btn-icon expand-btn"
          class:active={$drawerOpen}
          onclick={handleToggleExpand}
          aria-label={$drawerOpen ? '收起左侧面板' : '展开时间与日程面板'}
          aria-pressed={$drawerOpen}
        >
          <svg width="15" height="15" viewBox="0 0 16 16" fill="none">
            <rect x="1.75" y="2.5" width="12.5" height="11" rx="2" stroke="currentColor" stroke-width="1.25" />
            <line x1="6.2" y1="2.5" x2="6.2" y2="13.5" stroke="currentColor" stroke-width="1.2" />
            {#if $drawerOpen}
              <polyline
                points="9.4,5.7 11.7,8 9.4,10.3"
                stroke="currentColor"
                stroke-width="1.35"
                stroke-linecap="round"
                stroke-linejoin="round"
              />
            {:else}
              <polyline
                points="11.3,5.7 9,8 11.3,10.3"
                stroke="currentColor"
                stroke-width="1.35"
                stroke-linecap="round"
                stroke-linejoin="round"
              />
            {/if}
          </svg>
        </button>
      </Tooltip>
    </div>

    <div class="controls">
      <Tooltip text="缩为悬浮球">
        <button class="btn-icon orb-btn" onclick={handleEnterOrb} aria-label="缩为悬浮球">
          <svg width="15" height="15" viewBox="0 0 16 16" fill="none">
            <path
              d="M2.2 6.8V4.2C2.2 3.1 3.1 2.2 4.2 2.2H11.8C12.9 2.2 13.8 3.1 13.8 4.2V6.4"
              stroke="currentColor"
              stroke-width="1.25"
              stroke-linecap="round"
            />
            <path
              d="M2.2 9.8V11.8C2.2 12.9 3.1 13.8 4.2 13.8H6.4"
              stroke="currentColor"
              stroke-width="1.25"
              stroke-linecap="round"
            />
            <path
              d="M5.2 5.2L7.7 7.7M7.7 7.7V5.6M7.7 7.7H5.6"
              stroke="currentColor"
              stroke-width="1.2"
              stroke-linecap="round"
              stroke-linejoin="round"
              opacity="0.82"
            />
            <circle cx="11.3" cy="11.3" r="2.8" fill="currentColor" opacity="0.92" />
          </svg>
        </button>
      </Tooltip>

      <Tooltip text={pinned ? '取消置顶' : '始终置顶'}>
        <button
          class="btn-icon pin-btn"
          class:active={pinned}
          onclick={togglePin}
          aria-label={pinned ? '取消置顶' : '始终置顶'}
          aria-pressed={pinned}
        >
          <svg width="14" height="14" viewBox="0 0 16 16" fill="none">
            <path
              d="M9.6 2.4L13.6 6.4L12.1 7.9L10.9 7.3L8.3 9.9L8.9 11.4L7.7 12.6L5.5 10.4L2.4 13.5L5.5 10.4L3.3 8.2L4.5 7L6 7.6L8.6 5L8 3.8L9.6 2.4Z"
              fill={pinned ? 'currentColor' : 'none'}
              stroke="currentColor"
              stroke-width="1.25"
              stroke-linecap="round"
              stroke-linejoin="round"
            />
          </svg>
        </button>
      </Tooltip>

      {#if !isMac}
        <button class="btn-icon" onclick={minimize} aria-label="Minimize">
          <svg width="12" height="12" viewBox="0 0 12 12">
            <line x1="1" y1="6" x2="11" y2="6" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" />
          </svg>
        </button>
        <button class="btn-icon close" onclick={close} aria-label="Close">
          <svg width="12" height="12" viewBox="0 0 12 12">
            <line x1="1" y1="1" x2="11" y2="11" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" />
            <line x1="11" y1="1" x2="1" y2="11" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" />
          </svg>
        </button>
      {/if}
    </div>
  </nav>
{/if}

<style>
  .titlebar {
    height: 40px;
    width: 100%;
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 0 8px;
    position: relative;
    flex-shrink: 0;
    -webkit-app-region: drag;
  }

  .left-actions,
  .right-left-slot,
  .controls {
    display: flex;
    align-items: center;
    gap: 4px;
    -webkit-app-region: no-drag;
  }

  .btn-icon {
    -webkit-app-region: no-drag;
    background: none;
    border: none;
    cursor: pointer;
    color: var(--color-foreground-darker, var(--color-foreground));
    display: flex;
    align-items: center;
    justify-content: center;
    width: 28px;
    height: 28px;
    border-radius: 5px;
    transition:
      color 0.15s,
      background 0.15s;
  }

  .btn-icon.active {
    color: var(--color-accent);
    background: color-mix(in oklch, var(--color-accent) 16%, transparent);
  }

  .btn-icon:focus {
    outline: none;
  }

  .btn-icon:focus-visible {
    outline: 2px solid color-mix(in oklch, var(--color-foreground) 45%, transparent);
    outline-offset: 2px;
  }

  .titlebar:not(.suppress-hover) .btn-icon:hover {
    color: var(--color-foreground);
    background: var(--color-hover);
  }

  .titlebar:not(.suppress-hover) .btn-icon.close:hover {
    color: var(--color-background);
    background: var(--color-focus-round);
  }
</style>
