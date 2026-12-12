<script lang="ts">
  import '../../app.css';
  import { onMount } from 'svelte';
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
  import { resolveThemeName } from '$lib/utils/theme';
  import { setLocale } from '$lib/locale.svelte.js';

  import SettingsTitlebar from '$lib/components/settings/SettingsTitlebar.svelte';
  import AppearanceSection from '$lib/components/settings/sections/AppearanceSection.svelte';
  import AiSuperviseSection from '$lib/components/settings/sections/AiSuperviseSection.svelte';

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
      const activeTheme = themes.find((t) => t.name === resolveThemeName(s, osDark)) ?? themes[0];
      if (activeTheme) applyTheme(activeTheme);
      await windowShow();
    })();

    return () => {
      disposed = true;
      for (const fn of cleanups) fn();
    };
  });
</script>

<div class="window">
  <SettingsTitlebar />
  <main class="content">
    <AppearanceSection />
    <AiSuperviseSection />
  </main>
</div>

<style>
  .window {
    width: 100%;
    height: 100%;
    display: flex;
    flex-direction: column;
    overflow: hidden;
    border: 1px solid var(--color-separator);
    background: var(--color-background);
    animation: app-fade-in 0.2s ease both;
  }

  .content {
    flex: 1;
    overflow-y: auto;
    min-width: 0;
    padding-bottom: 16px;
  }
</style>
