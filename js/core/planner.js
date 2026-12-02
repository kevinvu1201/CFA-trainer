// The study planner (CFA Level II), after the 300Hours spreadsheet planner: hours planned against
// hours studied per day, the curriculum's readings (read, reviewed, mastery 1-5) and mock scores,
// rolled up into % complete, days ahead/behind and a predicted score.
//
// Two sources feed it, kept apart:
// - what the app records: practice, review and reading time, modules marked finished, per-LOS
//   mastery, in-app mocks (answer / review / time / study / session events);
// - what you log by hand: "planner" events (study hours away from the app, holidays and notes,
//   a reading's read/reviewed/mastery set by you, mocks taken elsewhere). These only change the
//   planner's view; app progress (answers, finished marks, mastery) is never touched by them.
//
// planner payloads (latest event wins per id / date / row):
//   {kind: "hours", id, date, minutes, note, deleted?}   study time away from the app
//   {kind: "day", date, holiday, note, planned?, reason?}  a day's holiday flag (and its name), note, and the
//                                                          planned hours you set for it (null = the weekly plan)
//   {kind: "reading", row, read, reviewed, mastery, note}  overrides; null = follow the app
//   {kind: "mock", id, provider, name, score, date, note, deleted?}  score 0-1

import { localDay } from "./analytics.js";
import { logEvent, uuidv7 } from "./events.js";
import { kvGet, kvSet } from "./store.js";

const DAY = 86_400_000;

/** Defaults from the planner spreadsheet (Settings can change each). */
export const PLANNER = { start: "2026-11-27", hours: 300, exam: "2027-05-01", target: 0.71 };
/** Spreadsheet constants: share of % complete from first reads (the rest is reviews and mocks). */
export const STUDY_SHARE = 0.75;
/** Mastery level 1-5 -> expected score ("Mastery Score Table"). */
export const MASTERY_SCORE = { 1: 0.33, 2: 0.49, 3: 0.65, 4: 0.7, 5: 0.9 };
export const MASTERY_LABEL = { 1: "V Low", 2: "Low", 3: "Avg", 4: "High", 5: "V High" };
/** Mock score expected at each tenth of the study period ("Mock Exam Benchmark Scores"). */
const BENCHMARK = [0.375, 0.425, 0.475, 0.525, 0.565, 0.605, 0.645, 0.675, 0.705, 0.72, 0.725];
/** Time that counts as studying, per event (an answer left open over lunch isn't 2 hours). */
const CAP = { answer: 10 * 60_000, review: 5 * 60_000, time: 30 * 60_000 };
/** A reading counts as reviewed (from the app) once this share of its LOS has been practised. */
const REVIEWED_COVERAGE = 0.8;
/** Readings the curriculum (and the planner) lists module by module: CFA 2027 splits Multiple Regression in four. */
const SPLIT_READINGS = new Set([1]);
const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

const dayTs = (date) => new Date(`${date}T00:00:00`).getTime();
const addDays = (date, n) => {
  const d = new Date(`${date}T12:00:00`);
  d.setDate(d.getDate() + n);
  return localDay(d.getTime());
};
const daysBetween = (a, b) => Math.round((dayTs(b) - dayTs(a)) / DAY);
/** Monday-first weekday index (0 = Mon). */
export const weekdayOf = (date) => (new Date(`${date}T12:00:00`).getDay() + 6) % 7;
export const weekdayName = (date) => WEEKDAYS[weekdayOf(date)];
export { WEEKDAYS };

const normWeek = (week) => (Array.isArray(week) && week.length === 7 ? week : Array(7).fill(null))
  .map((h) => (h === "" || h == null || !Number.isFinite(Number(h)) ? null : Number(h)));

/** Start, exam date, target hours and weekday plan, from settings with the spreadsheet's defaults. */
export function plannerConfig(settings) {
  const week = Array.isArray(settings.planner_week) && settings.planner_week.length === 7 ? settings.planner_week : Array(7).fill(null);
  return {
    start: settings.planner_start || PLANNER.start,
    exam: settings.exam_date || PLANNER.exam,
    examFromSettings: Boolean(settings.exam_date),
    hours: Number(settings.planner_hours) > 0 ? Number(settings.planner_hours) : PLANNER.hours,
    week: normWeek(week),
    // Predicted-score target (0-1) and extra schedule rows after the exam ("Add Rows")
    target: Number(settings.planner_target) > 0 && Number(settings.planner_target) <= 1 ? Number(settings.planner_target) : PLANNER.target,
    extra: Math.max(0, Math.floor(Number(settings.planner_extra_days) || 0)),
    order: Array.isArray(settings.topic_order) ? settings.topic_order : null,
  };
}

// ---------------------------------------------------------------- readings

/**
 * The planner's reading list in curriculum order: one row per reading, except readings the
 * curriculum lists module by module. Each row knows its modules, LOS and share of its topic's weight.
 */
export function plannerRows(manifest) {
  const rows = [];
  for (const t of manifest.topics) {
    for (const r of t.readings) {
      const parts = SPLIT_READINGS.has(r.n) ? r.modules.map((m) => ({ title: m.title, modules: [m] })) : [{ title: r.title, modules: r.modules }];
      for (const p of parts) {
        rows.push({ reading: r.n, topic: t.id, topicName: t.name, topicWeight: t.weight, title: p.title,
          modules: p.modules.map((m) => m.id), los: p.modules.flatMap((m) => m.los) });
      }
    }
  }
  rows.sort((a, b) => a.reading - b.reading || a.modules[0].localeCompare(b.modules[0], undefined, { numeric: true }));
  const perTopic = new Map();
  for (const r of rows) perTopic.set(r.topic, (perTopic.get(r.topic) ?? 0) + 1);
  const totalW = manifest.topics.reduce((s, t) => s + t.weight, 0) || 1;
  return rows.map((r, i) => ({ ...r, row: i + 1, weight: r.topicWeight / totalW / perTopic.get(r.topic) }));
}

/** A mastery estimate (0-1) as the planner's level 1-5: the level whose score is nearest. */
export function masteryLevel(mean) {
  let best = 1;
  for (const [lvl, score] of Object.entries(MASTERY_SCORE)) {
    if (Math.abs(score - mean) < Math.abs(MASTERY_SCORE[best] - mean)) best = Number(lvl);
  }
  return best;
}

/** Latest hand-set state per reading row. */
export function readingOverrides(events) {
  const out = new Map();
  for (const e of events) if (e.type === "planner" && e.payload.kind === "reading") out.set(e.payload.row, e.payload);
  return out;
}

/**
 * Each row's status: what the app says (auto), what you set (manual, null = not set) and the
 * result. Read = every module marked finished; reviewed = read and most LOS practised;
 * mastery = the LOS mastery estimate as a level (unpractised LOS of a read reading count as 3;
 * 3 if read but not practised at all, 1 if neither).
 */
export function readingStatus(rows, events, model, finished) {
  const over = readingOverrides(events);
  return rows.map((r) => {
    const los = r.los.map((id) => model.los.get(id)).filter(Boolean);
    const practised = los.filter((l) => l.n > 0).length;
    const coverage = los.length ? practised / los.length : 0;
    const read = r.modules.every((m) => finished.has(m));
    // LOS of a reading you've read but not yet practised count at the planner's default level (3)
    const losScore = (l) => (l.n > 0 || !read ? l.mean : MASTERY_SCORE[3]);
    const mean = los.length ? los.reduce((s, l) => s + losScore(l), 0) / los.length : null;
    const auto = {
      read,
      reviewed: read && coverage >= REVIEWED_COVERAGE,
      mastery: practised ? masteryLevel(mean) : read ? 3 : 1,
      practised, losCount: los.length, coverage,
      finishedModules: r.modules.filter((m) => finished.has(m)).length,
    };
    const o = over.get(r.row) ?? {};
    const manual = { read: o.read ?? null, reviewed: o.reviewed ?? null, mastery: o.mastery ?? null, note: o.note ?? "" };
    const value = {
      read: manual.read ?? auto.read,
      reviewed: manual.reviewed ?? auto.reviewed,
      mastery: manual.mastery ?? auto.mastery,
    };
    // As in the spreadsheet, a reading you haven't started scores at the lowest level
    const counted = value.read || practised > 0 || manual.mastery != null ? value.mastery : 1;
    return { ...r, auto, manual, value, score: MASTERY_SCORE[counted] * r.weight };
  });
}

/** Save a reading's hand-set state (pass null for a field to follow the app again). */
export function setReading(row, current, change) {
  const next = { read: current.read, reviewed: current.reviewed, mastery: current.mastery, note: current.note ?? "", ...change };
  return logEvent("planner", { kind: "reading", row, ...next });
}

// ---------------------------------------------------------------- hours

/** Study time the app recorded, per local day: {practice, review, reading} in ms. */
export function appTimeByDay(events) {
  const out = new Map();
  const add = (ts, key, ms) => {
    if (!(ms > 0)) return;
    const d = localDay(ts);
    const row = out.get(d) ?? { practice: 0, review: 0, reading: 0 };
    row[key] += ms;
    out.set(d, row);
  };
  for (const e of events) {
    if (e.type === "answer") add(e.ts, "practice", Math.min(e.payload.ms ?? 0, CAP.answer));
    else if (e.type === "review") add(e.ts, "review", Math.min(e.payload.ms ?? 0, CAP.review));
    else if (e.type === "time") add(e.ts, "reading", Math.min(e.payload.ms ?? 0, CAP.time));
  }
  return out;
}

/** Hand-logged study sessions (latest version of each, deleted ones dropped), newest first. */
export function manualHours(events) {
  const byId = new Map();
  for (const e of events) if (e.type === "planner" && e.payload.kind === "hours") byId.set(e.payload.id, { ...e.payload, ts: e.ts });
  return [...byId.values()].filter((h) => !h.deleted && h.minutes > 0).sort((a, b) => b.date.localeCompare(a.date) || b.ts - a.ts);
}

/** Log (or, with an id, change) study time done away from the app. */
export const saveHours = ({ id, date, minutes, note, course }) =>
  logEvent("planner", { kind: "hours", id: id ?? uuidv7(), date, minutes: Math.round(minutes), note: note ?? "", ...(course ? { course } : {}) });
export const deleteHours = (h) => logEvent("planner", { kind: "hours", id: h.id, date: h.date, minutes: h.minutes, note: h.note ?? "",
  ...(h.course ? { course: h.course } : {}), deleted: true });

/** Holiday flag and note per date. */
export function dayNotes(events) {
  const out = new Map();
  for (const e of events) if (e.type === "planner" && e.payload.kind === "day") out.set(e.payload.date, e.payload);
  return out;
}
/** A day's full state with `change` applied (each day event carries all of it: latest wins per date). */
export const dayPayload = (date, current, change) => ({ kind: "day", date, holiday: Boolean(current?.holiday), note: current?.note ?? "",
  planned: current?.override ?? null, reason: current?.reason ?? "", ...change });
export const saveDay = (date, current, change) => logEvent("planner", dayPayload(date, current, change));

/**
 * One row per day from the start date to the exam (inclusive, as in the spreadsheet). Planned
 * hours: your weekday plan where set, otherwise the target hours spread evenly over the
 * non-holiday days. Studied = app time + hand-logged time.
 */
export function scheduleDays(cfg, events) {
  const toExam = daysBetween(cfg.start, cfg.exam) + 1;
  if (!(toExam > 0)) return [];
  const n = toExam + (cfg.extra ?? 0);
  const app = appTimeByDay(events);
  const notes = dayNotes(events);
  const manual = new Map();
  const entry = new Map(); // hours typed into the schedule's "studied" cell (one entry per day)
  for (const h of manualHours(events)) {
    manual.set(h.date, (manual.get(h.date) ?? 0) + h.minutes / 60);
    if (h.id === dayEntryId(h.date)) entry.set(h.date, h.minutes / 60);
  }
  const dates = Array.from({ length: n }, (_, k) => addDays(cfg.start, k));
  const holidays = dates.filter((d) => notes.get(d)?.holiday).length;
  const even = cfg.hours / Math.max(1, n - holidays);
  return dates.map((date) => {
    const note = notes.get(date);
    const t = app.get(date) ?? { practice: 0, review: 0, reading: 0 };
    const appH = (t.practice + t.review + t.reading) / 3_600_000;
    const manualH = manual.get(date) ?? 0;
    const holiday = Boolean(note?.holiday);
    const base = cfg.week[weekdayOf(date)] ?? even;
    const override = Number.isFinite(note?.planned) ? note.planned : null;
    return { date, weekday: weekdayName(date), holiday, note: note?.note ?? "", reason: note?.reason ?? "",
      base, override, planned: override ?? (holiday ? 0 : base), afterExam: date > cfg.exam,
      app: appH, appParts: t, manual: manualH, entry: entry.get(date) ?? 0, studied: appH + manualH };
  });
}

/** Days grouped into Monday-to-Sunday weeks, with totals. */
export function weeks(days) {
  const out = [];
  for (const d of days) {
    if (!out.length || weekdayOf(d.date) === 0) out.push({ start: d.date, days: [], planned: 0, studied: 0, app: 0, manual: 0 });
    const w = out.at(-1);
    w.days.push(d);
    w.planned += d.planned; w.studied += d.studied; w.app += d.app; w.manual += d.manual;
  }
  return out;
}

// ---------------------------------------------------------------- mocks

/** Mock score expected at a point of the study period (0 = start, 1 = exam day), interpolated. */
export function benchmark(progress) {
  const p = Math.min(1, Math.max(0, progress)) * 10;
  const i = Math.min(9, Math.floor(p));
  return BENCHMARK[i] + (BENCHMARK[i + 1] - BENCHMARK[i]) * (p - i);
}

/** In-app mocks (from their results) and hand-logged ones, newest first, each against the benchmark. */
export function mockList(cfg, events) {
  const manual = new Map();
  for (const e of events) if (e.type === "planner" && e.payload.kind === "mock") manual.set(e.payload.id, { ...e.payload, ts: e.ts });
  const span = Math.max(1, daysBetween(cfg.start, cfg.exam));
  const list = [
    ...events.filter((e) => e.type === "session" && e.payload.kind === "mock").map((e) => ({
      id: e.payload.id ?? e.id, source: "app", provider: "This app", name: e.payload.sessions === 1 ? "Half mock" : "Mock exam",
      score: e.payload.acc, date: localDay(e.ts), n: e.payload.n, correct: e.payload.correct, note: "" })),
    ...[...manual.values()].filter((m) => !m.deleted).map((m) => ({ ...m, source: "manual" })),
  ];
  return list.map((m) => {
    const target = benchmark(daysBetween(cfg.start, m.date) / span);
    return { ...m, target, delta: m.score - target };
  }).sort((a, b) => b.date.localeCompare(a.date));
}

export const saveMock = (m) => logEvent("planner", { kind: "mock", id: m.id ?? uuidv7(), provider: m.provider ?? "", name: m.name ?? "",
  score: m.score, date: m.date, note: m.note ?? "" });
export const deleteMock = (m) => logEvent("planner", { kind: "mock", id: m.id, provider: m.provider, name: m.name, score: m.score, date: m.date, note: m.note ?? "", deleted: true });

// ---------------------------------------------------------------- dashboard

/**
 * The spreadsheet's dashboard. % complete = 75% x readings read + 25% x readings reviewed;
 * ahead/behind compares it with the share of the study period gone, in days; the predicted
 * score averages the readings' weighted mastery score with the last three mocks (50% before any).
 */
export function plannerSummary(cfg, days, readings, mocks, now = Date.now()) {
  const today = localDay(now);
  const span = Math.max(1, daysBetween(cfg.start, cfg.exam));
  const timePassed = Math.min(1, Math.max(0, daysBetween(cfg.start, today) / span));
  const n = readings.length || 1;
  const read = readings.filter((r) => r.value.read).length;
  const reviewed = readings.filter((r) => r.value.reviewed).length;
  const complete = STUDY_SHARE * (read / n) + (1 - STUDY_SHARE) * (reviewed / n);
  const studied = days.reduce((s, d) => s + d.studied, 0);
  const appH = days.reduce((s, d) => s + d.app, 0);
  const manualH = days.reduce((s, d) => s + d.manual, 0);
  const planned = days.reduce((s, d) => s + d.planned, 0);
  const plannedToDate = days.filter((d) => d.date <= today).reduce((s, d) => s + d.planned, 0);
  const daysLeft = Math.max(0, daysBetween(today, cfg.exam));
  const masteryScore = readings.reduce((s, r) => s + r.score, 0);
  const lastMocks = mocks.slice(0, 3);
  const mockAvg = lastMocks.length ? lastMocks.reduce((s, m) => s + m.score, 0) / lastMocks.length : null;
  return {
    today, daysLeft, timePassed, complete, read, reviewed, readings: readings.length,
    aheadDays: Math.round((complete - timePassed) * span),
    studied, app: appH, manual: manualH, planned, plannedToDate,
    perDayNeeded: daysLeft ? Math.max(0, planned - studied) / daysLeft : null,
    masteryScore, mockAvg, predicted: (masteryScore + (mockAvg ?? 0.5)) / 2,
  };
}

/** Hours as "1 h 30" / "45 min". */
export function formatHours(h) {
  const min = Math.round(h * 60);
  if (min < 60) return `${min} min`;
  return `${Math.floor(min / 60)} h${min % 60 ? ` ${String(min % 60).padStart(2, "0")}` : ""}`;
}

// ---------------------------------------------------------------- chart data

/** Hours bands for the daily heatmap: 0 = nothing studied, then <1 h, 1–2 h, 2–3 h, 3 h or more. */
export const HEAT_BANDS = [1, 2, 3];
export const heatLevel = (h) => (h <= 0 ? 0 : 1 + HEAT_BANDS.filter((b) => h >= b).length);

/**
 * Cumulative hours for the burn-up chart: the plan for every day to the exam, studied hours up to
 * today, and a projection to exam day at the pace of the last `window` days (or since the start).
 */
export function paceSeries(days, today, window = 28) {
  let plan = 0, studied = 0;
  const rows = days.map((d) => {
    plan += d.planned;
    if (d.date <= today) studied += d.studied;
    return { date: d.date, plan, studied: d.date <= today ? studied : null, dayStudied: d.studied, dayPlanned: d.planned };
  });
  const past = days.filter((d) => d.date <= today);
  const recent = past.slice(-window);
  const pace = recent.length ? recent.reduce((s, d) => s + d.studied, 0) / recent.length : 0;
  const todayIdx = past.length - 1;
  const left = days.length - past.length;
  return { rows, todayIdx, pace, window: recent.length, studied, plan, projected: studied + pace * left };
}

// ---------------------------------------------------------------- schedule editing
// Each returns the events to write ([type, payload] pairs, for logEvents), so a change to many days
// is one batch and the logic can be tested without writing anything.

/** The hours entry behind a day's "studied" cell. */
export const dayEntryId = (date) => `day:${date}`;
const round2 = (x) => Math.round(x * 100) / 100;

/**
 * Typing a day's studied hours: the app's own time and other logged sessions stay, and the day's
 * schedule entry makes up the rest (so it can't go below what's already recorded). null = no change.
 */
export function studiedEvent(d, hours) {
  const others = d.studied - d.entry;
  const minutes = Math.max(0, Math.round((hours - others) * 60));
  if (minutes === Math.round(d.entry * 60)) return null;
  return ["planner", { kind: "hours", id: dayEntryId(d.date), date: d.date, minutes, note: "Schedule" }];
}

/** A day's planned hours (in half hours); the weekly plan's own value clears the override. */
export function plannedEvent(d, hours) {
  const h = Math.max(0, Math.round(hours * 2) / 2);
  const override = d.holiday ? (h === 0 ? null : h) : Math.abs(h - d.base) < 0.005 ? null : h;
  if (override === d.override) return null;
  return ["planner", dayPayload(d.date, d, { planned: override })];
}

/** Holiday on (planned hours 0) or off (back to the weekly plan). */
export const holidayToggleEvent = (d) => ["planner", dayPayload(d.date, d,
  d.holiday ? { holiday: false, reason: "", planned: null } : { holiday: true, planned: null })];

/** Mark a date range as holiday; `zero` sets planned hours to 0, else each day keeps its hours. */
export function holidayEvents(days, from, to, reason, zero) {
  const byDate = new Map(days.map((d) => [d.date, d]));
  const out = [];
  for (let date = from, k = 0; date <= to && k < 366; date = addDays(date, 1), k++) {
    const d = byDate.get(date);
    out.push(["planner", dayPayload(date, d, { holiday: true, reason: reason ?? "", planned: zero ? null : d ? round2(d.planned) : null })]);
  }
  return out;
}
/** Days from `from` to `to`, both included (0 if the range is empty). */
export const spanCount = (from, to) => (from && to && to >= from ? daysBetween(from, to) + 1 : 0);
export { addDays };

/**
 * Apply a weekly plan. preserve = keep the days you set by hand (and holidays); otherwise every
 * day that isn't a holiday follows the new plan.
 */
export function weeklyPlanEvents(days, week, preserve) {
  const out = [["setting", { key: "planner_week", value: normWeek(week) }]];
  if (!preserve) for (const d of days) if (d.override != null && !d.holiday) out.push(["planner", dayPayload(d.date, d, { planned: null })]);
  return out;
}

/** Total planned hours if `week` were applied (the dialog's live preview). */
export function weeklyPlanTotal(days, week, preserve) {
  const w = normWeek(week);
  return days.reduce((s, d) => s + (d.holiday ? d.planned : preserve && d.override != null ? d.override : w[weekdayOf(d.date)] ?? 0), 0);
}

// ---------------------------------------------------------------- history & backups
// Snapshots of the schedule and its settings, kept on this device (they can be large, so they
// stay out of the synced log; Export / Import moves them between devices).

const SNAP_KEY = "planner:snapshots";
export const SNAP_MAX = 30;

export function snapshotData(cfg, days) {
  return {
    settings: { start: cfg.start, exam: cfg.exam, hours: cfg.hours, target: cfg.target, week: cfg.week, extra: cfg.extra ?? 0 },
    schedule: days.map((d) => ({ date: d.date, planned: round2(d.planned), studied: round2(d.studied), notes: d.note,
      holiday: d.holiday, holidayName: d.reason })),
  };
}

export async function listSnapshots() {
  const list = await kvGet(SNAP_KEY);
  return Array.isArray(list) ? list : [];
}

/** Save a snapshot (newest first); past the limit the oldest automatic one goes (then the oldest). */
export async function saveSnapshot(reason, data, now = Date.now()) {
  const list = await listSnapshots();
  list.unshift({ id: uuidv7(now), createdAt: new Date(now).toISOString(), reason, data });
  while (list.length > SNAP_MAX) {
    const i = list.findLastIndex((x) => x.reason !== "manual");
    list.splice(i >= 0 ? i : list.length - 1, 1);
  }
  await kvSet(SNAP_KEY, list);
  return list;
}

const isDate = (x) => typeof x === "string" && /^\d{4}-\d{2}-\d{2}$/.test(x);
const num = (x) => (x !== null && x !== "" && Number.isFinite(Number(x)) ? Number(x) : 0);

/** Check (and tidy) snapshot or backup data; throws a readable error if it isn't usable. */
export function checkScheduleData(data) {
  const s = data?.settings;
  if (!s || !isDate(s.start) || !isDate(s.exam) || !Array.isArray(data.schedule)) throw new Error("This file isn't a planner backup.");
  return {
    settings: { start: s.start, exam: s.exam, hours: num(s.hours) > 0 ? num(s.hours) : PLANNER.hours,
      target: num(s.target) > 0 && num(s.target) <= 1 ? num(s.target) : PLANNER.target, week: normWeek(s.week),
      extra: Math.max(0, Math.floor(num(s.extra))) },
    schedule: data.schedule.filter((d) => isDate(d?.date)).map((d) => ({ date: d.date, planned: Math.max(0, num(d.planned)),
      studied: Math.max(0, num(d.studied)), notes: typeof d.notes === "string" ? d.notes : "", holiday: Boolean(d.holiday),
      holidayName: typeof d.holidayName === "string" ? d.holidayName : "" })),
  };
}

/**
 * The events that bring settings and schedule back to `data`: dates, targets and weekly plan,
 * then each day's planned hours, holiday and note, and its studied hours (time the app measured
 * stays, so a day can't be restored below it).
 */
export function restoreEvents(data, events) {
  const { settings: s, schedule } = checkScheduleData(data);
  const out = [
    ["setting", { key: "planner_start", value: s.start }], ["setting", { key: "exam_date", value: s.exam }],
    ["setting", { key: "planner_hours", value: s.hours }], ["setting", { key: "planner_target", value: s.target }],
    ["setting", { key: "planner_week", value: s.week }], ["setting", { key: "planner_extra_days", value: s.extra }],
  ];
  // Days as they are now, laid out with the restored settings
  const rows = new Map(scheduleDays(s, events).map((d) => [d.date, d]));
  // The even spread the restored schedule will use (target hours over its non-holiday days)
  const even = s.hours / Math.max(1, schedule.length - schedule.filter((d) => d.holiday).length);
  for (const x of schedule) {
    const d = rows.get(x.date);
    if (!d) continue;
    const base = s.week[weekdayOf(x.date)] ?? even;
    const override = x.holiday ? (x.planned === 0 ? null : x.planned) : Math.abs(x.planned - base) < 0.01 ? null : x.planned;
    if (d.holiday !== x.holiday || d.note !== x.notes || d.reason !== x.holidayName || d.override !== override) {
      out.push(["planner", dayPayload(x.date, d, { holiday: x.holiday, note: x.notes, reason: x.holidayName, planned: override })]);
    }
    if (Math.abs(d.studied - x.studied) >= 0.01) {
      const e = studiedEvent(d, x.studied);
      if (e) out.push(e);
    }
  }
  return out;
}

// ---------------------------------------------------------------- dashboard

/** Score of pure guessing on 3-option item sets: where the predicted score starts. */
export const BASELINE = 1 / 3;
export const SHORT_TOPIC = { quant: "Quant", economics: "Econ", fsa: "FSA", corporate: "Corp Finance", equity: "Equities",
  fixed_income: "Fixed Inc", derivatives: "Derivs & Risk", alternatives: "Alts", portfolio: "Port Const", ethics: "Ethics" };

/** Topics in the curriculum's own order (by their first reading's number). */
export const officialOrder = (topics) => [...topics].sort((a, b) =>
  Math.min(...a.readings.map((r) => r.n)) - Math.min(...b.readings.map((r) => r.n)));

/** Topics in a saved order (ids); any not in it come after, in their given order. */
export function orderTopicsBy(topics, order) {
  if (!Array.isArray(order) || !order.length) return topics;
  const pos = new Map(order.map((id, i) => [id, i]));
  return topics.map((t, i) => [t, pos.get(t.id) ?? order.length + i]).sort((a, b) => a[1] - b[1]).map(([t]) => t);
}

/** A reading's share of "done": 35% read, 25% reviewed, 40% mastery (level 1 = none of it, 5 = all). */
const readingCoverage = (r) => 0.35 * (r.value.read ? 1 : 0) + 0.25 * (r.value.reviewed ? 1 : 0) + (0.4 * (r.value.mastery - 1)) / 4;

/** Least-squares line through mock scores against date: its value today and slope per week. */
export function mockTrend(mocks, today) {
  if (!mocks.length) return null;
  const pts = mocks.map((m) => [daysBetween(today, m.date), m.score]);
  const mx = pts.reduce((s, p) => s + p[0], 0) / pts.length;
  const my = pts.reduce((s, p) => s + p[1], 0) / pts.length;
  const sxx = pts.reduce((s, p) => s + (p[0] - mx) ** 2, 0);
  if (pts.length < 2 || sxx === 0) return { value: my, slope: null };
  const slope = pts.reduce((s, p) => s + (p[0] - mx) * (p[1] - my), 0) / sxx;
  return { value: my - slope * mx, slope: slope * 7 };
}

/**
 * Per topic, in your topic order: readings read and reviewed, mean mastery, coverage, and a study
 * priority. Priority follows the study path (the step that takes the whole topic); topics fully
 * read and reviewed drop to the end. Without a study path, heavier topics come first.
 */
export function topicRows(topics, readings, order, path) {
  const official = officialOrder(topics);
  const totalW = topics.reduce((s, t) => s + t.weight, 0) || 1;
  const rows = orderTopicsBy(official, order).map((t) => {
    const rs = readings.filter((r) => r.topic === t.id);
    const n = rs.length || 1;
    return { id: t.id, name: t.name, short: SHORT_TOPIC[t.id] ?? t.name, weight: t.weight / totalW, n: rs.length,
      read: rs.filter((r) => r.value.read).length, reviewed: rs.filter((r) => r.value.reviewed).length,
      mastery: rs.reduce((s, r) => s + r.value.mastery, 0) / n, coverage: rs.reduce((s, r) => s + readingCoverage(r), 0) / n };
  });
  const steps = path?.steps ?? [];
  const pos = (id) => {
    const whole = steps.findIndex((st) => st.topic === id && !st.modules?.length);
    const any = steps.findIndex((st) => st.topic === id);
    return whole >= 0 ? whole : any >= 0 ? any : 100;
  };
  const ids = official.map((t) => t.id);
  const done = (r) => r.n > 0 && r.read === r.n && r.reviewed === r.n;
  const ranked = [...rows].sort((a, b) => Number(done(a)) - Number(done(b)) || pos(a.id) - pos(b.id)
    || (steps.length ? 0 : b.weight - a.weight) || ids.indexOf(a.id) - ids.indexOf(b.id));
  ranked.forEach((r, i) => { r.priority = i + 1; r.done = done(r); });
  return rows;
}

/** Everything the Dashboard shows, from the schedule, readings and mocks (mocks newest first). */
export function dashboard(cfg, days, readings, mocks, topics, path, now = Date.now()) {
  const today = localDay(now);
  const span = Math.max(1, daysBetween(cfg.start, cfg.exam));
  const clamp = (x) => Math.min(1, Math.max(0, x));
  const n = readings.length || 1;
  const read = readings.filter((r) => r.value.read).length;
  const reviewed = readings.filter((r) => r.value.reviewed).length;
  const topicList = topicRows(topics, readings, cfg.order, path);
  const readiness = BASELINE + 0.52 * topicList.reduce((s, t) => s + t.weight * t.coverage, 0);
  const trend = mockTrend(mocks, today);
  const predicted = clamp(trend ? 0.4 * readiness + 0.6 * trend.value : readiness);
  // The score part of % complete counts from the guessing baseline (0) to the target (all of it)
  const scoreShare = cfg.target > BASELINE ? clamp((predicted - BASELINE) / (cfg.target - BASELINE)) : Number(predicted >= cfg.target);
  const past = days.filter((d) => d.date <= today);
  const cumPlanned = past.reduce((s, d) => s + d.planned, 0);
  const cumStudied = past.reduce((s, d) => s + d.studied, 0);
  const totalPlanned = days.reduce((s, d) => s + d.planned, 0);
  const studied = days.reduce((s, d) => s + d.studied, 0);
  const avgPlanned = days.length ? totalPlanned / days.length : 0;
  const daysLeft = Math.max(0, daysBetween(today, cfg.exam));
  const weekPlan = WEEKDAYS.map((_, i) => cfg.week[i] ?? days.find((d) => weekdayOf(d.date) === i)?.base ?? 0);
  const last3 = mocks.slice(0, 3);
  return {
    today, daysLeft, timeElapsed: clamp(daysBetween(cfg.start, today) / span),
    read, reviewed, readings: readings.length, readiness, predicted,
    progress: 0.4 * (read / n) + 0.4 * (reviewed / n) + 0.2 * scoreShare,
    daysAhead: avgPlanned ? Math.round((cumStudied - cumPlanned) / avgPlanned) : 0,
    dailyTarget: daysLeft ? Math.max(0, cfg.hours - studied) / daysLeft : null,
    studied, cumPlanned, cumStudied, totalPlanned, weekPlan, perWeek: weekPlan.reduce((s, h) => s + h, 0),
    mocks: mocks.length, trend, recent: mocks.length >= 2 ? mocks[0].score - mocks[1].score : null,
    last3: last3.length ? last3.reduce((s, m) => s + m.score, 0) / last3.length : null,
    topics: topicList,
  };
}
