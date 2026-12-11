import { writable } from 'svelte/store';

export type LeftPanelMode = 'clock' | 'stats';

export const leftPanelMode = writable<LeftPanelMode>('clock');

export function toggleLeftStats(): void {
  leftPanelMode.update((mode) => (mode === 'stats' ? 'clock' : 'stats'));
}
