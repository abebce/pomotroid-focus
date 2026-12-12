<script lang="ts">
  import '../app.css';
  import { onMount } from 'svelte';
  import Titlebar from '$lib/components/Titlebar.svelte';
  import SystemClock from '$lib/components/SystemClock.svelte';
  import LeftStatsOverlay from '$lib/components/LeftStatsOverlay.svelte';
  import Timer from '$lib/components/Timer.svelte';
  import {
    getSettings,
    getThemes,
    onSettingsChanged,
    onThemesChanged,
    windowShow,
    type UnlistenFn,
  } from '$lib/ipc';
  import { settings } from '$lib/stores/settings';
  import { applyTheme } from '$lib/stores/theme';
  import { leftPanelMode } from '$lib/stores/ui';
  import { resolveThemeName } from '$lib/utils/theme';
  import { setLocale } from '$lib/locale.svelte.js';

  const PANE_BASE_W = 390;
  const BASE_H = 490;
  const TITLEBAR_H = 40;

  let uiScale = $state(1.0);

  $effect(() => {
    function update() {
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
      const s = await getSettings();
      if (disposed) return;
      settings.set(s);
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

<div class="app">
  <Titlebar />
  <main class="dual-main">
    <section class="left-pane">
      <SystemClock {uiScale} />
      {#if $leftPanelMode === 'stats'}
        <LeftStatsOverlay />
      {/if}
    </section>

    <section class="right-pane">
      <Timer isCompact={false} {uiScale} />
    </section>
  </main>
</div>

<style>
  .app {
    width: 100%;
    height: 100%;
    display: flex;
    flex-direction: column;
    overflow: hidden;
    border: 1px solid var(--color-separator);
    animation: app-fade-in 0.3s var(--transition-slow) both;
  }

  .dual-main {
    flex: 1;
    min-height: 0;
    display: grid;
    grid-template-columns: 1.08fr 1fr;
    overflow: hidden;
  }

  .left-pane {
    position: relative;
    display: flex;
    align-items: center;
    justify-content: center;
    border-right: 1px solid var(--color-separator);
    overflow: hidden;
  }

  .right-pane {
    position: relative;
    display: flex;
    align-items: center;
    justify-content: center;
    overflow: hidden;
  }
</style>
