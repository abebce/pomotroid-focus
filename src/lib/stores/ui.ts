import { writable, get } from 'svelte/store';
import { windowPrepareExpand, windowCommitCollapse } from '$lib/ipc';

export type LeftPanelMode = 'clock' | 'schedule' | 'stats' | 'settings';

export const leftPanelMode = writable<LeftPanelMode>('clock');
export const drawerOpen = writable<boolean>(false);

let transitionSeq = 0;
let collapseTimer: ReturnType<typeof setTimeout> | null = null;

export function syncInitialDrawer(expanded: boolean): void {
  transitionSeq += 1;
  if (collapseTimer) {
    clearTimeout(collapseTimer);
    collapseTimer = null;
  }
  drawerOpen.set(expanded);
}

export async function expandDrawer(): Promise<void> {
  if (get(drawerOpen)) return;
  transitionSeq += 1;
  if (collapseTimer) {
    clearTimeout(collapseTimer);
    collapseTimer = null;
  }
  drawerOpen.set(true);
  await windowPrepareExpand();
}

export function collapseDrawer(): void {
  if (!get(drawerOpen)) return;
  const seq = ++transitionSeq;
  if (collapseTimer) {
    clearTimeout(collapseTimer);
    collapseTimer = null;
  }
  drawerOpen.set(false);
  // Enable left-half mouse pass-through right after the 300ms GPU slide finishes
  collapseTimer = setTimeout(() => {
    collapseTimer = null;
    if (seq !== transitionSeq) return;
    windowCommitCollapse().catch(() => {});
  }, 310);
}

export async function toggleDrawer(): Promise<void> {
  if (get(drawerOpen)) {
    collapseDrawer();
  } else {
    await expandDrawer();
  }
}

export async function openLeftPanel(mode: LeftPanelMode): Promise<void> {
  leftPanelMode.set(mode);
  if (!get(drawerOpen)) {
    await expandDrawer();
  }
}

export function toggleLeftPanel(mode: Exclude<LeftPanelMode, 'clock'>): void {
  leftPanelMode.update((cur) => (cur === mode ? 'clock' : mode));
}
