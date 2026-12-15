// The day-planner engine: pure functions, no React, no DOM, no storage.
// A visitor gives a day window, fixed blocks (appointments and breaks) and
// tasks with estimates and priorities; the engine fits the tasks into the
// free gaps, highest priority first, and reports what did not fit.

export const MIN_DURATION = 5;
export const MAX_DURATION = 480;
export const durationMessage = "Enter 5 to 480 minutes.";

export type FixedKind = "Appointment" | "Break";

export type FixedBlock = {
  id: string;
  name: string;
  kind: FixedKind;
  start: number; // minutes since midnight
  end: number;
};

export type Task = {
  id: string;
  title: string;
  duration: number;
  priority: 1 | 2 | 3;
};

export type PlannedBlock =
  | { kind: "fixed"; id: string; name: string; fixedKind: FixedKind; start: number; end: number }
  | { kind: "task"; id: string; name: string; taskId: string; start: number; end: number; priority: 1 | 2 | 3 };

export type DayPlan = {
  blocks: PlannedBlock[]; // sorted by start
  unscheduled: Task[];
};

export function parseTime(value: string): number | null {
  const match = /^(\d{1,2}):(\d{2})$/.exec(value.trim());
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (hours > 23 || minutes > 59) return null;
  return hours * 60 + minutes;
}

export function formatTime(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

export function durationMinutes(value: string): number | null {
  const trimmed = value.trim();
  if (!/^\d{1,4}$/.test(trimmed)) return null;
  return Number(trimmed);
}

export function isValidDuration(value: number): boolean {
  return Number.isInteger(value) && value >= MIN_DURATION && value <= MAX_DURATION;
}

/** Free gaps between the day window and the fixed blocks, ascending. */
export function freeGaps(dayStart: number, dayEnd: number, fixed: FixedBlock[]): Array<{ start: number; end: number }> {
  const busy = fixed
    .filter((f) => f.end > dayStart && f.start < dayEnd)
    .map((f) => ({ start: Math.max(f.start, dayStart), end: Math.min(f.end, dayEnd) }))
    .sort((a, b) => a.start - b.start);
  const gaps: Array<{ start: number; end: number }> = [];
  let cursor = dayStart;
  for (const f of busy) {
    if (f.start > cursor) gaps.push({ start: cursor, end: f.start });
    cursor = Math.max(cursor, f.end);
  }
  if (cursor < dayEnd) gaps.push({ start: cursor, end: dayEnd });
  return gaps;
}

/** Auto-fit: tasks by priority (1 first), then the order they were added,
 * each at the earliest free gap that holds it. */
export function buildPlan(dayStart: number, dayEnd: number, fixed: FixedBlock[], tasks: Task[], existing?: PlannedBlock[]): DayPlan {
  const gaps = freeGaps(dayStart, dayEnd, fixed);
  const order = tasks
    .map((task, index) => ({ task, index }))
    .sort((a, b) => a.task.priority - b.task.priority || a.index - b.index);
  const unscheduled: Task[] = [];
  const placed: PlannedBlock[] = [];
  const occupied: Array<{ start: number; end: number }> = fixed
    .filter((f) => f.end > dayStart && f.start < dayEnd)
    .map((f) => ({ start: Math.max(f.start, dayStart), end: Math.min(f.end, dayEnd) }));

  const fits = (start: number, end: number) =>
    occupied.every((o) => end <= o.start || start >= o.end);

  for (const { task } of order) {
    let slot: { start: number; end: number } | null = null;
    for (const gap of gaps) {
      if (gap.end - gap.start < task.duration) continue;
      let start = gap.start;
      // Walk forward through already-placed tasks inside this gap.
      let moved = true;
      while (moved) {
        moved = false;
        for (const o of occupied) {
          if (start < o.end && start + task.duration > o.start) {
            start = o.end;
            moved = true;
          }
        }
      }
      if (start + task.duration <= gap.end) {
        slot = { start, end: start + task.duration };
        break;
      }
    }
    if (slot) {
      occupied.push(slot);
      placed.push({
        kind: "task",
        id: `plan-${task.id}`,
        taskId: task.id,
        name: task.title,
        start: slot.start,
        end: slot.end,
        priority: task.priority,
      });
    } else {
      unscheduled.push(task);
    }
  }

  for (const f of fixed) {
    if (f.end > dayStart && f.start < dayEnd) {
      placed.push({ kind: "fixed", id: `plan-fixed-${f.id}`, name: f.name, fixedKind: f.kind, start: Math.max(f.start, dayStart), end: Math.min(f.end, dayEnd) });
    }
  }

  placed.sort((a, b) => a.start - b.start || (a.kind === "fixed" ? -1 : 1) - (b.kind === "fixed" ? -1 : 1));
  return { blocks: placed, unscheduled };
}

/** Centre of the largest free gap of the day, rounded down to the half hour:
 * where a block floats when its edited start time can't be read. */
export function largestGapCentre(dayStart: number, dayEnd: number, fixed: FixedBlock[], placed: PlannedBlock[], skipBlockId: string, duration: number): number | null {
  const others: PlannedBlock[] = placed.filter((b) => b.id !== skipBlockId);
  const all: FixedBlock[] = [
    ...fixed,
    ...others.map((b) => ({ id: b.id, name: b.name, kind: "Appointment" as FixedKind, start: b.start, end: b.end })),
  ];
  const gaps = freeGaps(dayStart, dayEnd, all).filter((g) => g.end - g.start >= duration);
  if (!gaps.length) return null;
  const largest = gaps.reduce((a, b) => (b.end - b.start > a.end - a.start ? b : a));
  const centre = Math.floor((largest.start + largest.end - duration) / 2 / 30) * 30;
  return Math.max(largest.start, Math.min(centre, largest.end - duration));
}

/** Does a candidate placement overlap anything already on the timeline? */
export function placementConflict(dayStart: number, dayEnd: number, fixed: FixedBlock[], placed: PlannedBlock[], skipBlockId: string, start: number, duration: number): boolean {
  if (start < dayStart || start + duration > dayEnd) return true;
  const others: Array<{ start: number; end: number }> = [
    ...fixed.filter((f) => f.end > dayStart && f.start < dayEnd).map((f) => ({ start: Math.max(f.start, dayStart), end: Math.min(f.end, dayEnd) })),
    ...placed.filter((b) => b.id !== skipBlockId).map((b) => ({ start: b.start, end: b.end })),
  ];
  return others.some((o) => start < o.end && start + duration > o.start);
}

/** Move every task after `movedStart` so nothing overlaps, keeping order. */
export function settle(dayStart: number, dayEnd: number, fixed: FixedBlock[], tasks: Task[], starts: Map<string, number>): DayPlan {
  const gaps = freeGaps(dayStart, dayEnd, fixed);
  const order = tasks
    .map((task, index) => ({ task, index }))
    .sort((a, b) => (starts.get(a.task.id) ?? Infinity) - (starts.get(b.task.id) ?? Infinity) || a.index - b.index);
  const placed: PlannedBlock[] = [];
  const unscheduled: Task[] = [];
  const occupied: Array<{ start: number; end: number }> = fixed
    .filter((f) => f.end > dayStart && f.start < dayEnd)
    .map((f) => ({ start: Math.max(f.start, dayStart), end: Math.min(f.end, dayEnd) }));
  for (const { task } of order) {
    const wanted = starts.get(task.id);
    let start = wanted !== undefined && !occupied.some((o) => wanted < o.end && wanted + task.duration > o.start) && wanted >= dayStart && wanted + task.duration <= dayEnd
      ? wanted
      : -1;
    if (start === -1) {
      // find earliest free spot
      for (const gap of gaps) {
        if (gap.end - gap.start < task.duration) continue;
        let cursor = gap.start;
        let moved = true;
        while (moved) {
          moved = false;
          for (const o of occupied) {
            if (cursor < o.end && cursor + task.duration > o.start) {
              cursor = o.end;
              moved = true;
            }
          }
        }
        if (cursor + task.duration <= gap.end) {
          start = cursor;
          break;
        }
      }
    }
    if (start === -1) {
      unscheduled.push(task);
    } else {
      occupied.push({ start, end: start + task.duration });
      placed.push({ kind: "task", id: `plan-${task.id}`, taskId: task.id, name: task.title, start, end: start + task.duration, priority: task.priority });
    }
  }
  for (const f of fixed) {
    if (f.end > dayStart && f.start < dayEnd) {
      placed.push({ kind: "fixed", id: `plan-fixed-${f.id}`, name: f.name, fixedKind: f.kind, start: Math.max(f.start, dayStart), end: Math.min(f.end, dayEnd) });
    }
  }
  placed.sort((a, b) => a.start - b.start);
  return { blocks: placed, unscheduled };
}

export function minutesOf(total: number): string {
  return `${total} min`;
}
