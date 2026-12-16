"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  buildPlan,
  formatTime,
  isValidDuration,
  largestGapCentre,
  durationMinutes,
  durationMessage,
  parseTime,
  placementConflict,
  settle,
  type DayPlan,
  type FixedBlock,
  type FixedKind,
  type PlannedBlock,
  type Task,
} from "@/lib/planner";
import type { UiStrings } from "@/lib/ui-strings";

// The planner: one workbench for the whole job. Left, what the visitor
// gives (the day window, fixed blocks, the task inbox); right, the timeline
// the engine draws. Everything stays in the browser; the plan is kept in
// this browser's local storage so a reload brings it back.

const STORAGE_KEY = "tbp-plan-v1";

type Persisted = {
  date: string;
  dayStart: string;
  dayEnd: string;
  fixed: FixedBlock[];
  tasks: Task[];
};

let idCounter = 0;
const nextId = () => `b${Date.now().toString(36)}${(idCounter++).toString(36)}`;

const PRIORITY_FALLBACK: Record<1 | 2 | 3, string> = { 1: "High", 2: "Medium", 3: "Low" };

function priorityLabel(priority: 1 | 2 | 3, t: UiStrings): string {
  return priority === 1 ? t.priorityHigh : priority === 2 ? t.priorityMedium : t.priorityLow;
}

const SAMPLE_DATE = () => new Date().toISOString().slice(0, 10);

export default function DayPlanner({ ui: t }: { ui: UiStrings }) {
  const [date, setDate] = useState(SAMPLE_DATE());
  const [dayStart, setDayStart] = useState("09:00");
  const [dayEnd, setDayEnd] = useState("17:00");
  const [fixed, setFixed] = useState<FixedBlock[]>([]);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [plan, setPlan] = useState<DayPlan | null>(null);
  const [state, setState] = useState<"idle" | "working" | "success" | "error">("idle");
  const [status, setStatus] = useState<string>(t.taskEmpty);
  const [fixedTitle, setFixedTitle] = useState("");
  const [fixedKind, setFixedKind] = useState<FixedKind>("Appointment");
  const [fixedStart, setFixedStart] = useState("");
  const [fixedEnd, setFixedEnd] = useState("");
  const [moreOpen, setMoreOpen] = useState(false);
  // The opening example: the required fields start filled so the first press
  // of "Plan my day" already schedules a real task instead of erroring.
  const [taskTitle, setTaskTitle] = useState("Write report");
  const [taskDuration, setTaskDuration] = useState("60");
  const [taskPriority, setTaskPriority] = useState("1");
  const [restored, setRestored] = useState(false);
  const timelineRef = useRef<HTMLDivElement>(null);
  const printSheetRef = useRef<HTMLDivElement>(null);
  const trackRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<{ id: string; startY: number; start: number; duration: number; delta: number } | null>(null);
  const [dragging, setDragging] = useState<{ id: string; px: number } | null>(null);

  // Pointer drag: press a task block, drag it along the track, release to
  // place it. Snap to 5 minutes; a spot that conflicts stays where it was.
  function onBlockPointerDown(event: React.PointerEvent, block: PlannedBlock) {
    if (block.kind !== "task") return;
    if ((event.target as HTMLElement).closest("input")) return;
    const track = trackRef.current;
    if (!track || !plan) return;
    dragRef.current = {
      id: block.id,
      startY: event.clientY,
      start: block.start,
      duration: block.end - block.start,
      delta: 0,
    };
    (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
  }

  function onBlockPointerMove(event: React.PointerEvent) {
    const d = dragRef.current;
    const track = trackRef.current;
    if (!d || !track || d.id !== (event.currentTarget as HTMLElement).dataset.blockId) return;
    const pointer = axis.at(d.start) + event.clientY - d.startY;
    let delta = Math.round((axis.minute(pointer) - d.start) / 5) * 5;
    if (d.start + delta < dayStartMin) delta = dayStartMin - d.start;
    if (d.start + delta + d.duration > dayEndMin) delta = dayEndMin - d.duration - d.start;
    d.delta = delta;
    setDragging({ id: d.id, px: axis.at(d.start + delta) - axis.at(d.start) });
  }

  function onBlockPointerUp(event: React.PointerEvent, block: PlannedBlock) {
    const d = dragRef.current;
    dragRef.current = null;
    setDragging(null);
    if (block.kind !== "task") return;
    if (!d || d.id !== block.id || !d.delta) return;
    const target = d.start + d.delta;
    if (placementConflict(dayStartMin, dayEndMin, fixed, plan?.blocks ?? [], block.id, target, block.end - block.start)) {
      setState("error");
      setStatus(`${block.name} doesn't fit at ${formatTime(target)}.`);
      return;
    }
    const starts = new Map(
      tasks.map((x) => [x.id, x.id === block.taskId ? target : undefined] as [string, number | undefined]).filter((entry) => entry[1] !== undefined) as Array<[string, number]>,
    );
    const result = settle(dayStartMin, dayEndMin, fixed, tasks, starts);
    setPlan(result);
    setState("success");
    setStatus(`${block.name} sits at ${formatTime(target)}.`);
    persist({ date, dayStart, dayEnd, fixed, tasks });
  }

  // Bring back what this browser kept, after the inputs' opening values are set.
  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const saved = JSON.parse(raw) as Persisted;
        setFixed(saved.fixed ?? []);
        setTasks(saved.tasks ?? []);
        if (saved.dayStart) setDayStart(saved.dayStart);
        if (saved.dayEnd) setDayEnd(saved.dayEnd);
        if (saved.date) setDate(saved.date);
        setPlan(buildPlan(parseTime(saved.dayStart) ?? 540, parseTime(saved.dayEnd) ?? 720, saved.fixed ?? [], saved.tasks ?? []));
        setStatus(saved.tasks?.length ? t.planAction : t.taskEmpty);
        if (saved.tasks?.length) setState("success");
        setRestored(true);
      }
    } catch {
      /* a kept plan this browser can't read is simply dropped */
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const persist = useCallback((next: Persisted) => {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch {
      /* private mode keeps the plan for this visit only */
    }
  }, []);

  const dayStartMin = parseTime(dayStart) ?? 540;
  const dayEndMin = parseTime(dayEnd) ?? 720;
  const validDay = dayEndMin > dayStartMin;
  // A single filled task row already gives the planner something to schedule.
  const rowDuration = durationMinutes(taskDuration);
  const rowValid = taskTitle.trim().length > 0 && rowDuration !== null && isValidDuration(rowDuration);
  const canPlan = validDay && (tasks.length > 0 || rowValid);
  // Scale short events locally. The same axis maps hour marks, pointer motion
  // and card positions, including simultaneous fixed commitments.
  const hasPlan = Boolean(plan && (tasks.length || fixed.length));
  const [compact, setCompact] = useState(false);
  useEffect(() => {
    const target = timelineRef.current;
    if (!target || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(([entry]) => setCompact(entry.contentRect.width < 392));
    observer.observe(target);
    return () => observer.disconnect();
  }, [hasPlan]);
  const axis = useMemo(() => {
    const blocks = plan?.blocks ?? [];
    const start = Math.min(dayStartMin, ...blocks.map(b => b.start));
    const end = Math.max(start + 1, dayEndMin, ...blocks.map(b => b.end));
    const offsets = new Array<number>(end - start + 1).fill(0);
    const lanes = new Map<string, { top: number; height: number }>();
    let cursor = start;
    let y = 0;
    const extend = (minute: number, pixels: number) => {
      const step = pixels / Math.max(1, minute - cursor);
      while (cursor < minute) offsets[++cursor - start] = y += step;
    };
    const scale = Math.max(.9, 380 / (end - start));
    for (let i = 0; i < blocks.length;) {
      const first = blocks[i].start;
      extend(first, (first - cursor) * scale);
      let until = first;
      let size = 0;
      do {
        const block = blocks[i++];
        const min = block.kind === "task" && compact ? 124 : 84;
        const slot = Math.max(min, (block.end - block.start) * scale);
        lanes.set(block.id, { top: y + size + 3, height: slot - 6 });
        size += slot;
        until = Math.max(until, block.end);
      } while (i < blocks.length && blocks[i].start < until);
      extend(until, size);
    }
    extend(end, (end - cursor) * scale);
    const at = (m: number) => offsets[Math.min(end, Math.max(start, m)) - start];
    const minute = (px: number) => {
      const i = offsets.findIndex(v => v >= px);
      return i < 0 ? end : i === 0 ? start : start + i - 1 + (px - offsets[i - 1]) / (offsets[i] - offsets[i - 1]);
    };
    return { at, minute, lanes, height: Math.ceil(y) + 34 };
  }, [dayStartMin, dayEndMin, plan, compact]);

  const addFixed = useCallback(() => {
    const name = fixedTitle.trim();
    const s = parseTime(fixedStart);
    const e = parseTime(fixedEnd);
    if (!name || s === null || e === null) {
      setState("error");
      setStatus(t.errorMissingFixed);
      return;
    }
    if (e <= s || s < dayStartMin || e > dayEndMin) {
      setState("error");
      setStatus(t.errorFixedTimes);
      return;
    }
    const next: FixedBlock = { id: nextId(), name, kind: fixedKind, start: s, end: e };
    const nextFixed = [...fixed, next];
    setFixed(nextFixed);
    setPlan(buildPlan(dayStartMin, dayEndMin, nextFixed, tasks));
    setState("success");
    setStatus(`${name} holds ${formatTime(s)}–${formatTime(e)}.`);
    persist({ date, dayStart, dayEnd, fixed: nextFixed, tasks });
  }, [fixedTitle, fixedStart, fixedEnd, fixedKind, fixed, tasks, dayStartMin, dayEndMin, dayStart, dayEnd, date, t, persist]);

  // Reveal newly loaded appointments. A manual fold leaves the current timeline intact.
  useEffect(() => {
    if (fixedTitle.trim() || fixedStart || fixedEnd || fixed.length) setMoreOpen(true);
  }, [fixedTitle, fixedStart, fixedEnd, fixed]);

  const addTask = useCallback(() => {
    const title = taskTitle.trim();
    const duration = durationMinutes(taskDuration);
    if (!title) {
      setState("error");
      setStatus(t.errorMissingTitle);
      return;
    }
    if (duration === null || !isValidDuration(duration)) {
      setState("error");
      setStatus(durationMessage);
      return;
    }
    const priority = (Math.min(Math.max(Number(taskPriority) || 1, 1), 3) as 1 | 2 | 3);
    const next: Task = { id: nextId(), title, duration, priority };
    const nextTasks = [...tasks, next];
    setTasks(nextTasks);
    setPlan(buildPlan(dayStartMin, dayEndMin, fixed, nextTasks));
    setState("success");
    setStatus(`${title} — ${duration} min, ${priorityLabel(priority, t).toLowerCase()} priority.`);
    persist({ date, dayStart, dayEnd, fixed, tasks: nextTasks });
  }, [taskTitle, taskDuration, taskPriority, tasks, fixed, dayStartMin, dayEndMin, dayStart, dayEnd, date, t, persist]);

  const loadSample = useCallback(() => {
    const s = 9 * 60;
    const e = 17 * 60;
    const sampleFixed: FixedBlock[] = [
      { id: nextId(), name: "Dentist", kind: "Appointment", start: 10 * 60, end: 11 * 60 },
    ];
    const sampleTasks: Task[] = [
      { id: nextId(), title: "Write report", duration: 60, priority: 1 },
    ];
    setDate(SAMPLE_DATE());
    setDayStart("09:00");
    setDayEnd("17:00");
    setTaskTitle("Write report");
    setTaskDuration("60");
    setTaskPriority("1");
    setFixedTitle("");
    setFixedStart("");
    setFixedEnd("");
    setFixed(sampleFixed);
    setTasks(sampleTasks);
    setPlan(buildPlan(s, e, sampleFixed, sampleTasks));
    setState("success");
    setStatus(t.sampleDone);
    persist({ date: SAMPLE_DATE(), dayStart: "09:00", dayEnd: "17:00", fixed: sampleFixed, tasks: sampleTasks });
  }, [t, persist]);

  const runPlan = useCallback(() => {
    if (!canPlan) {
      const firstEmpty = document.querySelector<HTMLElement>('[data-tool-input="tasktitle"]');
      firstEmpty?.focus();
      setState("error");
      setStatus(t.errorPlanNeedsTask);
      return;
    }
    // A brief "working" tick between idle and the result so the run has a
    // visible start and finish (and the funnel counts the tool being used).
    setState("working");
    window.setTimeout(() => {
      let nextTasks = tasks;
      if (!tasks.length) {
        // The visitor typed a task without pressing Add: take the row as it stands.
        const priority = (Math.min(Math.max(Number(taskPriority) || 1, 1), 3) as 1 | 2 | 3);
        nextTasks = [{ id: nextId(), title: taskTitle.trim(), duration: rowDuration as number, priority }];
        setTasks(nextTasks);
      }
      const result = buildPlan(dayStartMin, dayEndMin, fixed, nextTasks);
      setPlan(result);
      setState("success");
      const fitted = nextTasks.length - result.unscheduled.length;
      setStatus(
        result.unscheduled.length
          ? `${fitted} of ${nextTasks.length} tasks placed; ${result.unscheduled.length} ${result.unscheduled.length === 1 ? "needs" : "need"} another day.`
          : `${nextTasks.length === 1 ? "Your task fits" : "All " + nextTasks.length + " tasks fit"} between ${formatTime(dayStartMin)} and ${formatTime(dayEndMin)}.`,
      );
      window.requestAnimationFrame(() => timelineRef.current?.scrollIntoView({ block: "nearest" }));
      persist({ date, dayStart, dayEnd, fixed, tasks: nextTasks });
    }, 60);
  }, [canPlan, dayStartMin, dayEndMin, fixed, tasks, t, taskTitle, taskDuration, taskPriority, rowDuration, date, dayStart, dayEnd, persist]);

  // Keyboard: a selected block moves by 15 minutes; Delete unschedules it.
  const onBlockKeyDown = useCallback(
    (event: React.KeyboardEvent, block: PlannedBlock) => {
      if (block.kind !== "task") return;
      const task = tasks.find((x) => x.id === block.taskId);
      if (!task) return;
      if (event.key === "Delete" || event.key === "Backspace") {
        event.preventDefault();
        const starts = new Map<string, number>();
        const result = settle(dayStartMin, dayEndMin, fixed, tasks.filter((x) => x.id !== task.id), starts);
        const nextTasks = tasks.filter((x) => x.id !== task.id);
        setTasks(nextTasks);
        setPlan(result);
        setState("success");
        setStatus(`${task.title} is back in the inbox.`);
        persist({ date, dayStart, dayEnd, fixed, tasks: nextTasks });
        return;
      }
      let delta = 0;
      if (event.key === "ArrowUp") delta = -15;
      else if (event.key === "ArrowDown") delta = 15;
      else if (event.key === "ArrowLeft") delta = -30;
      else if (event.key === "ArrowRight") delta = 30;
      else return;
      event.preventDefault();
      const target = block.start + delta;
      if (placementConflict(dayStartMin, dayEndMin, fixed, plan?.blocks ?? [], block.id, target, task.duration)) return;
      const starts = new Map(tasks.map((x) => [x.id, x.id === task.id ? target : undefined] as [string, number | undefined]).filter(([, v]) => v !== undefined) as Array<[string, number]>);
      const result = settle(dayStartMin, dayEndMin, fixed, tasks, starts);
      setPlan(result);
      setState("success");
      setStatus(`${task.title} moved to ${formatTime(target)}.`);
      persist({ date, dayStart, dayEnd, fixed, tasks });
    },
    [tasks, fixed, plan, dayStartMin, dayEndMin, dayStart, dayEnd, date, t, persist],
  );

  // Editing a block's start time: a readable time inside the day moves the
  // block; an empty or unreadable one floats the block to the middle of the
  // largest free gap.
  const onBlockStartCommit = useCallback(
    (event: React.SyntheticEvent<HTMLInputElement>, block: PlannedBlock) => {
      if (block.kind !== "task") return;
      const task = tasks.find((x) => x.id === block.taskId);
      if (!task) return;
      const raw = (event.target as HTMLInputElement).value;
      const parsed = raw.trim() ? parseTime(raw) : null;
      let target: number | null = null;
      if (parsed !== null && !placementConflict(dayStartMin, dayEndMin, fixed, plan?.blocks ?? [], block.id, parsed, task.duration)) {
        target = parsed;
      } else {
        target = largestGapCentre(dayStartMin, dayEndMin, fixed, plan?.blocks ?? [], block.id, task.duration);
      }
      if (target === null) {
        setState("error");
        setStatus(t.errorFixedTimes);
        return;
      }
      const starts = new Map(tasks.map((x) => [x.id, x.id === task.id ? target as number : undefined] as [string, number | undefined]).filter(([, v]) => v !== undefined) as Array<[string, number]>);
      const result = settle(dayStartMin, dayEndMin, fixed, tasks, starts);
      setPlan(result);
      setState("success");
      setStatus(`${task.title} sits at ${formatTime(target)}.`);
      persist({ date, dayStart, dayEnd, fixed, tasks });
    },
    [tasks, fixed, plan, dayStartMin, dayEndMin, dayStart, dayEnd, date, t, persist],
  );

  const removeTask = useCallback(
    (id: string) => {
      const nextTasks = tasks.filter((x) => x.id !== id);
      setTasks(nextTasks);
      setPlan(buildPlan(dayStartMin, dayEndMin, fixed, nextTasks));
      setState(nextTasks.length ? "success" : "idle");
      setStatus(nextTasks.length ? "Task removed." : t.taskEmpty);
      persist({ date, dayStart, dayEnd, fixed, tasks: nextTasks });
    },
    [tasks, fixed, dayStartMin, dayEndMin, dayStart, dayEnd, date, t, persist],
  );

  const removeFixed = useCallback(
    (id: string) => {
      const nextFixed = fixed.filter((x) => x.id !== id);
      setFixed(nextFixed);
      setPlan(buildPlan(dayStartMin, dayEndMin, nextFixed, tasks));
      setStatus("Fixed block removed.");
      persist({ date, dayStart, dayEnd, fixed: nextFixed, tasks });
    },
    [fixed, tasks, dayStartMin, dayEndMin, dayStart, dayEnd, date, persist],
  );

  const onDayWindowCommit = useCallback(() => {
    if (!validDay) return;
    if (plan) setPlan(buildPlan(dayStartMin, dayEndMin, fixed, tasks));
    persist({ date, dayStart, dayEnd, fixed, tasks });
  }, [validDay, plan, dayStartMin, dayEndMin, fixed, tasks, dayStart, dayEnd, date, persist]);

  const hours = useMemo(() => {
    const rows: number[] = [];
    for (let m = Math.ceil(dayStartMin / 60) * 60; m <= dayEndMin; m += 60) rows.push(m);
    return rows;
  }, [dayStartMin, dayEndMin]);

  const printBlank = useCallback(() => {
    const sheet = printSheetRef.current;
    if (!sheet) return;
    sheet.setAttribute("data-sheet-mode", "blank");
    sheet.innerHTML = "";
    const h = document.createElement("h1");
    h.textContent = t.printBlankTitle;
    sheet.appendChild(h);
    const start = parseTime(dayStart) ?? 540;
    const end = parseTime(dayEnd) ?? 1020;
    const table = document.createElement("table");
    const head = table.createTHead().insertRow();
    for (const label of [t.printFixedColumn, t.printPlanColumn]) {
      const th = document.createElement("th");
      th.textContent = label;
      head.appendChild(th);
    }
    const body = table.createTBody();
    for (let m = start; m < end; m += 30) {
      const row = body.insertRow();
      row.insertCell().textContent = formatTime(m);
      row.insertCell().textContent = "";
    }
    sheet.appendChild(table);
    const notes = document.createElement("p");
    notes.textContent = `${t.printNotes}: ________________________________________________`;
    sheet.appendChild(notes);
    const foot = document.createElement("footer");
    foot.textContent = t.printFooter;
    sheet.appendChild(foot);
    window.print();
  }, [dayStart, dayEnd, t]);

  const printPlan = useCallback(() => {
    const sheet = printSheetRef.current;
    if (!sheet) return;
    if (!plan || !plan.blocks.length) {
      printBlank();
      return;
    }
    sheet.setAttribute("data-sheet-mode", "plan");
    sheet.innerHTML = "";
    const h = document.createElement("h1");
    h.textContent = `${t.printSheetTitle} — ${date}`;
    sheet.appendChild(h);
    const table = document.createElement("table");
    const head = table.createTHead().insertRow();
    for (const label of [t.printFixedColumn, t.printPlanColumn]) {
      const th = document.createElement("th");
      th.textContent = label;
      head.appendChild(th);
    }
    const body = table.createTBody();
    for (const block of plan.blocks) {
      const row = body.insertRow();
      row.insertCell().textContent = `${formatTime(block.start)}–${formatTime(block.end)}`;
      row.insertCell().textContent = block.kind === "fixed" ? `${block.name} (${block.fixedKind})` : block.name;
    }
    if (plan.unscheduled.length) {
      const carry = body.insertRow();
      carry.insertCell().textContent = t.printUnscheduledHeading;
      carry.insertCell().textContent = plan.unscheduled.map((x) => `${x.title} (${x.duration} min)`).join("; ");
    }
    sheet.appendChild(table);
    const foot = document.createElement("footer");
    foot.textContent = t.printFooter;
    sheet.appendChild(foot);
    window.print();
  }, [plan, date, dayStart, dayEnd, printBlank, t]);

  return (
    <div
      className="tbp"
      data-capability="day-planner"
      data-operation="tool-spec"
      data-state={state === "idle" && !plan ? "idle" : state}
    >
      <div className="tbp-grid">
        <div className="tbp-inputs">
          <div className="tbp-row tbp-row-day">
            <div className="tbp-field">
              <label htmlFor="tbp-date">{t.dateLabel}</label>
              <input id="tbp-date" type="date" data-tool-input="tbdate" value={date} onChange={(e) => setDate(e.target.value)} onBlur={onDayWindowCommit} />
            </div>
            <div className="tbp-field">
              <label htmlFor="tbp-start">{t.dayStartLabel}</label>
              <input id="tbp-start" type="time" data-tool-input="tbstart" value={dayStart} onChange={(e) => setDayStart(e.target.value)} onBlur={onDayWindowCommit} />
            </div>
            <div className="tbp-field">
              <label htmlFor="tbp-end">{t.dayEndLabel}</label>
              <input id="tbp-end" type="time" data-tool-input="tbend" value={dayEnd} onChange={(e) => setDayEnd(e.target.value)} onBlur={onDayWindowCommit} />
            </div>
          </div>

          <fieldset className="tbp-list">
            <legend>{t.taskLegend}</legend>
            <div className="tbp-row tbp-row-task">
              <div className="tbp-field tbp-field-title">
                <label htmlFor="tbp-task-title">{t.taskTitleLabel}</label>
                <input id="tbp-task-title" type="text" data-tool-input="tasktitle" value={taskTitle} onChange={(e) => setTaskTitle(e.target.value)} />
              </div>
              <div className="tbp-field">
                <label htmlFor="tbp-task-duration">{t.taskDurationLabel}</label>
                <input id="tbp-task-duration" type="number" min={5} max={480} step={5} data-tool-input="tbtaskduration" value={taskDuration} onChange={(e) => setTaskDuration(e.target.value)} />
              </div>
              <div className="tbp-field">
                <label htmlFor="tbp-task-priority">{t.taskPriorityLabel}</label>
                <select id="tbp-task-priority" data-tool-input="tbtaskpriority" value={taskPriority} onChange={(e) => setTaskPriority(e.target.value)}>
                  <option value="1">{t.priorityHigh}</option>
                  <option value="2">{t.priorityMedium}</option>
                  <option value="3">{t.priorityLow}</option>
                </select>
              </div>
              <button type="button" className="tbp-add" onClick={addTask}>
                {t.addTask}
              </button>
            </div>
            {tasks.length ? (
              <ul className="tbp-kept">
                {tasks.map((task) => (
                  <li key={task.id}>
                    <span className={`tbp-tag tbp-tag-p${task.priority}`}>{priorityLabel(task.priority, t)}</span>
                    <strong>{task.title}</strong>
                    <span>{task.duration} min</span>
                    <button type="button" className="tbp-x" aria-label={t.ariaRemoveTask + " " + task.title} onClick={() => removeTask(task.id)}>
                      ×
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="tbp-empty">{t.taskEmpty}</p>
            )}
          </fieldset>


          {status !== t.taskEmpty ? <p className="tbp-status" role="status">{status}</p> : null}

          <div className="capability-actions">
            <button
              type="button"
              className="tbp-primary"
              data-jtbd-action="plan-day"
              aria-disabled={!canPlan}
              onClick={runPlan}
            >
              {canPlan ? t.planAction : t.planNotReady}
            </button>
            <button type="button" className="tbp-quiet" data-shipsite-example onClick={loadSample}>
              {t.sampleLabel}
            </button>
            <p className="tbp-hint" data-shipsite-example-credit>{t.sampleCredit}</p>
          </div>

          <details className="tbp-more tbp-fixed-options" open={moreOpen} onToggle={(e) => setMoreOpen(e.currentTarget.open)}>
            <summary>
              <strong>{t.moreOptionsLabel}{fixed.length ? " (" + fixed.length + ")" : ""}</strong>
            </summary>
            <fieldset className="tbp-list">
              <legend className="tbp-sr">{t.fixedLegend}</legend>
            <div className="tbp-row tbp-row-fixed">
              <div className="tbp-field">
                <label htmlFor="tbp-fixed-title">{t.fixedTitleLabel}</label>
                <input id="tbp-fixed-title" type="text" data-tool-input="fixedtitle" value={fixedTitle} onChange={(e) => setFixedTitle(e.target.value)} />
              </div>
              <div className="tbp-field">
                <label htmlFor="tbp-fixed-kind">{t.fixedTypeLabel}</label>
                <select id="tbp-fixed-kind" data-tool-input="tbfixedtype" value={fixedKind} onChange={(e) => setFixedKind(e.target.value as FixedKind)}>
                  <option value="Appointment">{t.fixedTypeAppointment}</option>
                  <option value="Break">{t.fixedTypeBreak}</option>
                </select>
              </div>
              <div className="tbp-field">
                <label htmlFor="tbp-fixed-start">{t.fixedStartLabel}</label>
                <input id="tbp-fixed-start" type="time" data-tool-input="tbfixedstart" value={fixedStart} onChange={(e) => setFixedStart(e.target.value)} />
              </div>
              <div className="tbp-field">
                <label htmlFor="tbp-fixed-end">{t.fixedEndLabel}</label>
                <input id="tbp-fixed-end" type="time" data-tool-input="tbfixedend" value={fixedEnd} onChange={(e) => setFixedEnd(e.target.value)} />
              </div>
              <button type="button" className="tbp-add tbp-add-fixed" onClick={addFixed}>
                {t.addFixed}
              </button>
            </div>
            {fixed.length ? (
              <ul className="tbp-kept">
                {fixed.map((f) => (
                  <li key={f.id}>
                    <span className={`tbp-tag tbp-tag-${f.kind.toLowerCase()}`}>{f.kind}</span>
                    <strong>{f.name}</strong>
                    <span>
                      {formatTime(f.start)}–{formatTime(f.end)}
                    </span>
                    <button type="button" className="tbp-x" aria-label={t.ariaRemoveFixed + " " + f.name} onClick={() => removeFixed(f.id)}>
                      ×
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="tbp-empty">{t.fixedEmpty}</p>
            )}
            </fieldset>
          </details>

        </div>

        {plan && hasPlan ? (
          <div className="tbp-result" ref={timelineRef}>
            <div data-tool-output="">
              <div className="tbp-timeline" data-compact={compact || undefined} style={{ height: axis.height }} role="region" aria-label={t.timelineLabel}>
                <div className="tbp-hours" aria-hidden="true">
                  {hours.map((h) => (
                    <span key={h} style={{ top: axis.at(h) }}>
                      {formatTime(h)}
                    </span>
                  ))}
                </div>
                <div className="tbp-track" ref={trackRef}>
                  {plan.blocks.map((block) => {
                    const { top, height } = axis.lanes.get(block.id)!;
                    const dragOffset = dragging && dragging.id === block.id ? dragging.px : 0;
                    return (
                      <div
                        key={block.id}
                        data-block-id={block.id}
                        data-dragging={dragOffset ? "" : undefined}
                        onPointerDown={(e) => onBlockPointerDown(e, block)}
                        onPointerMove={onBlockPointerMove}
                        onPointerUp={(e) => onBlockPointerUp(e, block)}
                        onPointerCancel={() => {
                          dragRef.current = null;
                          setDragging(null);
                        }}
                        className={`tbp-block tbp-${block.kind}${block.kind === "fixed" ? ` tbp-fixed-${block.fixedKind.toLowerCase()}` : ""}`}
                        style={{ top, height, transform: dragOffset ? `translateY(${dragOffset}px)` : undefined }}
                        tabIndex={block.kind === "task" ? 0 : undefined}
                        role={block.kind === "task" ? "button" : undefined}
                        onKeyDown={(e) => onBlockKeyDown(e, block)}
                        aria-label={
                          block.kind === "task"
                            ? `${block.name}, ${formatTime(block.start)} to ${formatTime(block.end)}. ${t.ariaMoveBlock}`
                            : undefined
                        }
                      >
                        <span className="tbp-block-name" title={block.name}>{block.name}</span>
                        <span className="tbp-block-time">
                          {formatTime(block.start)}–{formatTime(block.end)}
                        </span>
                        {block.kind === "task" ? (
                          <input
                            className="tbp-block-start"
                            type="time"
                            data-block-start=""
                            aria-label={`${block.name} start time`}
                            defaultValue={formatTime(block.start)}
                            key={`${block.id}-${block.start}`}
                            onBlur={(e) => onBlockStartCommit(e, block)}
                            onChange={(e) => {
                              // A cleared value must commit even when the edit
                              // never focused the input (no blur follows it).
                              if (!e.target.value.trim()) onBlockStartCommit(e, block);
                            }}
                            onKeyDown={(e) => {
                              if (e.key === "Enter") (e.target as HTMLInputElement).blur();
                              e.stopPropagation();
                            }}
                          />
                        ) : null}
                      </div>
                    );
                  })}
                </div>
              </div>
              <div className="tbp-unscheduled">
                <h3>{t.unscheduledTitle}</h3>
                {plan.unscheduled.length ? (
                  <ul>
                    {plan.unscheduled.map((task) => (
                      <li key={task.id}>
                        {task.title} · {task.duration} min
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p>{t.unscheduledEmpty}</p>
                )}
              </div>
              <p className="tbp-note">{t.keyboardHint}</p>
            </div>
          </div>
        ) : null}
      </div>

      <div className="tbp-print-action" data-capability="print-day-plan" data-operation="print-day-plan" data-state="idle">
        <div className="tbp-print-actions">
          <button type="button" className="tbp-quiet" data-shipsite-export onClick={printBlank}>{t.printBlank}</button>
          <button type="button" className="tbp-quiet" data-shipsite-export onClick={printPlan}>{t.printPlan}</button>
        </div>
        <div ref={printSheetRef} className="tbp-print-sheet" data-print-sheet="" data-tool-output="" />
      </div>
      {restored ? <span className="tbp-sr">{t.syncSaveState}</span> : null}
    </div>
  );
}
