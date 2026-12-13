<script lang="ts">
  // In-pane zero-flash Settings overlay (Appearance + AI Supervision config) inside the left drawer.
  import { fly } from 'svelte/transition';
  import { cubicOut } from 'svelte/easing';
  import { leftPanelMode } from '$lib/stores/ui';
  import AppearanceSection from '$lib/components/settings/sections/AppearanceSection.svelte';
  import AiSuperviseSection from '$lib/components/settings/sections/AiSuperviseSection.svelte';
</script>

<div
  class="settings-overlay"
  in:fly={{ y: 12, duration: 200, easing: cubicOut }}
  out:fly={{ y: 10, duration: 150, easing: cubicOut }}
>
  <div class="top-bar">
    <span class="title">外观与 AI 设置</span>
    <button
      class="btn-back"
      onclick={() => leftPanelMode.set('clock')}
      aria-label="返回系统时间"
      title="返回系统时间"
    >
      <svg width="11" height="11" viewBox="0 0 12 12">
        <line x1="1" y1="1" x2="11" y2="11" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" />
        <line x1="11" y1="1" x2="1" y2="11" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" />
      </svg>
    </button>
  </div>

  <div class="scroll-body">
    <AppearanceSection />
    <AiSuperviseSection />
  </div>
</div>

<style>
  .settings-overlay {
    position: absolute;
    inset: 0;
    background: var(--color-background);
    display: flex;
    flex-direction: column;
    overflow: hidden;
    z-index: 12;
  }

  .top-bar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 8px 12px 8px 18px;
    border-bottom: 1px solid var(--color-separator);
    flex-shrink: 0;
  }

  .title {
    font-size: 0.8rem;
    font-weight: 600;
    letter-spacing: 0.04em;
    color: var(--color-foreground);
  }

  .btn-back {
    background: none;
    border: none;
    cursor: pointer;
    color: var(--color-foreground-darker);
    width: 24px;
    height: 24px;
    border-radius: 4px;
    display: flex;
    align-items: center;
    justify-content: center;
    transition: color 0.15s, background 0.15s;
  }

  .btn-back:hover {
    color: var(--color-foreground);
    background: var(--color-hover);
  }

  .scroll-body {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    padding-bottom: 16px;
  }
</style>
