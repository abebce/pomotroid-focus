<script lang="ts">
  import { onMount } from 'svelte';
  import { settings } from '$lib/stores/settings';
  import { getSettings, setAiSettings, aiTestConnection } from '$lib/ipc';

  let apiBaseUrl = $state('');
  let apiModel = $state('');
  let apiKey = $state('');
  let intervalSecs = $state(30);

  let showKey = $state(false);
  let testing = $state(false);
  let testResult = $state<{ ok: boolean; message: string } | null>(null);
  let lastSaved = { url: '', model: '', key: '', interval: 30 };

  onMount(() => {
    (async () => {
      try {
        const s = await getSettings();
        apiBaseUrl = s.ai_api_base_url ?? '';
        apiModel = s.ai_model ?? '';
        apiKey = s.ai_api_key ?? '';
        intervalSecs = s.ai_interval_secs ?? 30;
      } catch {
        apiBaseUrl = $settings.ai_api_base_url ?? '';
        apiModel = $settings.ai_model ?? '';
        apiKey = $settings.ai_api_key ?? '';
        intervalSecs = $settings.ai_interval_secs ?? 30;
      }
      lastSaved = {
        url: apiBaseUrl.trim(),
        model: apiModel.trim(),
        key: apiKey.trim(),
        interval: intervalSecs,
      };
    })();

    const onBeforeUnload = () => {
      persistAll();
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => {
      window.removeEventListener('beforeunload', onBeforeUnload);
      persistAll();
    };
  });

  async function persistAll() {
    const cleanUrl = apiBaseUrl.trim();
    const cleanModel = apiModel.trim();
    const cleanKey = apiKey.trim();
    if (
      cleanUrl === lastSaved.url &&
      cleanModel === lastSaved.model &&
      cleanKey === lastSaved.key &&
      intervalSecs === lastSaved.interval
    ) {
      return;
    }
    lastSaved = { url: cleanUrl, model: cleanModel, key: cleanKey, interval: intervalSecs };
    const updated = await setAiSettings({
      ai_api_base_url: cleanUrl,
      ai_model: cleanModel,
      ai_api_key: cleanKey,
      ai_interval_secs: intervalSecs,
    });
    settings.set(updated);
  }

  async function selectInterval(secs: number) {
    intervalSecs = secs;
    await persistAll();
  }

  async function handleTest() {
    testing = true;
    testResult = null;
    try {
      await persistAll();
      testResult = await aiTestConnection({
        apiBaseUrl: apiBaseUrl.trim(),
        apiKey: apiKey.trim(),
        model: apiModel.trim(),
      });
    } catch (e) {
      testResult = { ok: false, message: String(e) };
    } finally {
      testing = false;
    }
  }
</script>

<div class="section">
  <div class="divider"></div>
  <div class="group-label">AI 监督（摄像头 + 屏幕识别）</div>
  <p class="desc">
    自行填入任意 OpenAI 兼容的视觉模型接口、模型名与 API Key（支持鼠标右键粘贴，失焦或点下方按钮自动保存）。
  </p>

  <label class="field">
    <span class="field-label">API 地址（Base URL）</span>
    <input
      type="text"
      class="input"
      bind:value={apiBaseUrl}
      placeholder="例如 https://api.siliconflow.cn/v1"
      onblur={persistAll}
    />
  </label>

  <label class="field">
    <span class="field-label">视觉模型名称</span>
    <input
      type="text"
      class="input"
      bind:value={apiModel}
      placeholder="例如 Qwen/Qwen3-VL-8B-Instruct"
      onblur={persistAll}
    />
  </label>

  <label class="field">
    <span class="field-label">API Key</span>
    <div class="key-row">
      <input
        type={showKey ? 'text' : 'password'}
        class="input"
        bind:value={apiKey}
        placeholder="填入你的 API Key"
        onblur={persistAll}
      />
      <button class="eye-btn" type="button" onclick={() => (showKey = !showKey)}>
        {showKey ? '隐藏' : '显示'}
      </button>
    </div>
  </label>

  <div class="row-between">
    <span class="field-label">抽检频率</span>
    <div class="freq-group">
      {#each [30, 60] as secs}
        <button
          class="freq-btn"
          class:active={intervalSecs === secs}
          onclick={() => selectInterval(secs)}
        >
          每 {secs} 秒{secs === 30 ? '（推荐）' : ''}
        </button>
      {/each}
    </div>
  </div>

  <div class="actions-row">
    <button class="test-btn" onclick={handleTest} disabled={testing}>
      {testing ? '测试中...' : '保存并测试连接'}
    </button>
    {#if testResult}
      <span class="test-msg" class:ok={testResult.ok} class:err={!testResult.ok}>
        {testResult.message}
      </span>
    {/if}
  </div>
</div>

<style>
  .section {
    padding: 0 22px 12px;
    display: flex;
    flex-direction: column;
    gap: 10px;
  }

  .divider {
    height: 1px;
    background: var(--color-separator);
    margin: 4px 0 8px;
  }

  .group-label {
    font-size: 0.72rem;
    font-weight: 600;
    letter-spacing: 0.06em;
    text-transform: uppercase;
    color: var(--color-foreground-darker);
  }

  .desc {
    margin: 0;
    font-size: 0.74rem;
    line-height: 1.5;
    color: var(--color-foreground-darker);
    opacity: 0.85;
  }

  .freq-btn {
    background: color-mix(in oklch, var(--color-foreground) 6%, transparent);
    border: 1px solid var(--color-separator);
    border-radius: 6px;
    padding: 4px 10px;
    font-size: 0.74rem;
    color: var(--color-foreground-darker);
    cursor: pointer;
    font-family: inherit;
    transition: all var(--transition-default);
  }

  .freq-btn:hover {
    color: var(--color-foreground);
    border-color: var(--color-foreground-darker);
  }

  .freq-btn.active {
    color: var(--color-focus-round);
    border-color: color-mix(in oklch, var(--color-focus-round) 60%, transparent);
    background: color-mix(in oklch, var(--color-focus-round) 12%, transparent);
    font-weight: 600;
  }

  .field {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }

  .field-label {
    font-size: 0.74rem;
    color: var(--color-foreground-darker);
  }

  .input {
    width: 100%;
    box-sizing: border-box;
    background: color-mix(in oklch, var(--color-foreground) 5%, transparent);
    border: 1px solid var(--color-separator);
    border-radius: 6px;
    padding: 7px 10px;
    font-size: 0.78rem;
    color: var(--color-foreground);
    font-family: 'Mona Sans Mono', monospace;
    outline: none;
  }

  .input:focus {
    border-color: var(--color-focus-round);
  }

  .key-row {
    display: flex;
    gap: 6px;
  }

  .eye-btn {
    flex-shrink: 0;
    background: color-mix(in oklch, var(--color-foreground) 6%, transparent);
    border: 1px solid var(--color-separator);
    border-radius: 6px;
    padding: 0 10px;
    font-size: 0.74rem;
    color: var(--color-foreground-darker);
    cursor: pointer;
    font-family: inherit;
  }

  .eye-btn:hover {
    color: var(--color-foreground);
  }

  .row-between {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    margin-top: 2px;
  }

  .freq-group {
    display: flex;
    gap: 6px;
  }

  .actions-row {
    display: flex;
    align-items: center;
    gap: 10px;
    margin-top: 4px;
  }

  .test-btn {
    flex-shrink: 0;
    background: var(--color-focus-round);
    color: var(--color-background);
    border: none;
    border-radius: 6px;
    padding: 6px 14px;
    font-size: 0.78rem;
    font-weight: 600;
    cursor: pointer;
    font-family: inherit;
  }

  .test-btn:disabled {
    opacity: 0.6;
    cursor: default;
  }

  .test-msg {
    font-size: 0.74rem;
    line-height: 1.35;
  }

  .test-msg.ok {
    color: var(--color-short-round, #4ec98b);
  }

  .test-msg.err {
    color: var(--color-focus-round);
  }
</style>
