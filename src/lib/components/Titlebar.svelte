<script lang="ts">
  import { onMount } from 'svelte';
  import {
    windowMinimize,
    windowToggleMaximize,
    windowClose,
    windowIsMaximized,
    windowOpenSettings,
    windowToggleAlwaysOnTop,
    windowGetAlwaysOnTop,
    onWindowResized,
  } from '$lib/ipc';
  import { isMac } from '$lib/utils/platform';
  import { leftPanelMode, toggleLeftStats } from '$lib/stores/ui';
  import { settings } from '$lib/stores/settings';
  import Tooltip from './Tooltip.svelte';
  import * as m from '$paraglide/messages.js';

  let maximized = $state(false);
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
    windowIsMaximized().then((v) => {
      maximized = v;
    });
    windowGetAlwaysOnTop().then((v) => {
      if (typeof v === 'boolean') pinned = v;
    });
    const unlisten = onWindowResized(async () => {
      maximized = await windowIsMaximized();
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
      unlisten.then((fn) => fn());
      window.removeEventListener('focus', clearRestoredTitlebarFocus);
      document.removeEventListener('pointermove', clearSuppressedTitlebarHover);
    };
  });

  async function openSettings() {
    await windowOpenSettings();
  }

  function openStats() {
    toggleLeftStats();
  }

  async function togglePin() {
    const next = await windowToggleAlwaysOnTop();
    if (typeof next === 'boolean') pinned = next;
  }

  async function minimize() {
    suppressRestoredTitlebarState();
    await windowMinimize();
  }

  function toggleMaximize() {
    windowToggleMaximize();
  }

  async function close() {
    suppressRestoredTitlebarState();
    await windowClose();
  }
</script>

{#snippet settingsBtn()}
  <Tooltip text={m.nav_appearance()}>
    <button class="btn-icon" onclick={openSettings} aria-label="Appearance">
      <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
        <line
          x1="2"
          y1="4"
          x2="14"
          y2="4"
          stroke="currentColor"
          stroke-width="1.3"
          stroke-linecap="round"
        />
        <circle
          cx="5"
          cy="4"
          r="1.8"
          fill="var(--color-background)"
          stroke="currentColor"
          stroke-width="1.3"
        />
        <line
          x1="2"
          y1="8"
          x2="14"
          y2="8"
          stroke="currentColor"
          stroke-width="1.3"
          stroke-linecap="round"
        />
        <circle
          cx="11"
          cy="8"
          r="1.8"
          fill="var(--color-background)"
          stroke="currentColor"
          stroke-width="1.3"
        />
        <line
          x1="2"
          y1="12"
          x2="14"
          y2="12"
          stroke="currentColor"
          stroke-width="1.3"
          stroke-linecap="round"
        />
        <circle
          cx="7"
          cy="12"
          r="1.8"
          fill="var(--color-background)"
          stroke="currentColor"
          stroke-width="1.3"
        />
      </svg>
    </button>
  </Tooltip>
{/snippet}

{#snippet statsBtn()}
  <Tooltip text={m.tooltip_statistics()}>
    <button
      class="btn-icon"
      class:active={$leftPanelMode === 'stats'}
      onclick={openStats}
      aria-label="Statistics"
    >
      <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
        <rect x="2" y="9" width="3" height="5" rx="0.5" fill="currentColor" opacity="0.6" />
        <rect x="6.5" y="5" width="3" height="9" rx="0.5" fill="currentColor" opacity="0.8" />
        <rect x="11" y="2" width="3" height="12" rx="0.5" fill="currentColor" />
      </svg>
    </button>
  </Tooltip>
{/snippet}

{#snippet pinBtn()}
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
{/snippet}

<nav class="titlebar" class:suppress-hover={suppressTitlebarHover}>
  <div class="left-actions">
    {#if !isMac}
      {@render settingsBtn()}
      {@render statsBtn()}
    {/if}
  </div>

  <div class="controls">
    {#if isMac}
      {@render pinBtn()}
      {@render statsBtn()}
      {@render settingsBtn()}
    {:else}
      {@render pinBtn()}
      <button class="btn-icon" onclick={minimize} aria-label="Minimize">
        <svg width="12" height="12" viewBox="0 0 12 12">
          <line
            x1="1"
            y1="6"
            x2="11"
            y2="6"
            stroke="currentColor"
            stroke-width="1.5"
            stroke-linecap="round"
          />
        </svg>
      </button>
      <button
        class="btn-icon"
        onclick={toggleMaximize}
        aria-label={maximized ? 'Restore' : 'Maximize'}
      >
        {#if maximized}
          <svg width="12" height="12" viewBox="0 0 12 12">
            <rect
              x="3"
              y="1"
              width="8"
              height="8"
              rx="1"
              fill="none"
              stroke="currentColor"
              stroke-width="1.5"
            />
            <path
              d="M1 4 L1 11 L8 11"
              fill="none"
              stroke="currentColor"
              stroke-width="1.5"
              stroke-linecap="round"
              stroke-linejoin="round"
            />
          </svg>
        {:else}
          <svg width="12" height="12" viewBox="0 0 12 12">
            <rect
              x="1"
              y="1"
              width="10"
              height="10"
              rx="1"
              fill="none"
              stroke="currentColor"
              stroke-width="1.5"
            />
          </svg>
        {/if}
      </button>
      <button class="btn-icon close" onclick={close} aria-label="Close">
        <svg width="12" height="12" viewBox="0 0 12 12">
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
    {/if}
  </div>
</nav>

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
  .controls {
    display: flex;
    align-items: center;
    gap: 4px;
    -webkit-app-region: no-drag;
  }

  .controls {
    margin-left: auto;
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
    border-radius: 4px;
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
