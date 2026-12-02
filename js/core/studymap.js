// CFI → CFA Level II study map: which CFI course supports which Level II module, in a phased
// study path (builder/studymap.py). This file turns your event log into progress on it.
//
// Progress is its own "cfi" events, latest wins:
//   {kind: "status", course, value: "not_started" | "in_progress" | "done" | null}   (null = automatic)
//   {kind: "score",  course, value: 0–1 | null}   question-bank score on the linked modules afterwards
//   {kind: "item",   key, done}                   a chapter or gap item ticked (keys are unique map-wide)
// Time spent is planner "hours" entries carrying the course id, so a CFI session logged here also
// counts as study time in the planner (and deleting it there takes it off the course).

import { logEvent } from "./events.js";
import { manualHours, saveHours } from "./planner.js";

export const STATUS = { not_started: "Not started", in_progress: "In progress", done: "Done" };
export const SUPPORT = { strong: ["●", "Strong"], partial: ["◐", "Partial"], context: ["○", "Context"], none: ["—", "Curriculum only"] };

/** Everything you have recorded against the map. */
export function mapProgress(events) {
  const status = new Map(), score = new Map(), items = new Map(), minutes = new Map();
  for (const e of events) {
    if (e.type !== "cfi") continue;
    const p = e.payload;
    if (p.kind === "status") status.set(p.course, p.value ?? null);
    else if (p.kind === "score") score.set(p.course, p.value ?? null);
    else if (p.kind === "item") items.set(p.key, Boolean(p.done));
  }
  const sessions = manualHours(events).filter((h) => h.course);
  for (const h of sessions) minutes.set(h.course, (minutes.get(h.course) ?? 0) + h.minutes);
  return { status, score, items, minutes, sessions };
}

/** One course's state: explicit status wins, else derived from ticks and time spent. */
export function courseState(course, prog) {
  const chaptersDone = course.chapters.filter((c) => prog.items.get(c.key)).length;
  const gapsDone = course.gaps.filter((g) => prog.items.get(g.key)).length;
  const minutes = prog.minutes.get(course.id) ?? 0;
  const explicit = prog.status.get(course.id) ?? null;
  const derived = course.chapters.length && chaptersDone === course.chapters.length ? "done"
    : chaptersDone || minutes ? "in_progress" : "not_started";
  const status = explicit ?? derived;
  // Share of the course behind you: done = 1, else chapters ticked (or time against stated hours)
  const fraction = status === "done" ? 1 : status === "not_started" ? 0
    : course.chapters.length ? chaptersDone / course.chapters.length
      : course.hours ? Math.min(0.95, minutes / 60 / course.hours) : 0.5;
  return { status, explicit, derived, chaptersDone, gapsDone, minutes, fraction, score: prog.score.get(course.id) ?? null };
}

/** Every gap item in the map: course gaps plus the curriculum-only gaps of each phase. */
export function allGaps(map) {
  const out = [];
  for (const c of map.courses) for (const g of c.gaps) out.push({ ...g, source: c.title, course: c.id, topic: c.topic, phase: c.phases[0] });
  for (const p of map.phases) for (const block of p.curriculum) for (const g of block.items) out.push({ ...g, source: block.title, course: null, topic: p.title, phase: p.n });
  // The same gap can be listed under two courses sharing a block: count it once
  return [...new Map(out.map((g) => [g.key, g])).values()];
}

/** Headline numbers and the phase-by-phase picture. */
export function mapSummary(map, prog) {
  const states = new Map(map.courses.map((c) => [c.id, courseState(c, prog)]));
  const core = map.courses.filter((c) => c.priority === "core");
  const coreHours = core.reduce((s, c) => s + (c.hours ?? 0), 0);
  const coreHoursDone = core.reduce((s, c) => s + (c.hours ?? 0) * states.get(c.id).fraction, 0);
  const gaps = allGaps(map);
  const phases = map.phases.map((p) => {
    const courses = map.courses.filter((c) => c.phases.includes(p.n));
    const corePh = courses.filter((c) => c.priority === "core" && c.phases[0] === p.n);
    const count = (st) => corePh.filter((c) => states.get(c.id).status === st).length;
    return { ...p, courses, core: corePh.length, done: count("done"), inProgress: count("in_progress"),
      hours: corePh.reduce((s, c) => s + (c.hours ?? 0), 0),
      hoursFinished: corePh.filter((c) => states.get(c.id).status === "done").reduce((s, c) => s + (c.hours ?? 0), 0),
      hoursDone: corePh.reduce((s, c) => s + (c.hours ?? 0) * states.get(c.id).fraction, 0) };
  });
  // Next up: in phase order, a core course already started, else the first one not done
  const ordered = [...core].sort((a, b) => a.phases[0] - b.phases[0]);
  const next = ordered.find((c) => states.get(c.id).status === "in_progress") ?? ordered.find((c) => states.get(c.id).status !== "done") ?? null;
  const current = phases.find((p) => p.core && p.done < p.core) ?? null;
  const spent = [...prog.minutes.values()].reduce((s, m) => s + m, 0) / 60;
  return {
    states, phases, next, current, spent,
    core: core.length, coreDone: core.filter((c) => states.get(c.id).status === "done").length,
    coreHours, coreHoursDone,
    gaps: gaps.length, gapsDone: gaps.filter((g) => prog.items.get(g.key)).length,
  };
}

export const setStatus = (course, value) => logEvent("cfi", { kind: "status", course, value });
export const setScore = (course, value) => logEvent("cfi", { kind: "score", course, value });
export const setItem = (key, done) => logEvent("cfi", { kind: "item", key, done });
/** A study session on a course: a planner hours entry that names the course. */
export const logSession = (course, date, minutes) => saveHours({ date, minutes, note: `CFI · ${course.title}`, course: course.id });
