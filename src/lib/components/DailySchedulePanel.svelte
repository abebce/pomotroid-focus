<script lang="ts">
  // 24-hour visual day-planner inspired by Notion Calendar, Structured & Sunsama:
  // - Multi-day navigation (< Today >) + reusable daily template
  // - Past-time soft veil & live red time pointer
  // - Direct drag-to-move & bottom-edge drag-to-resize (15-min snap) with live duration pill
  // - Completion checkbox with smooth strikethrough, 1-click Start Focus & hover quick-delete
  import { onMount, tick } from 'svelte';
  import { fade, fly, scale } from 'svelte/transition';
  import { cubicOut } from 'svelte/easing';
  import {
    scheduleGetDay,
    scheduleSaveDay,
    scheduleResetToTemplate,
    statsGetDetailed,
    timerStartWithTask,
    onScheduleUpdated,
    onStatsUpdated,
    type UnlistenFn,
  } from '$lib/ipc';
  import { leftPanelMode } from '$lib/stores/ui';
  import type { ScheduleBlock, ScheduleColor, FocusSession } from '$lib/types';

  const HOUR_PX = 48;
  const TOTAL_PX = HOUR_PX * 24;
  const HOURS = Array.from({ length: 24 }, (_, i) => i);
  const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

  const DURATION_CHIPS = [
    { label: '30分', mins: 30 },
    { label: '1小时', mins: 60 },
    { label: '1.5h', mins: 90 },
    { label: '2小时', mins: 120 },
    { label: '3小时', mins: 180 },
  ];

  const COLOR_OPTIONS: { id: ScheduleColor; label: string }[] = [
    { id: 'focus', label: '专注红' },
    { id: 'green', label: '舒缓绿' },
    { id: 'blue', label: '清澈蓝' },
    { id: 'amber', label: '暖光黄' },
    { id: 'muted', label: '日常灰' },
  ];

  const SAMPLE_TEMPLATE: ScheduleBlock[] = [
    { id: 'tpl-1', startMin: 8 * 60 + 30, endMin: 10 * 60 + 30, title: '上午核心学习（高效时段）', color: 'focus', done: false },
    { id: 'tpl-2', startMin: 10 * 60 + 45, endMin: 12 * 60, title: '习题巩固 / 阅读整理', color: 'blue', done: false },
    { id: 'tpl-3', startMin: 12 * 60, endMin: 14 * 60, title: '午饭与午休恢复', color: 'muted', done: false },
    { id: 'tpl-4', startMin: 14 * 60, endMin: 16 * 60 + 30, title: '下午深度专注模块', color: 'focus', done: false },
    { id: 'tpl-5', startMin: 17 * 60, endMin: 18 * 60, title: '运动放松 / 晚餐', color: 'green', done: false },
    { id: 'tpl-6', startMin: 19 * 60 + 30, endMin: 21 * 60 + 30, title: '晚间复盘与查漏补缺', color: 'amber', done: false },
  ];

  function localDateKey(d = new Date()): string {
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }

  function addDays(base: Date, offset: number): Date {
    const d = new Date(base.getFullYear(), base.getMonth(), base.getDate());
    d.setDate(d.getDate() + offset);
    return d;
  }

  function minToHHMM(min: number): string {
    const clamped = Math.max(0, Math.min(1440, Math.round(min)));
    if (clamped === 1440) return '24:00';
    const h = Math.floor(clamped / 60);
    const m = clamped % 60;
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
  }

  function minToInputTime(min: number): string {
    const clamped = Math.max(0, Math.min(1439, Math.round(min)));
    const h = Math.floor(clamped / 60);
    const m = clamped % 60;
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
  }

  function inputTimeToMin(val: string, allow24 = false): number {
    const [hStr, mStr] = String(val || '00:00').split(':');
    const h = Math.max(0, Math.min(23, Number(hStr) || 0));
    const m = Math.max(0, Math.min(59, Number(mStr) || 0));
    const total = h * 60 + m;
    if (allow24 && total === 0) return 1440;
    return total;
  }

  function fmtDurShort(mins: number): string {
    const m = Math.max(1, Math.round(mins));
    if (m < 60) return `${m}分`;
    const h = Math.floor(m / 60);
    const rem = m % 60;
    return rem === 0 ? `${h}h` : `${h}h${rem}m`;
  }

  function fmtRemain(mins: number): string {
    const m = Math.max(1, Math.round(mins));
    if (m < 60) return `${m} 分钟`;
    const h = Math.floor(m / 60);
    const rem = m % 60;
    return rem === 0 ? `${h} 小时` : `${h} 小时 ${rem} 分`;
  }

  function toPlain(list: ScheduleBlock[]): ScheduleBlock[] {
    return list.map((b) => ({
      id: String(b.id),
      startMin: Number(b.startMin),
      endMin: Number(b.endMin),
      title: String(b.title),
      color: b.color,
      done: Boolean(b.done),
    }));
  }

  let now = $state(new Date());
  let dayOffset = $state(0);
  let viewDate = $derived(addDays(now, dayOffset));
  let dateKey = $derived(localDateKey(viewDate));
  let isToday = $derived(dayOffset === 0);

  let dateLabel = $derived.by(() => {
    const prefix =
      dayOffset === 0 ? '今天' : dayOffset === -1 ? '昨天' : dayOffset === 1 ? '明天' : '';
    const base = `${viewDate.getMonth() + 1}/${viewDate.getDate()} ${WEEKDAYS[viewDate.getDay()]}`;
    return prefix ? `${prefix} · ${base}` : base;
  });

  let nowMins = $derived(now.getHours() * 60 + now.getMinutes() + now.getSeconds() / 60);
  let nowClockText = $derived(
    `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`
  );
  let nowTopPx = $derived((nowMins / 60) * HOUR_PX);

  let blocks = $state<ScheduleBlock[]>([]);
  let isCustom = $state(false);
  let hasTemplate = $state(false);
  let todaySessions = $state<FocusSession[]>([]);
  let scrollEl = $state<HTMLDivElement | undefined>(undefined);
  let titleInputEl = $state<HTMLInputElement | undefined>(undefined);
  let toastMsg = $state('');
  let toastTimer: ReturnType<typeof setTimeout> | null = null;
  let confirmClear = $state(false);
  let clearConfirmTimer: ReturnType<typeof setTimeout> | null = null;

  // Unified gesture state: 'move' (drag whole block) or 'resize' (drag bottom edge)
  let gestureMode = $state<'move' | 'resize' | null>(null);
  let gestureId = $state<string | null>(null);
  let gestureStartY = 0;
  let gestureOrigStart = 0;
  let gestureOrigEnd = 0;
  let gestureMoved = $state(false);
  let gesturePreviewStart = $state<number | null>(null);
  let gesturePreviewEnd = $state<number | null>(null);
  let suppressNextBlockClick = false;

  // Editor modal state
  let editorOpen = $state(false);
  let editingId = $state<string | null>(null);
  let draftTitle = $state('');
  let draftStart = $state('09:00');
  let draftEnd = $state('10:00');
  let draftColor = $state<ScheduleColor>('focus');
  let draftSaveTemplate = $state(true);
  let editorErr = $state('');
  let busy = $state(false);

  function showToast(msg: string) {
    toastMsg = msg;
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      toastMsg = '';
    }, 2200);
  }

  async function loadForDate(targetKey: string) {
    try {
      const [sch, det] = await Promise.all([scheduleGetDay(targetKey), statsGetDetailed()]);
      if (targetKey !== dateKey) return;
      blocks = sch.blocks ?? [];
      isCustom = sch.isCustom;
      hasTemplate = sch.hasTemplate;
      todaySessions = det.today?.sessions ?? [];
    } catch {
      // ignore transient errors
    }
  }

  async function persistBlocks(nextBlocks: ScheduleBlock[], saveAsTemplate: boolean, successMsg: string) {
    busy = true;
    try {
      const res = await scheduleSaveDay(dateKey, toPlain(nextBlocks), saveAsTemplate);
      blocks = res.blocks ?? [];
      isCustom = res.isCustom;
      hasTemplate = res.hasTemplate;
      if (successMsg) showToast(successMsg);
      return true;
    } catch (e) {
      showToast(`保存失败：${e instanceof Error ? e.message : String(e)}`);
      return false;
    } finally {
      busy = false;
    }
  }

  function scrollToNow(smooth = true) {
    if (!scrollEl) return;
    const h = scrollEl.clientHeight || 340;
    const focusY = isToday ? nowTopPx : 8.5 * HOUR_PX;
    const target = Math.max(0, Math.min(TOTAL_PX - h, focusY - h * 0.34));
    scrollEl.scrollTo({ top: target, behavior: smooth ? 'smooth' : 'auto' });
  }

  async function shiftDay(delta: number) {
    dayOffset += delta;
    confirmClear = false;
    await loadForDate(dateKey);
    await tick();
    scrollToNow(false);
  }

  async function jumpToToday() {
    if (dayOffset !== 0) {
      dayOffset = 0;
      await loadForDate(dateKey);
      await tick();
    }
    scrollToNow(true);
  }

  // Merge live drag/resize preview into rendered blocks
  let effectiveBlocks = $derived.by(() => {
    if (!gestureId || gesturePreviewStart === null || gesturePreviewEnd === null) return blocks;
    return blocks.map((b) =>
      b.id === gestureId
        ? { ...b, startMin: gesturePreviewStart as number, endMin: gesturePreviewEnd as number }
        : b
    );
  });

  let plannedSummary = $derived.by(() => {
    const totalMins = effectiveBlocks.reduce((acc, b) => acc + Math.max(0, b.endMin - b.startMin), 0);
    const doneCount = effectiveBlocks.filter((b) => b.done).length;
    return {
      totalMins,
      doneCount,
      totalCount: effectiveBlocks.length,
    };
  });

  // Current active / upcoming stage info (for Today) or planned summary (for other days)
  let stageInfo = $derived.by(() => {
    if (!isToday) {
      if (effectiveBlocks.length === 0) return { kind: 'other-empty' as const };
      return {
        kind: 'other-summary' as const,
        count: effectiveBlocks.length,
        totalMins: plannedSummary.totalMins,
      };
    }
    const curMin = now.getHours() * 60 + now.getMinutes();
    const active = effectiveBlocks.find((b) => curMin >= b.startMin && curMin < b.endMin) ?? null;
    if (active) {
      return {
        kind: 'active' as const,
        block: active,
        remainMins: Math.max(1, active.endMin - curMin),
      };
    }
    const next = effectiveBlocks.find((b) => b.startMin > curMin) ?? null;
    if (next) {
      return {
        kind: 'upcoming' as const,
        block: next,
        waitMins: Math.max(1, next.startMin - curMin),
      };
    }
    if (effectiveBlocks.length === 0) {
      return { kind: 'empty' as const };
    }
    return { kind: 'done' as const };
  });

  interface LaidOutBlock {
    block: ScheduleBlock;
    top: number;
    height: number;
    col: number;
    colCount: number;
    isActive: boolean;
    isPast: boolean;
  }

  let laidOutBlocks = $derived.by<LaidOutBlock[]>(() => {
    const curMin = now.getHours() * 60 + now.getMinutes();
    const sorted = [...effectiveBlocks].sort(
      (a, b) => a.startMin - b.startMin || a.endMin - b.endMin
    );
    const result: LaidOutBlock[] = [];

    let group: ScheduleBlock[] = [];
    let groupEnd = -1;

    const flushGroup = () => {
      if (group.length === 0) return;
      const colEnds: number[] = [];
      const assigned: { block: ScheduleBlock; col: number }[] = [];
      for (const blk of group) {
        let col = colEnds.findIndex((end) => end <= blk.startMin);
        if (col === -1) {
          col = colEnds.length;
          colEnds.push(blk.endMin);
        } else {
          colEnds[col] = blk.endMin;
        }
        assigned.push({ block: blk, col });
      }
      const colCount = Math.max(1, colEnds.length);
      for (const item of assigned) {
        const top = (item.block.startMin / 60) * HOUR_PX;
        const rawH = ((item.block.endMin - item.block.startMin) / 60) * HOUR_PX;
        const activeNow = isToday && curMin >= item.block.startMin && curMin < item.block.endMin;
        const past = (isToday && item.block.endMin <= curMin) || dayOffset < 0;
        result.push({
          block: item.block,
          top,
          height: Math.max(24, rawH - 2),
          col: item.col,
          colCount,
          isActive: activeNow,
          isPast: past,
        });
      }
      group = [];
      groupEnd = -1;
    };

    for (const blk of sorted) {
      if (group.length === 0 || blk.startMin < groupEnd) {
        group.push(blk);
        groupEnd = Math.max(groupEnd, blk.endMin);
      } else {
        flushGroup();
        group.push(blk);
        groupEnd = blk.endMin;
      }
    }
    flushGroup();
    return result;
  });

  let actualStrips = $derived.by(() => {
    if (!isToday) return [];
    const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0).getTime();
    return todaySessions
      .map((s) => {
        const startMin = Math.max(0, (s.start - todayStart) / 60000);
        const endMin = Math.min(1440, Math.max(startMin + 2, (s.end - todayStart) / 60000));
        return {
          key: s.start,
          top: (startMin / 60) * HOUR_PX,
          height: Math.max(4, ((endMin - startMin) / 60) * HOUR_PX),
          tip: `实际专注 ${minToHHMM(startMin)}–${minToHHMM(endMin)}${s.note ? ` · ${s.note}` : ''}`,
        };
      })
      .filter((x) => x.top >= 0 && x.top < TOTAL_PX);
  });

  async function openCreateAtHour(hour: number) {
    editingId = null;
    draftTitle = '';
    const startM = Math.max(0, Math.min(23, hour)) * 60;
    const endM = Math.min(1440, startM + 60);
    draftStart = minToInputTime(startM);
    draftEnd = endM >= 1440 ? '23:55' : minToInputTime(endM);
    draftColor = 'focus';
    draftSaveTemplate = isToday && !isCustom;
    editorErr = '';
    editorOpen = true;
    await tick();
    titleInputEl?.focus();
  }

  function openCreateQuick() {
    openCreateAtHour(isToday ? now.getHours() : 9);
  }

  async function openEditBlock(blk: ScheduleBlock) {
    if (suppressNextBlockClick) {
      suppressNextBlockClick = false;
      return;
    }
    if (gestureMode) return;
    editingId = blk.id;
    draftTitle = blk.title;
    draftStart = minToInputTime(blk.startMin);
    draftEnd = blk.endMin >= 1440 ? '23:55' : minToInputTime(blk.endMin);
    draftColor = blk.color;
    draftSaveTemplate = isToday && !isCustom;
    editorErr = '';
    editorOpen = true;
    await tick();
    titleInputEl?.focus();
  }

  function applyDurationChip(mins: number) {
    const startMin = inputTimeToMin(draftStart, false);
    const targetEnd = Math.min(1435, startMin + mins);
    draftEnd = minToInputTime(targetEnd);
    editorErr = '';
  }

  let currentDraftDuration = $derived.by(() => {
    const s = inputTimeToMin(draftStart, false);
    const e = inputTimeToMin(draftEnd, true);
    return e > s ? e - s : 0;
  });

  async function saveEditor() {
    if (busy) return;
    const title = draftTitle.trim();
    if (!title) {
      editorErr = '请填写这个时间段要做的事情';
      titleInputEl?.focus();
      return;
    }
    const startMin = inputTimeToMin(draftStart, false);
    const endMin = inputTimeToMin(draftEnd, true);
    if (endMin <= startMin + 4) {
      editorErr = '结束时间需至少晚于开始时间 5 分钟';
      return;
    }

    const plain = toPlain(blocks);
    const nextBlocks = editingId
      ? plain.map((b) =>
          b.id === editingId ? { ...b, title, startMin, endMin, color: draftColor } : b
        )
      : [
          ...plain,
          {
            id: `blk-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            startMin,
            endMin,
            title,
            color: draftColor,
            done: false,
          },
        ];

    const ok = await persistBlocks(
      nextBlocks,
      draftSaveTemplate,
      draftSaveTemplate ? '已保存并同步到日常作息' : '已更新当日日程'
    );
    if (ok) editorOpen = false;
  }

  async function toggleBlockDone(e: MouseEvent, blk: ScheduleBlock) {
    e.stopPropagation();
    if (busy) return;
    const nextDone = !blk.done;
    const nextBlocks = toPlain(blocks).map((b) =>
      b.id === blk.id ? { ...b, done: nextDone } : b
    );
    // Toggling completion only affects this specific day, keeping template fresh
    await persistBlocks(nextBlocks, false, nextDone ? `已完成「${blk.title}」` : '');
  }

  async function startFocusFromBlock(e: MouseEvent, blk: ScheduleBlock) {
    e.stopPropagation();
    const curMin = now.getHours() * 60 + now.getMinutes();
    const rawMins =
      isToday && curMin >= blk.startMin && curMin < blk.endMin
        ? Math.max(5, blk.endMin - curMin)
        : Math.max(5, blk.endMin - blk.startMin);
    const focusMins = Math.min(120, Math.max(5, rawMins));
    try {
      await timerStartWithTask(focusMins, blk.title);
      showToast(`已开启「${blk.title}」专注（${focusMins} 分钟）`);
    } catch {
      showToast('启动专注失败，请重试');
    }
  }

  async function deleteBlockById(id: string, saveAsTpl = isToday && !isCustom) {
    if (busy) return;
    const nextBlocks = toPlain(blocks).filter((b) => b.id !== id);
    const ok = await persistBlocks(nextBlocks, saveAsTpl, '已删除该时段');
    if (ok && editingId === id) editorOpen = false;
  }

  async function handleQuickDelete(e: MouseEvent, id: string) {
    e.stopPropagation();
    await deleteBlockById(id, isToday && !isCustom);
  }

  async function deleteEditingBlock() {
    if (!editingId) return;
    await deleteBlockById(editingId, draftSaveTemplate);
  }

  async function handleClearAll() {
    if (!confirmClear) {
      confirmClear = true;
      if (clearConfirmTimer) clearTimeout(clearConfirmTimer);
      clearConfirmTimer = setTimeout(() => {
        confirmClear = false;
      }, 3000);
      return;
    }
    confirmClear = false;
    if (clearConfirmTimer) clearTimeout(clearConfirmTimer);
    await persistBlocks([], isToday && !isCustom, '已清空日程表');
  }

  // Whole-block vertical drag-to-move (15-min snap)
  function startMoveGesture(e: PointerEvent, blk: ScheduleBlock) {
    if (e.button !== 0) return;
    if ((e.target as HTMLElement)?.closest('button, .resize-handle')) return;
    gestureMode = 'move';
    gestureId = blk.id;
    gestureStartY = e.clientY;
    gestureOrigStart = blk.startMin;
    gestureOrigEnd = blk.endMin;
    gestureMoved = false;
    gesturePreviewStart = blk.startMin;
    gesturePreviewEnd = blk.endMin;
    try {
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    } catch {}
  }

  // Bottom-edge drag-to-resize (15-min snap)
  function startResizeGesture(e: PointerEvent, blk: ScheduleBlock) {
    e.stopPropagation();
    e.preventDefault();
    gestureMode = 'resize';
    gestureId = blk.id;
    gestureStartY = e.clientY;
    gestureOrigStart = blk.startMin;
    gestureOrigEnd = blk.endMin;
    gestureMoved = true;
    gesturePreviewStart = blk.startMin;
    gesturePreviewEnd = blk.endMin;
    try {
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    } catch {}
  }

  function onGestureMove(e: PointerEvent) {
    if (!gestureMode || !gestureId) return;
    const deltaPx = e.clientY - gestureStartY;
    if (!gestureMoved && Math.abs(deltaPx) < 6) return;
    gestureMoved = true;

    const deltaMins = (deltaPx / HOUR_PX) * 60;
    if (gestureMode === 'move') {
      const dur = gestureOrigEnd - gestureOrigStart;
      const snappedStart = Math.round((gestureOrigStart + deltaMins) / 15) * 15;
      const clampedStart = Math.max(0, Math.min(1440 - dur, snappedStart));
      gesturePreviewStart = clampedStart;
      gesturePreviewEnd = clampedStart + dur;
    } else {
      const snappedEnd = Math.round((gestureOrigEnd + deltaMins) / 15) * 15;
      gesturePreviewStart = gestureOrigStart;
      gesturePreviewEnd = Math.max(gestureOrigStart + 15, Math.min(1440, snappedEnd));
    }
  }

  async function endGesture() {
    if (!gestureMode || !gestureId) return;
    const id = gestureId;
    const wasMoved = gestureMoved;
    const nextStart = gesturePreviewStart;
    const nextEnd = gesturePreviewEnd;
    const origStart = gestureOrigStart;
    const origEnd = gestureOrigEnd;

    gestureMode = null;
    gestureId = null;
    gesturePreviewStart = null;
    gesturePreviewEnd = null;

    if (wasMoved) {
      suppressNextBlockClick = true;
      setTimeout(() => {
        suppressNextBlockClick = false;
      }, 60);

      if (
        nextStart !== null &&
        nextEnd !== null &&
        (nextStart !== origStart || nextEnd !== origEnd)
      ) {
        const nextBlocks = toPlain(blocks).map((b) =>
          b.id === id ? { ...b, startMin: nextStart, endMin: nextEnd } : b
        );
        await persistBlocks(
          nextBlocks,
          isToday && !isCustom,
          `已调整为 ${minToHHMM(nextStart)}–${minToHHMM(nextEnd)}`
        );
      }
    }
  }

  async function applySampleTemplate() {
    const ok = await persistBlocks(
      SAMPLE_TEMPLATE,
      true,
      '已载入示例模板（可拖块移动、拉底边改时长、点圆圈打卡）'
    );
    if (ok) {
      await tick();
      scrollToNow(true);
    }
  }

  async function saveCurrentAsTemplate() {
    await persistBlocks(blocks, true, '已存为日常作息，每天自动沿用');
  }

  async function resetToTemplate() {
    try {
      const res = await scheduleResetToTemplate(dateKey);
      blocks = res.blocks ?? [];
      isCustom = res.isCustom;
      hasTemplate = res.hasTemplate;
      showToast('已恢复日常作息');
    } catch {
      showToast('恢复失败，请重试');
    }
  }

  onMount(() => {
    let disposed = false;
    (async () => {
      await loadForDate(dateKey);
      if (disposed) return;
      await tick();
      scrollToNow(false);
    })();

    const tickId = setInterval(() => {
      now = new Date();
    }, 15000);

    const cleanups: UnlistenFn[] = [
      onScheduleUpdated(() => loadForDate(dateKey)),
      onStatsUpdated(() => loadForDate(dateKey)),
    ];

    return () => {
      disposed = true;
      clearInterval(tickId);
      if (toastTimer) clearTimeout(toastTimer);
      if (clearConfirmTimer) clearTimeout(clearConfirmTimer);
      for (const fn of cleanups) fn();
    };
  });
</script>

<div
  class="schedule-overlay"
  in:fly={{ y: 12, duration: 200, easing: cubicOut }}
  out:fly={{ y: 10, duration: 150, easing: cubicOut }}
>
  <!-- Top navigation & action bar -->
  <div class="top-bar">
    <div class="date-nav">
      <button class="nav-arrow" onclick={() => shiftDay(-1)} title="前一天" aria-label="前一天">
        <svg width="11" height="11" viewBox="0 0 12 12" fill="none">
          <polyline points="8,2 4,6 8,10" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" />
        </svg>
      </button>
      <span class="date-title">{dateLabel}</span>
      <button class="nav-arrow" onclick={() => shiftDay(1)} title="后一天" aria-label="后一天">
        <svg width="11" height="11" viewBox="0 0 12 12" fill="none">
          <polyline points="4,2 8,6 4,10" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" />
        </svg>
      </button>
    </div>

    <div class="top-actions">
      <button
        class="chip-btn"
        onclick={jumpToToday}
        title={isToday ? '定位到当前时间指针' : '回到今天'}
      >
        {isToday ? '定位' : '回今天'}
      </button>
      {#if blocks.length > 0}
        <button
          class="chip-btn"
          class:danger={confirmClear}
          onclick={handleClearAll}
          title="清空当前日程表"
        >
          {confirmClear ? '确认清空?' : '清空'}
        </button>
      {/if}
      <button class="chip-btn accent" onclick={openCreateQuick} title="添加日程时间块">
        + 添加
      </button>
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
  </div>

  <!-- Live current stage + daily planning summary bar -->
  <div class="stage-bar">
    <div class="stage-main">
      {#if stageInfo.kind === 'active'}
        <span class="stage-dot active"></span>
        <span class="stage-text">
          <strong>{stageInfo.block.title}</strong>
          <span class="stage-meta">
            剩 {fmtRemain(stageInfo.remainMins)}
          </span>
        </span>
      {:else if stageInfo.kind === 'upcoming'}
        <span class="stage-dot idle"></span>
        <span class="stage-text">
          空闲 · 下一段 {minToHHMM(stageInfo.block.startMin)} {stageInfo.block.title}
        </span>
      {:else if stageInfo.kind === 'empty'}
        <span class="stage-dot idle"></span>
        <span class="stage-text">点击下方任意时间格排一天计划</span>
        <button class="mini-link" onclick={applySampleTemplate}>载入示例</button>
      {:else if stageInfo.kind === 'other-empty'}
        <span class="stage-dot idle"></span>
        <span class="stage-text">这一天暂未安排日程，点击格子添加</span>
      {:else if stageInfo.kind === 'other-summary'}
        <span class="stage-dot idle"></span>
        <span class="stage-text">
          共 {stageInfo.count} 个时段 · 合计 {fmtDurShort(stageInfo.totalMins)}
        </span>
      {:else}
        <span class="stage-dot idle"></span>
        <span class="stage-text">今日计划时段已全部走完</span>
      {/if}
    </div>

    {#if blocks.length > 0}
      <div class="tpl-ops">
        <span class="plan-total" title="当日已规划总时长与完成项">
          {#if plannedSummary.doneCount > 0}
            {plannedSummary.doneCount}/{plannedSummary.totalCount} ·
          {/if}
          {fmtDurShort(plannedSummary.totalMins)}
        </span>
        {#if isCustom}
          <button class="mini-link" onclick={saveCurrentAsTemplate} title="把当前排好的日程存为每日作息模板">
            存模板
          </button>
          {#if hasTemplate}
            <button class="mini-link muted" onclick={resetToTemplate} title="恢复日常作息模板">
              恢复
            </button>
          {/if}
        {:else if hasTemplate}
          <span class="tpl-tag">日常</span>
        {/if}
      </div>
    {/if}
  </div>

  {#if toastMsg}
    <div class="toast">{toastMsg}</div>
  {/if}

  <!-- 24-hour vertical scrollable timeline -->
  <div class="timeline-scroll" bind:this={scrollEl}>
    <div class="timeline-canvas" style="height: {TOTAL_PX}px;">
      <!-- Subtle translucent veil for elapsed hours on Today -->
      {#if isToday}
        <div class="past-veil" style="height: {nowTopPx}px;" aria-hidden="true"></div>
      {/if}

      <!-- Hour grid rows (clickable to add) -->
      {#each HOURS as h}
        <div class="hour-row" style="top: {h * HOUR_PX}px; height: {HOUR_PX}px;">
          <span class="hour-label">{String(h).padStart(2, '0')}:00</span>
          <button
            class="hour-slot"
            type="button"
            onclick={() => openCreateAtHour(h)}
            aria-label="在 {String(h).padStart(2, '0')}:00 添加日程"
          ></button>
        </div>
      {/each}

      <!-- Subtle left-edge strips showing today's real recorded focus sessions -->
      <div class="actual-rail" aria-hidden="true">
        {#each actualStrips as strip (strip.key)}
          <div
            class="actual-strip"
            style="top: {strip.top}px; height: {strip.height}px;"
            title={strip.tip}
          ></div>
        {/each}
      </div>

      <!-- Scheduled time blocks with check-off, drag-to-move, drag-to-resize, focus launch & delete -->
      <div class="blocks-layer">
        {#each laidOutBlocks as item (item.block.id)}
          {@const widthPct = 100 / item.colCount}
          {@const leftPct = item.col * widthPct}
          {@const isDraggingThis = gestureId === item.block.id && gestureMoved}
          {@const durMins = item.block.endMin - item.block.startMin}
          <div
            class="sched-block col-{item.block.color}"
            class:active-now={item.isActive}
            class:is-past={item.isPast && !item.isActive}
            class:is-done={Boolean(item.block.done)}
            class:compact={item.height < 36}
            class:dragging={isDraggingThis}
            style="top: {item.top + 1}px; height: {item.height}px; left: calc({leftPct}% + 2px); width: calc({widthPct}% - 4px);"
            role="button"
            tabindex="0"
            onpointerdown={(e) => startMoveGesture(e, item.block)}
            onpointermove={onGestureMove}
            onpointerup={endGesture}
            onpointercancel={endGesture}
            onclick={() => openEditBlock(item.block)}
            onkeydown={(e) => (e.key === 'Enter' || e.key === ' ') && openEditBlock(item.block)}
            title="{minToHHMM(item.block.startMin)}–{minToHHMM(item.block.endMin)} {item.block.title}（拖动可调时段 · 点击编辑）"
          >
            <!-- Completion checkbox -->
            <button
              type="button"
              class="blk-check"
              class:checked={Boolean(item.block.done)}
              onclick={(e) => toggleBlockDone(e, item.block)}
              title={item.block.done ? '取消完成标记' : '标记已完成'}
              aria-label={item.block.done ? '取消完成' : '标记完成'}
            >
              {#if item.block.done}
                <svg width="9" height="9" viewBox="0 0 12 12" fill="none">
                  <polyline
                    points="2.2,6.2 5,9 9.8,3.2"
                    stroke="currentColor"
                    stroke-width="2"
                    stroke-linecap="round"
                    stroke-linejoin="round"
                  />
                </svg>
              {/if}
            </button>

            <div class="blk-content">
              <span class="blk-title">{item.block.title}</span>
              <span class="blk-time">
                {minToHHMM(item.block.startMin)}–{minToHHMM(item.block.endMin)}
                {#if isDraggingThis}
                  · {fmtDurShort(durMins)}
                {/if}
              </span>
            </div>

            <!-- Contextual hover actions: Start Focus + Quick Delete -->
            <div class="blk-actions">
              <button
                type="button"
                class="blk-act play"
                onclick={(e) => startFocusFromBlock(e, item.block)}
                title="按此日程立即开始专注"
                aria-label="按 {item.block.title} 开始专注"
              >
                <svg width="8" height="8" viewBox="0 0 12 12">
                  <polygon points="2.5,1.5 10.5,6 2.5,10.5" fill="currentColor" />
                </svg>
              </button>
              <button
                type="button"
                class="blk-act del blk-del"
                onclick={(e) => handleQuickDelete(e, item.block.id)}
                title="删除此时间段"
                aria-label="删除 {item.block.title}"
              >
                <svg width="9" height="9" viewBox="0 0 12 12">
                  <line x1="2" y1="2" x2="10" y2="10" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" />
                  <line x1="10" y1="2" x2="2" y2="10" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" />
                </svg>
              </button>
            </div>

            <div
              class="resize-handle"
              role="presentation"
              onpointerdown={(e) => startResizeGesture(e, item.block)}
              onpointermove={onGestureMove}
              onpointerup={endGesture}
              onpointercancel={endGesture}
              onclick={(e) => e.stopPropagation()}
              title="上下拖动调整结束时间"
            ></div>
          </div>
        {/each}
      </div>

      <!-- Live current-time red pointer line (Today only) -->
      {#if isToday}
        <div class="now-pointer" style="top: {nowTopPx}px;" aria-label="当前时间 {nowClockText}">
          <span class="now-pill">{nowClockText}</span>
          <span class="now-dot"></span>
          <span class="now-line"></span>
        </div>
      {/if}
    </div>
  </div>

  <!-- Compact inline editor sheet -->
  {#if editorOpen}
    <div
      class="editor-backdrop"
      role="presentation"
      in:fade={{ duration: 150 }}
      out:fade={{ duration: 120 }}
      onclick={() => (editorOpen = false)}
    >
      <div
        class="editor-card"
        role="dialog"
        aria-modal="true"
        tabindex="-1"
        in:scale={{ start: 0.94, duration: 180, easing: cubicOut }}
        out:scale={{ start: 0.95, duration: 120, easing: cubicOut }}
        onclick={(e) => e.stopPropagation()}
        onkeydown={(e) => e.key === 'Escape' && (editorOpen = false)}
      >
        <div class="editor-head">
          <span>{editingId ? '编辑日程时段' : '添加日程时段'}</span>
          <button class="btn-back" onclick={() => (editorOpen = false)} aria-label="关闭">
            <svg width="10" height="10" viewBox="0 0 12 12">
              <line x1="1" y1="1" x2="11" y2="11" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" />
              <line x1="11" y1="1" x2="1" y2="11" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" />
            </svg>
          </button>
        </div>

        <label class="field">
          <span>做什么</span>
          <input
            bind:this={titleInputEl}
            type="text"
            class="text-input"
            maxlength="60"
            placeholder="例如：数学基础复习 / 英语真题 / 健身"
            bind:value={draftTitle}
            onkeydown={(e) => e.key === 'Enter' && saveEditor()}
          />
        </label>

        <div class="time-row">
          <label class="field">
            <span>开始</span>
            <input type="time" class="time-input" bind:value={draftStart} />
          </label>
          <span class="time-sep">—</span>
          <label class="field">
            <span>结束</span>
            <input type="time" class="time-input" bind:value={draftEnd} />
          </label>
        </div>

        <div class="dur-chips">
          {#each DURATION_CHIPS as chip}
            <button
              type="button"
              class="dur-chip"
              class:active={currentDraftDuration === chip.mins}
              onclick={() => applyDurationChip(chip.mins)}
            >
              {chip.label}
            </button>
          {/each}
        </div>

        <div class="color-row">
          <span class="field-lbl">色块标记</span>
          <div class="color-dots">
            {#each COLOR_OPTIONS as opt}
              <button
                type="button"
                class="color-dot c-{opt.id}"
                class:selected={draftColor === opt.id}
                onclick={() => (draftColor = opt.id)}
                title={opt.label}
                aria-label={opt.label}
              ></button>
            {/each}
          </div>
        </div>

        <label class="tpl-check">
          <input type="checkbox" bind:checked={draftSaveTemplate} />
          <span>同步到日常作息（每天自动沿用）</span>
        </label>

        {#if editorErr}
          <div class="editor-err">{editorErr}</div>
        {/if}

        <div class="editor-foot">
          {#if editingId}
            <button type="button" class="btn-del" onclick={deleteEditingBlock} disabled={busy}>
              删除
            </button>
          {:else}
            <span></span>
          {/if}
          <div class="foot-right">
            <button type="button" class="btn-cancel" onclick={() => (editorOpen = false)}>取消</button>
            <button type="button" class="btn-save" onclick={saveEditor} disabled={busy}>保存</button>
          </div>
        </div>
      </div>
    </div>
  {/if}
</div>

<style>
  .schedule-overlay {
    position: absolute;
    inset: 0;
    background: var(--color-background);
    display: flex;
    flex-direction: column;
    overflow: hidden;
    z-index: 10;
    transition: background-color 0.24s ease;
  }

  .top-bar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 7px 10px 7px 12px;
    border-bottom: 1px solid var(--color-separator);
    flex-shrink: 0;
    gap: 6px;
  }

  .date-nav {
    display: flex;
    align-items: center;
    gap: 3px;
    min-width: 0;
  }

  .nav-arrow {
    background: none;
    border: none;
    width: 22px;
    height: 22px;
    border-radius: 4px;
    color: var(--color-foreground-darker);
    display: flex;
    align-items: center;
    justify-content: center;
    cursor: pointer;
    transition: color 0.14s, background 0.14s;
  }

  .nav-arrow:hover {
    color: var(--color-foreground);
    background: var(--color-hover);
  }

  .date-title {
    font-size: 0.77rem;
    font-weight: 600;
    color: var(--color-foreground);
    white-space: nowrap;
    font-variant-numeric: tabular-nums;
    padding: 0 2px;
  }

  .top-actions {
    display: flex;
    align-items: center;
    gap: 5px;
    flex-shrink: 0;
  }

  .chip-btn {
    background: color-mix(in oklch, var(--color-foreground) 7%, transparent);
    border: 1px solid var(--color-separator);
    color: var(--color-foreground-darker);
    font-size: 0.68rem;
    font-weight: 500;
    padding: 3px 7px;
    border-radius: 5px;
    cursor: pointer;
    font-family: inherit;
    transition: all 0.15s ease;
    white-space: nowrap;
  }

  .chip-btn:hover {
    color: var(--color-foreground);
    background: var(--color-hover);
  }

  .chip-btn.accent {
    color: var(--color-focus-round);
    border-color: color-mix(in oklch, var(--color-focus-round) 40%, transparent);
    background: color-mix(in oklch, var(--color-focus-round) 12%, transparent);
  }

  .chip-btn.accent:hover {
    background: color-mix(in oklch, var(--color-focus-round) 22%, transparent);
  }

  .chip-btn.danger {
    color: #fff;
    border-color: var(--color-focus-round);
    background: var(--color-focus-round);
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

  .stage-bar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 6px 12px;
    border-bottom: 1px solid var(--color-separator);
    background: color-mix(in oklch, var(--color-foreground) 3%, transparent);
    flex-shrink: 0;
    min-height: 30px;
  }

  .stage-main {
    display: flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
    flex: 1;
  }

  .stage-dot {
    width: 7px;
    height: 7px;
    border-radius: 50%;
    flex-shrink: 0;
  }

  .stage-dot.active {
    background: var(--color-focus-round);
    box-shadow: 0 0 6px var(--color-focus-round);
  }

  .stage-dot.idle {
    background: var(--color-foreground-darker);
    opacity: 0.45;
  }

  .stage-text {
    font-size: 0.71rem;
    color: var(--color-foreground);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    display: flex;
    align-items: baseline;
    gap: 5px;
  }

  .stage-meta {
    font-size: 0.67rem;
    color: var(--color-foreground-darker);
    font-variant-numeric: tabular-nums;
  }

  .tpl-ops {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-shrink: 0;
  }

  .plan-total {
    font-family: 'Mona Sans Mono', monospace;
    font-size: 0.65rem;
    color: var(--color-foreground-darker);
    font-variant-numeric: tabular-nums;
  }

  .tpl-tag {
    font-size: 0.63rem;
    color: var(--color-foreground-darker);
    opacity: 0.75;
    padding: 1px 5px;
    border-radius: 999px;
    border: 1px solid var(--color-separator);
  }

  .mini-link {
    background: none;
    border: none;
    padding: 1px 3px;
    font-size: 0.67rem;
    color: var(--color-accent);
    cursor: pointer;
    font-family: inherit;
    white-space: nowrap;
  }

  .mini-link.muted {
    color: var(--color-foreground-darker);
  }

  .mini-link:hover {
    text-decoration: underline;
  }

  .toast {
    position: absolute;
    bottom: 12px;
    left: 50%;
    transform: translateX(-50%);
    background: var(--color-background-light);
    color: var(--color-foreground);
    border: 1px solid var(--color-separator);
    border-radius: 999px;
    padding: 4px 12px;
    font-size: 0.7rem;
    z-index: 30;
    box-shadow: 0 4px 14px rgba(0, 0, 0, 0.28);
    pointer-events: none;
    white-space: nowrap;
    animation: app-fade-in 0.15s ease both;
  }

  /* ── 24h Vertical Timeline ───────────────────────────────── */
  .timeline-scroll {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    position: relative;
    padding: 8px 12px 16px 6px;
  }

  .timeline-canvas {
    position: relative;
    width: 100%;
  }

  /* Soft veil over elapsed part of today so eyes naturally focus on Now & Future */
  .past-veil {
    position: absolute;
    top: 0;
    left: 44px;
    right: 0;
    background: color-mix(in oklch, var(--color-foreground) 3%, transparent);
    pointer-events: none;
    z-index: 1;
  }

  .hour-row {
    position: absolute;
    left: 0;
    right: 0;
    display: flex;
    align-items: flex-start;
    z-index: 2;
  }

  .hour-label {
    width: 44px;
    flex-shrink: 0;
    font-family: 'Mona Sans Mono', monospace;
    font-size: 0.64rem;
    color: var(--color-foreground-darker);
    opacity: 0.72;
    text-align: right;
    padding-right: 8px;
    transform: translateY(-6px);
    font-variant-numeric: tabular-nums;
    user-select: none;
  }

  .hour-slot {
    flex: 1;
    height: 100%;
    background: transparent;
    border: none;
    border-top: 1px solid var(--color-separator);
    cursor: pointer;
    position: relative;
    transition: background 0.12s ease;
  }

  .hour-slot::after {
    content: '';
    position: absolute;
    left: 0;
    right: 0;
    top: 50%;
    border-top: 1px dashed color-mix(in oklch, var(--color-foreground) 4.5%, transparent);
    pointer-events: none;
  }

  .hour-slot:hover {
    background: color-mix(in oklch, var(--color-foreground) 4.5%, transparent);
  }

  .actual-rail {
    position: absolute;
    top: 0;
    bottom: 0;
    left: 44px;
    width: 4px;
    pointer-events: none;
    z-index: 3;
  }

  .actual-strip {
    position: absolute;
    left: 0;
    width: 3px;
    border-radius: 2px;
    background: color-mix(in oklch, var(--color-short-round, #4ec98b) 78%, transparent);
  }

  .blocks-layer {
    position: absolute;
    top: 0;
    bottom: 0;
    left: 50px;
    right: 2px;
    pointer-events: none;
    z-index: 4;
  }

  .sched-block {
    position: absolute;
    pointer-events: auto;
    border: 1px solid transparent;
    border-left-width: 3px;
    border-radius: 7px;
    padding: 4px 44px 6px 7px;
    display: flex;
    flex-direction: row;
    align-items: flex-start;
    gap: 6px;
    text-align: left;
    cursor: grab;
    overflow: hidden;
    font-family: inherit;
    transition:
      opacity 0.2s ease,
      filter 0.15s ease,
      box-shadow 0.15s ease;
  }

  .sched-block.is-past {
    opacity: 0.64;
  }

  .sched-block.is-past:hover {
    opacity: 0.94;
  }

  .sched-block.is-done {
    opacity: 0.56;
  }

  .sched-block.is-done .blk-title {
    text-decoration: line-through;
    color: var(--color-foreground-darker);
  }

  .sched-block.dragging {
    cursor: grabbing;
    z-index: 12;
    opacity: 0.96;
    box-shadow: 0 8px 22px rgba(0, 0, 0, 0.24);
    transition: none;
  }

  .blk-check {
    width: 14px;
    height: 14px;
    margin-top: 1px;
    border-radius: 50%;
    border: 1.5px solid color-mix(in oklch, var(--color-foreground-darker) 65%, transparent);
    background: transparent;
    color: #fff;
    display: flex;
    align-items: center;
    justify-content: center;
    cursor: pointer;
    flex-shrink: 0;
    transition: all 0.16s ease;
  }

  .blk-check:hover {
    border-color: var(--color-short-round, #4ec98b);
    transform: scale(1.08);
  }

  .blk-check.checked {
    background: var(--color-short-round, #4ec98b);
    border-color: var(--color-short-round, #4ec98b);
  }

  .blk-content {
    display: flex;
    flex-direction: column;
    gap: 2px;
    flex: 1;
    min-width: 0;
  }

  .sched-block.compact {
    padding: 2px 44px 2px 6px;
    align-items: center;
  }

  .sched-block.compact .blk-check {
    margin-top: 0;
  }

  .sched-block.compact .blk-content {
    flex-direction: row;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
  }

  .sched-block:hover {
    filter: brightness(1.04);
  }

  .sched-block.active-now {
    opacity: 1;
    box-shadow:
      0 0 0 1px color-mix(in oklch, var(--color-focus-round) 35%, transparent),
      0 4px 12px rgba(0, 0, 0, 0.12);
  }

  .sched-block.col-focus {
    background: color-mix(in oklch, var(--color-focus-round) 16%, var(--color-background));
    border-color: color-mix(in oklch, var(--color-focus-round) 32%, transparent);
    border-left-color: var(--color-focus-round);
  }

  .sched-block.col-green {
    background: color-mix(in oklch, var(--color-short-round, #4ec98b) 16%, var(--color-background));
    border-color: color-mix(in oklch, var(--color-short-round, #4ec98b) 32%, transparent);
    border-left-color: var(--color-short-round, #4ec98b);
  }

  .sched-block.col-blue {
    background: color-mix(in oklch, #4ea1f3 16%, var(--color-background));
    border-color: color-mix(in oklch, #4ea1f3 32%, transparent);
    border-left-color: #4ea1f3;
  }

  .sched-block.col-amber {
    background: color-mix(in oklch, #e5b567 16%, var(--color-background));
    border-color: color-mix(in oklch, #e5b567 32%, transparent);
    border-left-color: #e5b567;
  }

  .sched-block.col-muted {
    background: color-mix(in oklch, var(--color-foreground) 8%, var(--color-background));
    border-color: color-mix(in oklch, var(--color-foreground) 16%, transparent);
    border-left-color: var(--color-foreground-darker);
  }

  .blk-title {
    font-size: 0.74rem;
    font-weight: 600;
    color: var(--color-foreground);
    line-height: 1.25;
    max-width: 100%;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    transition: color 0.16s ease;
  }

  .blk-time {
    font-family: 'Mona Sans Mono', monospace;
    font-size: 0.63rem;
    color: var(--color-foreground-darker);
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }

  /* Contextual hover toolbar (Start Focus + Quick Delete) */
  .blk-actions {
    position: absolute;
    top: 3px;
    right: 4px;
    display: flex;
    align-items: center;
    gap: 2px;
    opacity: 0;
    transition: opacity 0.14s ease;
  }

  .sched-block:hover .blk-actions,
  .sched-block:focus-within .blk-actions {
    opacity: 1;
  }

  .blk-act {
    width: 18px;
    height: 18px;
    border-radius: 4px;
    border: none;
    background: color-mix(in oklch, var(--color-background) 78%, transparent);
    color: var(--color-foreground-darker);
    display: flex;
    align-items: center;
    justify-content: center;
    cursor: pointer;
    transition: background 0.14s ease, color 0.14s ease;
  }

  .blk-act.play:hover {
    background: var(--color-short-round, #4ec98b);
    color: #fff;
  }

  .blk-act.del:hover {
    background: var(--color-focus-round);
    color: #fff;
  }

  /* Bottom drag handle to resize end time smoothly */
  .resize-handle {
    position: absolute;
    left: 6px;
    right: 6px;
    bottom: 0;
    height: 6px;
    cursor: ns-resize;
    display: flex;
    align-items: center;
    justify-content: center;
  }

  .resize-handle::after {
    content: '';
    width: 24px;
    height: 2px;
    border-radius: 99px;
    background: var(--color-foreground-darker);
    opacity: 0;
    transition: opacity 0.14s ease;
  }

  .sched-block:hover .resize-handle::after,
  .sched-block.dragging .resize-handle::after {
    opacity: 0.5;
  }

  /* Live current-time red pointer */
  .now-pointer {
    position: absolute;
    left: 0;
    right: 0;
    display: flex;
    align-items: center;
    transform: translateY(-50%);
    pointer-events: none;
    z-index: 8;
  }

  .now-pill {
    width: 40px;
    text-align: center;
    font-family: 'Mona Sans Mono', monospace;
    font-size: 0.62rem;
    font-weight: 600;
    color: #fff;
    background: var(--color-focus-round);
    border-radius: 999px;
    padding: 1px 0;
    font-variant-numeric: tabular-nums;
    box-shadow: 0 2px 6px rgba(0, 0, 0, 0.3);
    flex-shrink: 0;
  }

  .now-dot {
    width: 7px;
    height: 7px;
    border-radius: 50%;
    background: var(--color-focus-round);
    margin-left: 1px;
    box-shadow: 0 0 8px var(--color-focus-round);
    flex-shrink: 0;
  }

  .now-line {
    flex: 1;
    height: 2px;
    background: var(--color-focus-round);
    opacity: 0.9;
    box-shadow: 0 0 6px color-mix(in oklch, var(--color-focus-round) 60%, transparent);
  }

  /* ── Inline Editor Modal ─────────────────────────────────── */
  .editor-backdrop {
    position: absolute;
    inset: 0;
    background: rgba(0, 0, 0, 0.44);
    backdrop-filter: blur(2px);
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 14px;
    z-index: 25;
  }

  .editor-card {
    width: 100%;
    max-width: 316px;
    background: var(--color-background);
    border: 1px solid color-mix(in oklch, var(--color-foreground) 16%, transparent);
    border-radius: 12px;
    padding: 14px 16px;
    display: flex;
    flex-direction: column;
    gap: 10px;
    box-shadow: 0 12px 32px rgba(0, 0, 0, 0.36);
  }

  .editor-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    font-size: 0.8rem;
    font-weight: 600;
    color: var(--color-foreground);
  }

  .field {
    display: flex;
    flex-direction: column;
    gap: 4px;
    flex: 1;
  }

  .field span,
  .field-lbl {
    font-size: 0.69rem;
    color: var(--color-foreground-darker);
  }

  .text-input,
  .time-input {
    width: 100%;
    background: color-mix(in oklch, var(--color-foreground) 6%, transparent);
    border: 1px solid var(--color-separator);
    border-radius: 6px;
    padding: 6px 8px;
    color: var(--color-foreground);
    font-size: 0.78rem;
    font-family: inherit;
    outline: none;
    user-select: text;
  }

  .time-input {
    font-family: 'Mona Sans Mono', monospace;
  }

  .text-input:focus,
  .time-input:focus {
    border-color: var(--color-accent);
  }

  .time-row {
    display: flex;
    align-items: flex-end;
    gap: 8px;
  }

  .time-sep {
    color: var(--color-foreground-darker);
    padding-bottom: 6px;
    font-size: 0.75rem;
  }

  .dur-chips {
    display: flex;
    align-items: center;
    gap: 5px;
    flex-wrap: wrap;
  }

  .dur-chip {
    flex: 1;
    min-width: 44px;
    padding: 3px 6px;
    border-radius: 5px;
    border: 1px solid var(--color-separator);
    background: color-mix(in oklch, var(--color-foreground) 5%, transparent);
    color: var(--color-foreground-darker);
    font-size: 0.68rem;
    font-family: inherit;
    cursor: pointer;
    transition: all 0.14s ease;
  }

  .dur-chip:hover {
    color: var(--color-foreground);
    background: var(--color-hover);
  }

  .dur-chip.active {
    color: var(--color-focus-round);
    border-color: color-mix(in oklch, var(--color-focus-round) 50%, transparent);
    background: color-mix(in oklch, var(--color-focus-round) 14%, transparent);
    font-weight: 600;
  }

  .color-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
  }

  .color-dots {
    display: flex;
    align-items: center;
    gap: 8px;
  }

  .color-dot {
    width: 18px;
    height: 18px;
    border-radius: 50%;
    border: 2px solid transparent;
    cursor: pointer;
    transition: transform 0.14s ease, border-color 0.14s ease;
  }

  .color-dot.selected {
    transform: scale(1.18);
    border-color: var(--color-foreground);
  }

  .color-dot.c-focus { background: var(--color-focus-round); }
  .color-dot.c-green { background: var(--color-short-round, #4ec98b); }
  .color-dot.c-blue { background: #4ea1f3; }
  .color-dot.c-amber { background: #e5b567; }
  .color-dot.c-muted { background: var(--color-foreground-darker); }

  .tpl-check {
    display: flex;
    align-items: center;
    gap: 6px;
    font-size: 0.7rem;
    color: var(--color-foreground-darker);
    cursor: pointer;
  }

  .editor-err {
    font-size: 0.7rem;
    color: var(--color-focus-round);
  }

  .editor-foot {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding-top: 2px;
  }

  .foot-right {
    display: flex;
    align-items: center;
    gap: 6px;
  }

  .btn-del,
  .btn-cancel,
  .btn-save {
    border-radius: 6px;
    padding: 5px 12px;
    font-size: 0.74rem;
    font-weight: 500;
    cursor: pointer;
    font-family: inherit;
    border: 1px solid var(--color-separator);
  }

  .btn-del {
    background: transparent;
    color: var(--color-focus-round);
    border-color: color-mix(in oklch, var(--color-focus-round) 35%, transparent);
  }

  .btn-del:hover {
    background: var(--color-focus-round);
    color: #fff;
  }

  .btn-cancel {
    background: transparent;
    color: var(--color-foreground-darker);
  }

  .btn-save {
    background: var(--color-focus-round);
    color: var(--color-background);
    border-color: transparent;
    font-weight: 600;
  }
</style>
