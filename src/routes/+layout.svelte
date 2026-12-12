<script lang="ts">
  import { onMount, type Snippet } from 'svelte';

  let { children }: { children: Snippet } = $props();

  onMount(() => {
    const disableContextMenu = (event: MouseEvent) => {
      // Allow native right-click copy/paste menu inside text inputs and textareas
      if (event.target instanceof HTMLElement && event.target.closest('input, textarea')) {
        return;
      }
      event.preventDefault();
    };

    document.addEventListener('contextmenu', disableContextMenu, { capture: true });

    return () => {
      document.removeEventListener('contextmenu', disableContextMenu, { capture: true });
    };
  });
</script>

{@render children()}
