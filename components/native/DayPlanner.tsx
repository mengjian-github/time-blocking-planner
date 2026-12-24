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
  // The row whose start-time field a click on its timeline block opened.
  const [editingId, setEditingId] = useState<string | null>(null);

  // Highlighted row goes out when the visitor edits anywhere else (typing,
  // tabbing, clicking another control). A click on that same field keeps the
  // highlight in place — the handler records what it touched and returns early
  // when the next pointerdown is already inside it.
  const editingRowRef = useRef<HTMLElement | null>(null);
  const editingRowJustActivatedRef = useRef(false);
  useEffect(() => {
    function clear() {
      setEditingId(null);
    }
    const onPointerDownCapture = (e: PointerEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && editingRowJustActivatedRef.current && editingRowRef.current?.contains(target)) {
        return;
      }
      editingRowJustActivatedRef.current = false;
      editingRowRef.current = null;
      clear();
    };
    const onFocusCapture = (e: FocusEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && editingRowJustActivatedRef.current && editingRowRef.current?.contains(target)) return;
      editingRowJustActivatedRef.current = false;
      editingRowRef.current = null;
      clear();
    };
    document.addEventListener("pointerdown", onPointerDownCapture, true);
    document.addEventListener("focusin", onFocusCapture, true);
    return () => {
      document.removeEventListener("pointerdown", onPointerDownCapture, true);
      document.removeEventListener("focusin", onFocusCapture, true);
    };
  }, []);
  const [fixedTitle, setFixedTitle] = useState("");
  const [fixedKind, setFixedKind] = useState<FixedKind>("Appointment");
  const [fixedStart, setFixedStart] = useState("");
  const [fixedEnd, setFixedEnd] = useState("");
  const [moreOpen, setMoreOpen] = useState(false);
  const sampleBackup = useRef<(Persisted & { plan: DayPlan | null; title: string; duration: string; priority: string }) | null>(null);
  const [demo, setDemo] = useState(false);
  const [showResult, setShowResult] = useState(false);
  // The opening example: the required fields start filled so the first press
  // of "Plan my day" already schedules a real task instead of erroring.
  const [taskTitle, setTaskTitle] = useState("Write report");
  const [taskDuration, setTaskDuration] = useState("60");
  const [taskPriority, setTaskPriority] = useState("1");
  const [restored, setRestored] = useState(false);
  const [notSaved, setNotSaved] = useState(false);
  const readFailed = useRef(false);
  const timelineRef = useRef<HTMLDivElement>(null);
  const printSheetRef = useRef<HTMLDivElement>(null);
  const printSummaryRef = useRef<HTMLParagraphElement>(null);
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
    if (block.kind !== "task") {
      // Fixed blocks and breaks are not draggable, so every press on one is a
      // plain click: open the panel where that block is listed and can be edited.
      setMoreOpen(true);
      requestAnimationFrame(() => {
        document.getElementById("tbp-hours-fixed")?.scrollIntoView({ block: "nearest" });
      });
      return;
    }
    if (!d || d.id !== block.id) return;
    // A plain click, not a drag: open this task where it can be edited.
    if (!d.delta) {
      setEditingId(block.taskId);
      requestAnimationFrame(() => {
        const input = document.getElementById(`tbp-start-${block.taskId}`);
        const row = (input?.closest("li") as HTMLElement | null) ?? null;
        editingRowRef.current = row;
        editingRowJustActivatedRef.current = true;
        row?.scrollIntoView({ block: "center", behavior: "smooth" });
        input?.focus({ preventScroll: true });
      });
      return;
    }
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
        if (saved.tasks?.length || saved.fixed?.length) setTaskTitle("");
        setStatus(t.taskEmpty);
        if (saved.tasks?.length) setState("success");
        setRestored(true);
      }
    } catch {
      // Do not overwrite an existing plan when this tab cannot restore it.
      readFailed.current = true;
      setNotSaved(true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const persist = useCallback((next: Persisted) => {
    if (sampleBackup.current || readFailed.current) return;
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
      setNotSaved(false);
    } catch {
      setNotSaved(true);
    }
  }, []);

  const dayStartMin = parseTime(dayStart) ?? 540;
  const dayEndMin = parseTime(dayEnd) ?? 720;
  const validDay = dayEndMin > dayStartMin;
  // A single filled task row already gives the planner something to schedule.
  const rowDuration = durationMinutes(taskDuration);
  const rowValid = taskTitle.trim().length > 0 && rowDuration !== null && isValidDuration(rowDuration);
  const hasDraft = Boolean(taskTitle.trim());
  const canPlan = validDay && (hasDraft ? rowValid : tasks.length > 0);
  // The clock, blocks and dragging share one linear scale. Editors live in
  // the inbox and concurrent appointments share the horizontal space.
  const hasPlan = Boolean(plan && (tasks.length || fixed.length));
  const displayPlan = hasPlan ? plan : null;
  const axis = useMemo(() => {
    const blocks = plan?.blocks ?? [];
    const start = Math.min(dayStartMin, ...blocks.map(b => b.start));
    const end = Math.max(start + 1, dayEndMin, ...blocks.map(b => b.end));
    const scale = Math.min(3, Math.max(1.3, 480 / (end - start)));
    const at = (m: number) => (m - start) * scale;
    const minute = (px: number) => start + px / scale;
    const lanes = new Map<string, { top: number; height: number; lane: number; count: number }>();
    for (let i = 0; i < blocks.length;) {
      const first = i;
      const until: number[] = [];
      let latest = blocks[i].end;
      do {
        const b = blocks[i++];
        const index = until.findIndex(stop => stop <= b.start);
        const lane = index === -1 ? until.length : index;
        until[lane] = b.end;
        latest = Math.max(latest, b.end);
        lanes.set(b.id, { top: at(b.start), height: at(b.end) - at(b.start), lane, count: 1 });
      } while (i < blocks.length && blocks[i].start < latest);
      for (let j = first; j < i; j++) lanes.get(blocks[j].id)!.count = until.length;
    }
    const compact = blocks.filter(b => {
      const slot = lanes.get(b.id)!;
      return slot.height < 53 || slot.count > 1;
    });
    return { at, minute, lanes, compact, height: Math.ceil(at(end)) + 34 };
  }, [dayStartMin, dayEndMin, plan]);

  useEffect(() => {
    if (!showResult || !hasPlan) return;
    const frame = window.requestAnimationFrame(() => {
      const node = timelineRef.current;
      if (node && node.getBoundingClientRect().top > window.innerHeight * .52) {
        node.scrollIntoView({ block: "start" });
      }
      setShowResult(false);
    });
    return () => window.cancelAnimationFrame(frame);
  }, [showResult, hasPlan]);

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

  // A loaded appointment is already visible on the timeline.
  useEffect(() => {
    if (fixedTitle.trim() || fixedStart || fixedEnd) setMoreOpen(true);
  }, [fixedTitle, fixedStart, fixedEnd]);

  // Printing never leaves a duplicate timeline or a stale sheet in the editor.
  useEffect(() => {
    const sheet = printSheetRef.current;
    const clear = () => {
      sheet?.replaceChildren();
      sheet?.removeAttribute("data-sheet-mode");
    };
    clear();
    printSummaryRef.current?.replaceChildren();
    window.addEventListener("afterprint", clear);
    return () => window.removeEventListener("afterprint", clear);
  }, [date, dayStart, dayEnd, plan]);

  const loadSample = () => {
    const saved = sampleBackup.current;
    if (saved) {
      sampleBackup.current = null;
      setDemo(false);
      setDate(saved.date);
      setDayStart(saved.dayStart);
      setDayEnd(saved.dayEnd);
      setFixed(saved.fixed);
      setTasks(saved.tasks);
      setPlan(saved.plan);
      setTaskTitle(saved.title);
      setTaskDuration(saved.duration);
      setTaskPriority(saved.priority);
      setState(saved.plan ? "success" : "idle");
      setStatus(t.taskEmpty);
      setMoreOpen(false);
      return;
    }
    sampleBackup.current = { date, dayStart, dayEnd, fixed, tasks, plan, title: taskTitle, duration: taskDuration, priority: taskPriority };
    setDemo(true);
    setMoreOpen(false);
    setShowResult(true);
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
    setTaskTitle("");
    setTaskDuration("60");
    setTaskPriority("1");
    setFixed(sampleFixed);
    setTasks(sampleTasks);
    setPlan(buildPlan(s, e, sampleFixed, sampleTasks));
    setState("success");
    setStatus("Sample day. Your own day stays separate.");
  };

  const runPlan = useCallback(() => {
    if (!validDay) {
      setMoreOpen(true);
      setState("error");
      setStatus("Choose an end time after the start time.");
      return;
    }
    if (!canPlan) {
      document.getElementById(hasDraft ? "tbp-task-duration" : "tbp-task-title")?.focus();
      setState("error");
      setStatus(hasDraft ? durationMessage : t.errorPlanNeedsTask);
      return;
    }
    // A brief "working" tick between idle and the result so the run has a
    // visible start and finish (and the funnel counts the tool being used).
    setState("working");
    window.setTimeout(() => {
      let nextTasks = tasks;
      if (hasDraft) {
        // Save the pending row and place all tasks in the same action.
        const priority = (Math.min(Math.max(Number(taskPriority) || 1, 1), 3) as 1 | 2 | 3);
        nextTasks = [...tasks, { id: nextId(), title: taskTitle.trim(), duration: rowDuration as number, priority }];
        setTasks(nextTasks);
        setTaskTitle("");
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
      setShowResult(true);
      persist({ date, dayStart, dayEnd, fixed, tasks: nextTasks });
    }, 60);
  }, [canPlan, validDay, hasDraft, dayStartMin, dayEndMin, fixed, tasks, t, taskTitle, taskDuration, taskPriority, rowDuration, date, dayStart, dayEnd, persist]);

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
        (event.target as HTMLInputElement).value = formatTime(block.start);
        return;
      }
      (event.target as HTMLInputElement).value = formatTime(target);
      if (target === block.start) return;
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
    printSummaryRef.current?.replaceChildren(t.printBlankTitle + " · " + formatTime(start) + "–" + formatTime(end));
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
    if (!plan || (!plan.blocks.length && !plan.unscheduled.length)) return;
    // The full names and all rows stay on paper. The editor only needs a short reminder.
    const preview = plan.blocks.slice(0, 2).map((block) => {
      const chars = Array.from(block.name.trim().replace(/\s+/g, " "));
      const name = chars.length > 24 ? chars.slice(0, 23).join("") + "…" : chars.join("");
      return formatTime(block.start) + " " + name;
    });
    if (plan.blocks.length > 2) preview.push("+" + (plan.blocks.length - 2) + " more");
    if (plan.unscheduled.length) preview.push(plan.unscheduled.length + " unscheduled");
    printSummaryRef.current?.replaceChildren([t.printSheetTitle, ...preview].join(" · "));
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
  }, [plan, date, t]);

  return (
    <div
      className="tbp" data-inbox={tasks.length ? "filled" : "new"}
      data-capability="day-planner"
      data-operation="tool-spec"
      data-state={state === "idle" && !plan ? "idle" : state}
    >
      <div className="tbp-grid">
        <div className="tbp-inputs">
          <fieldset className="tbp-list tbp-task-list">
            <legend className="tbp-sr">{t.taskLegend}</legend>
            <div className="tbp-row tbp-row-task" onKeyDown={(event) => {
              if (event.key === "Enter" && event.target instanceof HTMLInputElement && !event.nativeEvent.isComposing && state !== "working") {
                event.preventDefault();
                runPlan();
              }
            }}>
              <div className="tbp-field tbp-field-title">
                <label htmlFor="tbp-task-title">{t.taskTitleLabel}</label>
                <input id="tbp-task-title" type="text" placeholder={tasks.length ? "Add another task" : "e.g. Write report"} data-tool-input="tasktitle" value={taskTitle} onChange={(e) => setTaskTitle(e.target.value)} />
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
              <button type="button" className="tbp-add tbp-primary" data-jtbd-action="plan-day"
                disabled={state === "working"} onClick={runPlan}>
                {hasDraft || !tasks.length ? t.addTask : t.planAction}
              </button>
            </div>
            {tasks.length ? (
              <ul className="tbp-kept">
                {tasks.map((task) => {
                  const block = plan?.blocks.find(b => b.kind === "task" && b.taskId === task.id);
                  return (
                  <li key={task.id} data-editing={editingId === task.id ? "task" : ""}>
                    <div className="tbp-kept-task">
                      <strong>{task.title}</strong>
                      <span>{task.duration} min · {priorityLabel(task.priority, t)}</span>
                    </div>
                    {block ? <label className="tbp-start-label">
                      Start
                          <input
                            id={`tbp-start-${task.id}`}
                            className="tbp-block-start"
                            type="time"
                            data-block-start=""
                            data-editing={editingId === task.id ? "task" : ""}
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
                    </label> : <span>{t.totalUnscheduled}</span>}
                    <button type="button" className="tbp-x" aria-label={t.ariaRemoveTask + " " + task.title} onClick={() => removeTask(task.id)}>
                      ×
                    </button>
                  </li>
                  );
                })}
              </ul>
            ) : null}
          </fieldset>


          {status !== t.taskEmpty ? <p className="tbp-status" role="status">{status}</p> : null}
          {notSaved && !demo && <p className="tbp-status" role="alert">Not saved. Browser storage is unavailable. Print or copy your plan before leaving this page.</p>}

          <div className="tbp-tools">
          <div className="tbp-settings">
          <details id="tbp-hours-fixed" className="tbp-more tbp-day-options tbp-fixed-options" open={moreOpen} onToggle={(e) => setMoreOpen(e.currentTarget.open)}>
            <summary>
              <strong>Hours &amp; fixed blocks{fixed.length ? " (" + fixed.length + ")" : ""}</strong>
              <span>{date} · {dayStart}–{dayEnd}</span>
            </summary>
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
            {!validDay && <p className="tbp-error" role="alert">Choose an end time after the start time.</p>}
            <fieldset className="tbp-list">
              <legend>{t.fixedLegend}</legend>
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
          <div className="tbp-example">
            <button type="button" className="tbp-quiet" data-shipsite-example onClick={loadSample}>
              {demo ? "Exit sample day" : t.sampleLabel}
            </button>
          </div>
          <div className="tbp-print-action" data-capability="print-day-plan" data-operation="print-day-plan" data-state="idle">
            <div className="tbp-print-actions">
              <button type="button" className="tbp-quiet" data-shipsite-export onClick={printBlank}>{t.printBlank}</button>
              {hasPlan && <button type="button" className="tbp-quiet" data-shipsite-export onClick={printPlan}>{t.printPlan}</button>}
            </div>
            <p ref={printSummaryRef} className="tbp-hint tbp-print-summary" role="status" />
            <div ref={printSheetRef} className="tbp-print-sheet" data-print-sheet="" data-tool-output="" />
          </div>
          </div>
          {demo && <p className="tbp-hint" data-shipsite-example-credit>{t.sampleCredit}</p>}
        </div>

        {displayPlan ? (
          <div className="tbp-result" ref={timelineRef}>
            <div data-tool-output="">
              <div className="tbp-clock-head"><h3>{t.timelineLabel}</h3><span>{date}</span></div>
              {axis.compact.length > 0 && <ul className="tbp-compact-list">
                {axis.compact.map(block => <li key={block.id}>
                  <strong className="tbp-block-name">{block.name}</strong>
                  <span className="tbp-block-time">{formatTime(block.start)}–{formatTime(block.end)}</span>
                </li>)}
              </ul>}
              <div className="tbp-timeline" style={{ height: axis.height }} role="region" aria-label={t.timelineLabel}>
                <div className="tbp-hours" aria-hidden="true">
                  {hours.map((h) => (
                    <span key={h} style={{ top: axis.at(h) }}>
                      {formatTime(h)}
                    </span>
                  ))}
                </div>
                <div className="tbp-track" ref={trackRef}>
                  {displayPlan.blocks.map((block) => {
                    const { top, height, lane, count } = axis.lanes.get(block.id)!;
                    const compact = height < 53 || count > 1;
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
                        style={{ top, height, left: (100 * lane / count) + "%", right: (100 * (count - lane - 1) / count) + "%", transform: dragOffset ? `translateY(${dragOffset}px)` : undefined }}
                        data-dense={compact || undefined}
                        title={`${block.name} · ${formatTime(block.start)}–${formatTime(block.end)}`}
                        tabIndex={block.kind === "task" ? 0 : undefined}
                        role={block.kind === "task" ? "button" : undefined}
                        onKeyDown={(e) => onBlockKeyDown(e, block)}
                        aria-label={
                          block.kind === "task"
                            ? `${block.name}, ${formatTime(block.start)} to ${formatTime(block.end)}. ${t.ariaMoveBlock}`
                            : undefined
                        }
                      >
                        {!compact ? <>
                        <span className="tbp-block-name" title={block.name}>{block.name}</span>
                        <span className="tbp-block-time">
                          {formatTime(block.start)}–{formatTime(block.end)}
                        </span>
                        </> : height >= 25 ? <span className="tbp-block-name">{block.name}</span> : null}
                      </div>
                    );
                  })}
                </div>
              </div>
              {displayPlan.unscheduled.length > 0 && <div className="tbp-unscheduled">
                <h3>{t.unscheduledTitle}</h3>
                  <ul>
                    {displayPlan.unscheduled.map((task) => (
                      <li key={task.id}>
                        {task.title} · {task.duration} min
                      </li>
                    ))}
                  </ul>
              </div>}
              <p className="tbp-note">{t.keyboardHint}</p>
            </div>
          </div>
        ) : null}
      </div>


      {restored && !notSaved ? <span className="tbp-sr">{t.syncSaveState}</span> : null}
    </div>
  );
}
