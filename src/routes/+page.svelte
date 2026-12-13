<script lang="ts">
  import '../app.css';
  import { onMount } from 'svelte';
  import Titlebar from '$lib/components/Titlebar.svelte';
  import SystemClock from '$lib/components/SystemClock.svelte';
  import DailySchedulePanel from '$lib/components/DailySchedulePanel.svelte';
  import LeftStatsOverlay from '$lib/components/LeftStatsOverlay.svelte';
  import LeftSettingsOverlay from '$lib/components/LeftSettingsOverlay.svelte';
  import Timer from '$lib/components/Timer.svelte';
  import {
    getSettings,
    getThemes,
    windowGetExpanded,
    windowIsMaximized,
    onSettingsChanged,
    onThemesChanged,
    onWindowExpanded,
    onWindowResized,
    onUiOpenPanel,
    windowShow,
    type UnlistenFn,
  } from '$lib/ipc';
  import { settings } from '$lib/stores/settings';
  import { applyTheme } from '$lib/stores/theme';
  import {
    leftPanelMode,
    drawerOpen,
    syncInitialDrawer,
    openLeftPanel,
    type LeftPanelMode,
  } from '$lib/stores/ui';
  import { resolveThemeName } from '$lib/utils/theme';
  import { setLocale } from '$lib/locale.svelte.js';

  const PANE_BASE_W = 390;
  const BASE_H = 490;
  const TITLEBAR_H = 40;

  let uiScale = $state(1.0);
  let maximized = $state(false);

  $effect(() => {
    function update() {
      // Fixed 860px canvas means paneW stays 430px rock-solid across expand & collapse!
      const paneW = window.innerWidth / 2;
      const h = window.innerHeight;
      uiScale = Math.max(
        0.55,
        Math.min(paneW / PANE_BASE_W, (h - TITLEBAR_H) / (BASE_H - TITLEBAR_H), 2.5)
      );
    }
    update();
    window.addEventListener('resize', update);
    return () => window.removeEventListener('resize', update);
  });

  onMount(() => {
    let disposed = false;
    document.documentElement.style.backgroundColor = 'transparent';
    document.body.style.backgroundColor = 'transparent';

    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const mqListener = async (e: MediaQueryListEvent) => {
      if (disposed || $settings.theme_mode !== 'auto') return;
      const allThemes = await getThemes();
      if (disposed) return;
      const t = allThemes.find((th) => th.name === resolveThemeName($settings, e.matches));
      if (t) applyTheme(t);
    };
    mq.addEventListener('change', mqListener);

    const cleanups: UnlistenFn[] = [
      () => mq.removeEventListener('change', mqListener),
      onWindowResized(async () => {
        maximized = await windowIsMaximized();
      }),
      onWindowExpanded(({ expanded }) => {
        syncInitialDrawer(Boolean(expanded));
      }),
      onUiOpenPanel(({ mode }) => {
        const valid: LeftPanelMode[] = ['clock', 'schedule', 'stats', 'settings'];
        if (valid.includes(mode as LeftPanelMode)) {
          openLeftPanel(mode as LeftPanelMode);
        }
      }),
      onSettingsChanged(async (updated) => {
        const prevMode = $settings.theme_mode;
        const prevLight = $settings.theme_light;
        const prevDark = $settings.theme_dark;
        const prevLanguage = $settings.language;
        settings.set(updated);
        if (updated.language !== prevLanguage) {
          setLocale(updated.language);
        }
        if (
          updated.theme_mode !== prevMode ||
          updated.theme_light !== prevLight ||
          updated.theme_dark !== prevDark
        ) {
          const allThemes = await getThemes();
          if (disposed) return;
          const dark = window.matchMedia('(prefers-color-scheme: dark)').matches;
          const t = allThemes.find((th) => th.name === resolveThemeName(updated, dark));
          if (t) applyTheme(t);
        }
      }),
      onThemesChanged((updated) => {
        const dark = window.matchMedia('(prefers-color-scheme: dark)').matches;
        const current =
          updated.find((t) => t.name === resolveThemeName($settings, dark)) ?? updated[0];
        if (current) applyTheme(current);
      }),
    ];

    (async () => {
      const [s, expanded, isMax] = await Promise.all([
        getSettings(),
        windowGetExpanded(),
        windowIsMaximized(),
      ]);
      if (disposed) return;
      settings.set(s);
      maximized = isMax;
      syncInitialDrawer(Boolean(expanded));
      setLocale(s.language);

      const themes = await getThemes();
      if (disposed) return;
      const osDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
      const active = themes.find((t) => t.name === resolveThemeName(s, osDark)) ?? themes[0];
      if (active) applyTheme(active);
      await windowShow();
    })();

    return () => {
      disposed = true;
      for (const fn of cleanups) fn();
    };
  });
</script>

<div class="window-shell" class:maximized>
  <!-- Left drawer stays mounted inside the fixed transparent canvas: 0 setBounds, 0 swapchain flash! -->
  <div class="left-mask" aria-hidden={!$drawerOpen}>
    <div class="left-drawer" class:open={$drawerOpen}>
      <Titlebar side="left" />
      <div class="pane-body">
        <SystemClock {uiScale} />
        {#if $leftPanelMode === 'schedule'}
          <DailySchedulePanel />
        {:else if $leftPanelMode === 'stats'}
          <LeftStatsOverlay />
        {:else if $leftPanelMode === 'settings'}
          <LeftSettingsOverlay />
        {/if}
      </div>
    </div>
  </div>

  <!-- Right main timer card (always 50% width = 430px, never resizes or flickers) -->
  <div class="right-card" class:fused={$drawerOpen}>
    <Titlebar side="right" />
    <div class="pane-body">
      <Timer isCompact={!$drawerOpen} {uiScale} />
    </div>
  </div>
</div>

<style>
  :global(html),
  :global(body) {
    background: transparent !important;
  }

  .window-shell {
    width: 100%;
    height: 100%;
    display: flex;
    flex-direction: row;
    background: transparent;
    overflow: hidden;
  }

  .left-mask {
    flex: 1;
    min-width: 0;
    height: 100%;
    overflow: hidden;
    position: relative;
    pointer-events: none;
  }

  .left-drawer {
    width: 100%;
    height: 100%;
    display: flex;
    flex-direction: column;
    background: var(--color-background);
    border: 1px solid color-mix(in oklch, var(--color-foreground) 13%, transparent);
    border-right: none;
    border-radius: 12px 0 0 12px;
    overflow: hidden;
    pointer-events: none;
    will-change: transform, opacity;
    transform: translate3d(100%, 0, 0);
    opacity: 0;
    transition:
      transform 0.3s cubic-bezier(0.22, 1, 0.36, 1),
      opacity 0.24s ease,
      background-color 0.24s ease;
  }

  .left-drawer.open {
    transform: translate3d(0, 0, 0);
    opacity: 1;
    pointer-events: auto;
  }

  .right-card {
    flex: 1;
    min-width: 0;
    height: 100%;
    display: flex;
    flex-direction: column;
    background: var(--color-background);
    border: 1px solid color-mix(in oklch, var(--color-foreground) 13%, transparent);
    border-radius: 12px;
    overflow: hidden;
    position: relative;
    z-index: 2;
    transition:
      border-radius 0.26s cubic-bezier(0.22, 1, 0.36, 1),
      background-color 0.24s ease;
  }

  .right-card.fused {
    border-radius: 0 12px 12px 0;
    border-left: 1px solid var(--color-separator);
  }

  .window-shell.maximized .left-drawer,
  .window-shell.maximized .right-card {
    border-radius: 0;
  }

  .pane-body {
    flex: 1;
    min-height: 0;
    position: relative;
    display: flex;
    align-items: center;
    justify-content: center;
    overflow: hidden;
  }
</style>
