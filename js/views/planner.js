// The study planner page (CFA Level II): Dashboard, Schedule, Readings and Mocks under one header
// (dates, History & Backups, Reorder Topics, Targets). What the app records fills it in by itself;
// what you type here is a "planner" event (or a setting) that changes the planner only, never your
// app progress (see core/planner.js). Snapshots of the schedule stay on this device.

import { DayHeatmap, MockChart, PaceChart, WeeklyHours } from "../charts.js";
import { localDay } from "../core/analytics.js";
import { manifest } from "../core/data.js";
import { logEvents, useEvents } from "../core/events.js";
import { buildModel } from "../core/mastery.js";
import { finishedModules } from "../core/plan.js";
import {
  BASELINE, MASTERY_LABEL, SNAP_MAX, WEEKDAYS, addDays, benchmark, checkScheduleData, dashboard, deleteHours, deleteMock, formatHours,
  heatLevel, holidayEvents, holidayToggleEvent, listSnapshots, manualHours, mockList, officialOrder, orderTopicsBy, paceSeries,
  plannedEvent, plannerConfig, plannerRows, readingStatus, restoreEvents, saveDay, saveHours, saveMock, saveSnapshot, scheduleDays,
  snapshotData, spanCount, studiedEvent, weekdayOf, weeklyPlanEvents, weeklyPlanTotal, weeks,
} from "../core/planner.js";
import { href } from "../core/router.js";
import { saveSetting, settingsFrom } from "../core/settings.js";
import { CFA, currentSpace } from "../core/space.js";
import { html, useEffect, useMemo, useRef, useState } from "../lib.js";
import { Icon, Loading, Modal, Tip } from "../ui.js";

const TABS = [["dashboard", "Dashboard"], ["schedule", "Schedule"], ["readings", "Readings"], ["mocks", "Mocks"]];
/** Old links (#/planner/overview, /hours, /setup) still land somewhere sensible. */
const ALIAS = { overview: "dashboard", hours: "schedule", setup: "dashboard" };
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const fmtDate = (date) => { const d = new Date(`${date}T12:00:00`); return `${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`; };
const shortDate = (date) => { const d = new Date(`${date}T12:00:00`); return `${d.getDate()} ${MONTHS[d.getMonth()]}`; };
const pct0 = (x) => `${Math.round(x * 100)}%`;
const fix1 = (x) => (Math.round(x * 10) / 10).toFixed(1);
const wt = (w) => { const v = w * 100; return `${Number.isInteger(Math.round(v * 10) / 10) ? Math.round(v) : v.toFixed(1)}%`; };
const signed = (x, digits = 1) => `${x > 0 ? "+" : x < 0 ? "−" : ""}${Math.abs(x).toFixed(digits)}`;
const cls = (...c) => c.filter(Boolean).join(" ");
const REASONS = { manual: "Manual snapshot", "date-change": "Before a date change", "log-session": "Before logging study hours",
  "weekly-plan": "Before applying a weekly plan", holiday: "Before adding a holiday", "before-restore": "Before a restore",
  "before-import": "Before an import" };

/** Everything the page shows, derived from the log in one pass. */
function usePlanner(events) {
  const count = events?.length ?? -1;
  return useMemo(() => {
    if (!events) return null;
    const m = manifest();
    const settings = settingsFrom(events);
    const cfg = plannerConfig(settings);
    const model = buildModel(events, m, Date.now(), { ci: false, meansOnly: true });
    const readings = readingStatus(plannerRows(m), events, model, finishedModules(events));
    const days = scheduleDays(cfg, events);
    const mocks = mockList(cfg, events);
    return { events, settings, cfg, readings, days, mocks, weeks: weeks(days), hours: manualHours(events), topics: m.topics,
      dash: dashboard(cfg, days, readings, mocks, m.topics, m.study_path) };
  }, [count]);
}

export function Planner({ tab = "dashboard" }) {
  const events = useEvents();
  const p = usePlanner(events);
  const [dialog, setDialog] = useState(null);
  if (currentSpace() !== CFA) return html`<p class="muted">The study planner is for CFA Level II.</p>`;
  if (!p) return html`<${Loading} />`;
  const t = ALIAS[tab] ?? (TABS.some(([id]) => id === tab) ? tab : "dashboard");
  const close = () => setDialog(null);
  const snap = (reason) => saveSnapshot(reason, snapshotData(p.cfg, p.days)).catch(() => {});
  const ui = { open: setDialog, snap };
  const Body = { dashboard: Dashboard, schedule: Schedule, readings: Readings, mocks: Mocks }[t];
  const d = dialog?.kind ?? dialog;
  return html`<div class="planner pl pl-wide">
    <${Header} p=${p} tab=${t} ui=${ui} />
    <${Body} p=${p} ui=${ui} />
    ${d === "dates" ? html`<${DatesDialog} p=${p} ui=${ui} onClose=${close} />` : null}
    ${d === "week" ? html`<${WeekDialog} p=${p} ui=${ui} onClose=${close} />` : null}
    ${d === "holiday" ? html`<${HolidayDialog} p=${p} ui=${ui} onClose=${close} />` : null}
    ${d === "order" ? html`<${OrderDialog} p=${p} onClose=${close} />` : null}
    ${d === "history" ? html`<${HistoryDialog} p=${p} ui=${ui} onClose=${close} />` : null}
    ${d === "mock" ? html`<${MockDialog} mock=${dialog.mock} onClose=${close} />` : null}
  </div>`;
}

// ---------------------------------------------------------------- header

function Header({ p, tab, ui }) {
  const change = async (key, value) => {
    const next = { start: p.cfg.start, exam: p.cfg.exam, [key === "planner_start" ? "start" : "exam"]: value };
    if (!value || value === (key === "planner_start" ? p.cfg.start : p.cfg.exam)) return;
    if (next.start > next.exam) { alert("The start date has to be on or before the exam date."); return; }
    await ui.snap("date-change");
    await saveSetting(key, value);
  };
  return html`<div class="pl-head">
    <nav class="pl-tabs" aria-label="Planner sections">${TABS.map(([id, label]) => html`<a href=${href("planner", id)}
      class=${`pl-tab-${id}`} aria-current=${id === tab ? "page" : undefined}>${label}</a>`)}</nav>
    <div class="pl-head-row">
      <div class="pl-dates">
        <${DateChip} label="Start" value=${p.cfg.start} onChange=${(v) => change("planner_start", v)} />
        <${DateChip} label="Exam" value=${p.cfg.exam} onChange=${(v) => change("exam_date", v)} />
      </div>
      <div class="pl-actions">
        <button type="button" class="pl-btn" onClick=${() => ui.open("history")}><${Icon} name="history" />History & Backups</button>
        <button type="button" class="pl-btn" onClick=${() => ui.open("order")}><${Icon} name="list" />Reorder Topics</button>
        <button type="button" class="pl-btn" onClick=${() => ui.open("dates")}><${Icon} name="settings" />Targets</button>
      </div>
    </div>
  </div>`;
}

/** A date shown as "2 Dec 2026"; the whole chip is a (transparent) date input, so tapping it opens the picker. */
function DateChip({ label, value, onChange }) {
  return html`<label class="pl-date"><span class="pl-k">${label}</span>
    <span class="pl-chip">${fmtDate(value)}<${Icon} name="planner" />
      <input type="date" value=${value} aria-label=${`${label} date`} onChange=${(e) => onChange(e.target.value)}
        onClick=${(e) => { try { e.target.showPicker?.(); } catch { /* not allowed here: the native control still works */ } }} /></span>
  </label>`;
}

// ---------------------------------------------------------------- dashboard

function Dashboard({ p, ui }) {
  return html`<div class="pl-grid">
    <${PlanCard} p=${p} ui=${ui} />
    <${ProgressCard} p=${p} />
    <${PerformCard} p=${p} />
    <${WeeklyCard} p=${p} ui=${ui} />
    <${HoursCard} p=${p} />
    <${ReadingsCard} p=${p} />
    <${MocksSummaryCard} p=${p} />
  </div>`;
}

function Card({ tone, title, area, action, left, children }) {
  return html`<section class=${cls("pl-card", tone, left && "left")} style=${area ? `grid-area:${area}` : undefined}>
    <div class="pl-card-head"><h2 class="pl-title">${title}</h2>${action ?? null}</div>
    ${children}
  </section>`;
}

/** A label, its percentage and a thin bar. */
function Meter({ label, value, tone }) {
  const v = Math.min(1, Math.max(0, value));
  return html`<div class="pl-meter">
    <div class="pl-meter-row"><span class="pl-k">${label}</span><span class="pl-meter-v">${pct0(v)}</span></div>
    <div class=${cls("pl-bar", tone)}><span style=${`width:${v * 100}%`}></span></div>
  </div>`;
}

function PlanCard({ p, ui }) {
  const s = p.dash;
  const dates = () => ui.open("dates");
  return html`<${Card} tone="blue" title="Plan" area="plan"
      action=${html`<button type="button" class="pl-mini" onClick=${dates}><${Icon} name="planner" />Edit Dates</button>`}>
    <div class="pl-big">${s.daysLeft}</div>
    <div class="pl-k">Days left <button type="button" class="pl-link" onClick=${dates}>(change)</button></div>
    <div class="pl-meters">
      <${Meter} label="Time elapsed" value=${s.timeElapsed} />
      <${Meter} label="Study progress" value=${s.progress} tone="green" />
    </div>
    <div class="pl-foot">
      <div><div class="pl-k">Schedule span</div><strong>${fmtDate(p.cfg.start)} – ${fmtDate(p.cfg.exam)}</strong></div>
      <button type="button" class="pl-link" onClick=${dates}>Edit</button>
    </div>
  <//>`;
}

function ProgressCard({ p }) {
  const s = p.dash;
  const ahead = s.daysAhead;
  const target = pct0(p.cfg.target);
  return html`<${Card} tone="green" title="Progress" area="progress">
    <div class="pl-big">${pct0(s.progress)}</div>
    <div class="pl-k"><${Tip} text=${html`<b>To achieve 100% completion:</b><span>• Read and review all readings</span>
      <span>• Reach a Predicted Score of at least ${target}</span>`}>Completed<//></div>
    <div class="pl-bar green"><span style=${`width:${Math.min(1, s.progress) * 100}%`}></span></div>
    <div class=${cls("pl-ahead", ahead < 0 && "behind")}>${Math.abs(ahead)} ${Math.abs(ahead) === 1 ? "day" : "days"} ${ahead < 0 ? "behind" : "ahead of"} schedule</div>
    <div class="pl-sep"></div>
    <div class="pl-mid">${s.dailyTarget == null ? "—" : fix1(s.dailyTarget)}</div>
    <div class="pl-k"><${Tip} text="This is the number of hours per day you need to study from now until the exam to reach your target!">Daily study target<//></div>
    <div class="pl-note">${s.read}/${s.readings} read · ${s.reviewed}/${s.readings} reviewed · ${fix1(s.studied)} of ${Math.round(p.cfg.hours)} h</div>
  <//>`;
}

function PerformCard({ p }) {
  const s = p.dash;
  const target = p.cfg.target;
  const trend = s.trend?.slope;
  const stat = (label, value, tip) => html`<div class="pl-stat"><span class="pl-k">${tip ? html`<${Tip} text=${tip}>${label}<//>` : label}</span><strong>${value}</strong></div>`;
  const caption = s.mocks ? `Based on ${s.mocks} mock${s.mocks === 1 ? "" : "s"} and your readings`
    : s.predicted > BASELINE + 0.005 ? "From your readings and mastery" : `Initial Baseline (${pct0(BASELINE)})`;
  return html`<${Card} tone="purple" title="Perform" area="perform">
    <div class="pl-big">${pct0(s.predicted)}</div>
    <div class="pl-k"><${Tip} text=${html`<b>How Predicted Score Works:</b>
      <span><b>Starting Baseline:</b> ${pct0(BASELINE)} represents statistical random guessing (1-in-3 random guessing floor on multiple-choice item sets).</span>
      <span>Complete readings & raise Mastery Levels to increase score.</span><span>Take mock exams to calibrate your true testing trend.</span>`}>Predicted score<//></div>
    <div class="pl-caption">${caption}</div>
    <div class="pl-target">
      <div class="pl-target-lbl" style=${`left:${target * 100}%`}>${pct0(target)}</div>
      <div class="pl-bar purple"><span style=${`width:${Math.min(1, s.predicted) * 100}%`}></span>
        <i class="pl-mark" style=${`left:${target * 100}%`}></i></div>
      <div class="pl-k pl-center">Target score: ${pct0(target)}</div>
    </div>
    <div class="pl-stats">
      ${stat("Completed", s.mocks)}
      ${stat("Trending", trend == null ? "—" : `${trend >= 0 ? "↑" : "↓"} ${signed(trend * 100)}%/wk`, "Trend estimated via linear regression.")}
      ${stat("Recent imprv", s.recent == null ? "—" : `${signed(s.recent * 100)} pts`)}
      ${stat("Last 3 avg", s.last3 == null ? "—" : pct0(s.last3))}
    </div>
  <//>`;
}

function WeeklyCard({ p, ui }) {
  const s = p.dash;
  return html`<${Card} tone="blue" title="Weekly hours" area="week">
    <button type="button" class="pl-week" onClick=${() => ui.open("week")} aria-label="Set weekly plan">
      ${WEEKDAYS.map((w, i) => html`<span class="pl-week-day"><span class="pl-k">${w[0]}</span><b>${fix1(s.weekPlan[i])}</b></span>`)}
    </button>
    ${p.cfg.week.some((h) => h == null) ? html`<div class="pl-note">Days without a weekly value spread your ${Math.round(p.cfg.hours)} h target evenly.</div>` : null}
    <div class="pl-sep"></div>
    <div class="pl-pair">
      <div><div class="pl-mid">${fix1(s.perWeek)}</div><div class="pl-k">Planned / wk</div></div>
      <div><div class="pl-mid">${Math.round(s.totalPlanned)}</div><div class="pl-k">Total planned</div></div>
    </div>
  <//>`;
}

function HoursCard({ p }) {
  const [view, setView] = useState("weekly");
  const s = p.dash;
  const pastWeeks = p.weeks.filter((w) => w.start <= s.today).slice(-12);
  const views = [["weekly", "Weekly"], ["cumulative", "Cumulative"], ["daily", "Daily"]];
  return html`<${Card} tone="blue" title="Hours logged" area="hours"
      action=${s.studied > 0 ? html`<div class="seg pl-seg">${views.map(([id, label]) => html`<button type="button" aria-pressed=${view === id}
        onClick=${() => setView(id)}>${label}</button>`)}</div>` : null}>
    ${s.studied <= 0 ? html`<p class="pl-empty">Log some study hours<br />and see them charted here!</p>
      <a class="pl-mini" href=${href("planner", "schedule")}>Open the schedule</a>`
      : view === "weekly" ? (pastWeeks.length ? html`<${WeeklyHours} endLabel="this week"
          rows=${pastWeeks.map((w) => ({ label: shortDate(w.start), app: w.app, manual: w.manual, planned: w.planned, current: w.days.some((d) => d.date === s.today) }))} />`
          : html`<p class="pl-note">Your first week starts ${fmtDate(p.cfg.start)}.</p>`)
      : view === "cumulative" ? html`<${PaceChart} series=${paceSeries(p.days, s.today)} />`
      : html`<${DayHeatmap} days=${p.days} today=${s.today} level=${heatLevel} />`}
    ${s.studied > 0 ? html`<div class="pl-note">${fix1(s.cumStudied)} h studied of ${fix1(s.cumPlanned)} h planned to date</div>` : null}
  <//>`;
}

const priCls = (n) => (n <= 2 ? "hi" : n <= 4 ? "mid" : "lo");

function ReadingsCard({ p }) {
  return html`<${Card} tone="green" title="Readings" area="readings">
    <div class="pl-table-wrap flat"><table class="pl-table pl-topics">
      <thead><tr><th>Topic</th><th class="n">Wt%</th><th>Read</th><th>Review</th><th>Mastery</th><th class="n">Pri</th></tr></thead>
      <tbody>${p.dash.topics.map((t) => html`<tr>
        <td class="pl-topic">${t.short}</td><td class="n muted">${wt(t.weight)}</td>
        <td><span class="pl-mini-bar" title=${`${t.read}/${t.n} read`}><span style=${`width:${t.n ? (t.read / t.n) * 100 : 0}%`}></span></span></td>
        <td><span class="pl-mini-bar" title=${`${t.reviewed}/${t.n} reviewed`}><span style=${`width:${t.n ? (t.reviewed / t.n) * 100 : 0}%`}></span></span></td>
        <td class="pl-mastery">${MASTERY_LABEL[Math.min(5, Math.max(1, Math.round(t.mastery)))]}</td>
        <td class="n"><span class=${`pl-pri ${t.done ? "done" : priCls(t.priority)}`} title=${t.done ? "Read and reviewed" : `Study priority ${t.priority}`}>${t.priority}</span></td>
      </tr>`)}</tbody>
    </table></div>
    <div class="pl-note">Priority follows your study path (FSA, Equity and Fixed Income first, Ethics last). Topics you've read and reviewed move to the end.</div>
  <//>`;
}

function MocksSummaryCard({ p }) {
  const s = p.dash;
  const recent = p.mocks.slice(0, 5);
  return html`<${Card} tone="purple" title="Mocks summary" area="mocks">
    <${MockChart} mocks=${p.mocks} start=${p.cfg.start} span=${spanDays(p.cfg)} curve=${benchmark} todayFrac=${s.timeElapsed} />
    <div class="pl-table-wrap flat"><table class="pl-table pl-recent">
      <thead><tr><th>Recent mocks</th><th>Date</th><th class="n">Score</th>
        <th class="n"><${Tip} text="Benchmarked against historical scores of passing candidates and remaining time to exam.">Target<//></th><th class="n">Delta</th></tr></thead>
      <tbody>${recent.length ? recent.map((m) => html`<tr><td>${m.provider ? `${m.provider} · ` : ""}${m.name || "Mock"}</td><td>${shortDate(m.date)}</td>
          <td class="n"><strong>${pct0(m.score)}</strong></td><td class="n muted">${pct0(m.target)}</td>
          <td class=${cls("n", m.delta >= 0 ? "pos" : "neg")}>${signed(m.delta * 100)}</td></tr>`)
        : html`<tr><td colspan="5" class="pl-note">No mocks yet. Log one in Mocks; mocks you sit in the app appear by themselves.</td></tr>`}</tbody>
    </table></div>
  <//>`;
}

const spanDays = (cfg) => Math.max(1, Math.round((new Date(`${cfg.exam}T12:00:00`) - new Date(`${cfg.start}T12:00:00`)) / 86_400_000));

// ---------------------------------------------------------------- schedule

function Schedule({ p, ui }) {
  const today = p.dash.today;
  const snapped = useRef(false);
  // Logging studied hours takes one automatic snapshot per visit (before the first change)
  const beforeLog = async () => {
    if (snapped.current) return;
    snapped.current = true;
    await ui.snap("log-session");
  };
  const total = (f) => p.days.reduce((s, d) => s + d[f], 0);
  return html`<div class="stack">
    <${Card} tone="blue" title="Schedule plan" left=${true}>
      <div class="pl-btn-row">
        <button type="button" class="pl-btn amber" onClick=${() => ui.open("holiday")}><${Icon} name="palm" />Add Holiday / Break</button>
        <button type="button" class="pl-btn blue" onClick=${() => ui.open("week")}><${Icon} name="copy" />Set Weekly Plan</button>
      </div>
      <div class="pl-table-wrap tall"><table class="pl-table pl-sched">
        <thead>
          <tr><th>Date</th><th>Day</th><th class="c">Hours planned</th><th class="c blue">Hours studied</th><th>Day's notes</th></tr>
          <tr class="pl-totals"><th colspan="2">Totals:</th><th class="c">${fix1(total("planned"))}</th><th class="c blue">${fix1(total("studied"))}</th>
            <th><button type="button" class="pl-mini" onClick=${() => ui.open("history")}><${Icon} name="history" />Revert / Restore Hours</button></th></tr>
        </thead>
        <tbody>${p.days.map((d) => html`<${DayRow} key=${d.date} d=${d} today=${today} beforeLog=${beforeLog} />`)}</tbody>
      </table></div>
      <div class="pl-btn-row">
        <button type="button" class="pl-btn" onClick=${() => saveSetting("planner_extra_days", p.cfg.extra + 7)}><${Icon} name="plus" />Add Rows</button>
        <span class="pl-note">7 more rows at the bottom, after the exam date${p.cfg.extra ? ` (${p.cfg.extra} added)` : ""}</span>
        ${p.cfg.extra ? html`<button type="button" class="pl-link" onClick=${() => saveSetting("planner_extra_days", 0)}>Remove added rows</button>` : null}
      </div>
    <//>
    <${Sessions} p=${p} />
  </div>`;
}

/** A number cell that saves when you leave it (or press Enter). */
function NumCell({ value, onCommit, label, blue, title }) {
  const shown = fix1(value);
  return html`<input type="number" class=${cls("pl-num", blue && "blue")} inputmode="decimal" min="0" max="24" step="0.5" value=${shown}
    aria-label=${label} title=${title} onChange=${async (e) => {
      const v = Number(e.target.value);
      if (e.target.value === "" || !Number.isFinite(v) || v < 0) { e.target.value = shown; return; }
      const changed = await onCommit(Math.min(24, v));
      if (!changed) e.target.value = shown;
    }} />`;
}

function DayRow({ d, today, beforeLog }) {
  const [note, setNote] = useState(d.note);
  useEffect(() => setNote(d.note), [d.note]);
  const weekend = weekdayOf(d.date) >= 5;
  const measured = d.studied - d.entry;
  return html`<tr class=${cls(d.holiday && "hol", d.date === today && "today", d.afterExam && "after")}>
    <td class="c-date"><span class="pl-tri" aria-hidden="true">▲</span>${d.date}
      <button type="button" class="pl-hol" title="Mark this day as Holiday / Day Off" aria-label=${`Holiday on ${d.date}`} aria-pressed=${d.holiday}
        onClick=${() => logEvents([holidayToggleEvent(d)])}><${Icon} name="palm" /></button>
      ${d.holiday ? html`<div class="pl-hol-name">${d.reason || "Holiday"}</div>` : null}</td>
    <td class=${weekend ? "we" : "wd"}>${d.weekday}</td>
    <td class="c"><${NumCell} value=${d.planned} label=${`Hours planned on ${d.date}`}
      onCommit=${async (v) => { const e = plannedEvent(d, v); if (e) await logEvents([e]); return Boolean(e); }} /></td>
    <td class="c"><${NumCell} blue=${true} value=${d.studied} label=${`Hours studied on ${d.date}`}
      title=${measured > 0.01 ? `Includes ${formatHours(measured)} the app measured or you logged as sessions` : undefined}
      onCommit=${async (v) => { const e = studiedEvent(d, v); if (!e) return false; await beforeLog(); await logEvents([e]); return true; }} /></td>
    <td><input type="text" class="pl-text" placeholder="..." value=${note} aria-label=${`Notes for ${d.date}`}
      onInput=${(e) => setNote(e.target.value)} onBlur=${() => note.trim() !== d.note && saveDay(d.date, d, { note: note.trim() })}
      onKeyDown=${(e) => e.key === "Enter" && e.target.blur()} /></td>
  </tr>`;
}

/** Sessions logged with a note (books, videos, CFI courses): add, edit, delete. */
function Sessions({ p }) {
  const [editing, setEditing] = useState(null);
  return html`<details class="card pl-sessions">
    <summary>Logged sessions (${p.hours.length})</summary>
    <div class="stack">
      <p class="small muted">Study away from the app with a note of what you did. It adds to that day's studied hours. Practice, reviews and
        reading in the app are counted by themselves.</p>
      <${HoursForm} />
      ${p.hours.length ? html`<ul class="list">${p.hours.map((x) => html`<li key=${x.id}>${editing === x.id
        ? html`<div class="item"><div class="grow"><${HoursForm} entry=${x} onDone=${() => setEditing(null)} /></div></div>`
        : html`<div class="item"><div class="grow"><strong>${formatHours(x.minutes / 60)}</strong> <span class="muted">· ${fmtDate(x.date)}</span>
            ${x.note ? html`<div class="sub">${x.note}</div>` : null}</div>
          <button type="button" class="btn" onClick=${() => setEditing(x.id)}>Edit</button>
          <button type="button" class="btn" aria-label="Delete" onClick=${() => confirm("Delete this entry?") && deleteHours(x)}>✕</button></div>`}</li>`)}</ul>` : null}
    </div>
  </details>`;
}

function HoursForm({ entry, onDone }) {
  const [date, setDate] = useState(entry?.date ?? localDay(Date.now()));
  const [h, setH] = useState(entry ? String(Math.floor(entry.minutes / 60)) : "");
  const [min, setMin] = useState(entry ? String(entry.minutes % 60) : "");
  const [note, setNote] = useState(entry?.note ?? "");
  const minutes = (Number(h) || 0) * 60 + (Number(min) || 0);
  const save = async (e) => {
    e.preventDefault();
    if (!(minutes > 0) || !date) return;
    await saveHours({ id: entry?.id, date, minutes, note: note.trim(), course: entry?.course });
    if (!entry) { setH(""); setMin(""); setNote(""); }
    onDone?.();
  };
  return html`<form class="stack hours-form" onSubmit=${save}>
    <div class="row">
      <label class="small stack">Date<input type="date" required value=${date} onInput=${(e) => setDate(e.target.value)} /></label>
      <label class="small stack">Hours<input type="number" inputmode="numeric" min="0" max="24" value=${h} onInput=${(e) => setH(e.target.value)} /></label>
      <label class="small stack">Minutes<input type="number" inputmode="numeric" min="0" max="59" step="5" value=${min} onInput=${(e) => setMin(e.target.value)} /></label>
    </div>
    <label class="small stack">What you did (optional)<input type="text" placeholder="e.g. Schweser book 3, FI video lectures" value=${note} onInput=${(e) => setNote(e.target.value)} /></label>
    <div class="row"><button class="btn primary" disabled=${!(minutes > 0)}>${entry ? "Save changes" : `Log ${minutes ? formatHours(minutes / 60) : "time"}`}</button>
      ${onDone && entry ? html`<button type="button" class="btn" onClick=${onDone}>Cancel</button>` : null}</div>
  </form>`;
}

// ---------------------------------------------------------------- readings

/** A reading change as an event; a value equal to what the app says clears your override. */
function readingEvent(r, change) {
  const next = { read: r.manual.read, reviewed: r.manual.reviewed, mastery: r.manual.mastery, note: r.manual.note ?? "" };
  for (const [k, v] of Object.entries(change)) next[k] = k === "note" ? v : v === r.auto[k] ? null : v;
  return ["planner", { kind: "reading", row: r.row, ...next }];
}

function Readings({ p }) {
  const [closed, setClosed] = useState(() => new Set());
  const [sel, setSel] = useState(() => new Set());
  const groups = orderTopicsBy(officialOrder(p.topics), p.cfg.order)
    .map((t) => ({ id: t.id, name: t.name, rows: p.readings.filter((r) => r.topic === t.id) })).filter((g) => g.rows.length);
  const allClosed = groups.every((g) => closed.has(g.id));
  const toggle = (set, setter, keys, on) => { const n = new Set(set); for (const k of keys) (on ? n.add(k) : n.delete(k)); setter(n); };
  const rowsOf = (ids) => p.readings.filter((r) => ids.has(r.row));
  const bulk = (change) => logEvents(rowsOf(sel).map((r) => readingEvent(r, change)));
  const all = p.readings.length > 0 && sel.size === p.readings.length;
  return html`<${Card} tone="green" title="Readings tracker" left=${true}
      action=${html`<button type="button" class="pl-mini" onClick=${() => setClosed(allClosed ? new Set() : new Set(groups.map((g) => g.id)))}>
        <${Icon} name=${allClosed ? "chevDown" : "chevUp"} />${allClosed ? "Expand all" : "Collapse all"}</button>`}>
    ${sel.size ? html`<div class="pl-bulk" role="toolbar" aria-label="Selected readings">
      <strong>${sel.size} selected</strong>
      <button type="button" class="pl-mini" onClick=${() => bulk({ read: true })}>Mark read</button>
      <button type="button" class="pl-mini" onClick=${() => bulk({ read: false })}>Mark unread</button>
      <button type="button" class="pl-mini" onClick=${() => bulk({ reviewed: true })}>Mark reviewed</button>
      <label class="pl-mini">Set mastery →<select value="" onChange=${(e) => { if (e.target.value) bulk({ mastery: Number(e.target.value) }); e.target.value = ""; }}>
        <option value="">…</option>${[1, 2, 3, 4, 5].map((l) => html`<option value=${l}>${l}: ${MASTERY_LABEL[l]}</option>`)}</select></label>
      <button type="button" class="pl-link" onClick=${() => setSel(new Set())}>Clear selection</button>
    </div>` : null}
    <div class="pl-table-wrap tall"><table class="pl-table pl-read">
      <thead><tr>
        <th class="c-sel"><input type="checkbox" aria-label="Select all readings" checked=${all}
          onChange=${(e) => setSel(e.target.checked ? new Set(p.readings.map((r) => r.row)) : new Set())} /></th>
        <th class="c-n">#</th><th class="c-topic">Topic area</th><th class="c-title">Title</th><th class="c">Read</th><th class="c">Reviewed</th>
        <th>Mastery level</th><th>Notes to self about reading</th></tr></thead>
      ${groups.map((g) => {
        const open = !closed.has(g.id);
        const ids = g.rows.map((r) => r.row);
        const read = g.rows.filter((r) => r.value.read).length;
        const allIn = ids.every((id) => sel.has(id));
        return html`<tbody key=${g.id}>
          <tr class="pl-grp"><td class="c-sel"><input type="checkbox" aria-label=${`Select all ${ids.length} readings in ${g.name}`} checked=${allIn}
              onChange=${(e) => toggle(sel, setSel, ids, e.target.checked)} /></td>
            <td colspan="7"><div class="pl-grp-row">
              <button type="button" class="pl-chev" aria-expanded=${open} aria-label=${`${open ? "Collapse" : "Expand"} ${g.name}`}
                onClick=${() => toggle(closed, setClosed, [g.id], open)}><${Icon} name=${open ? "chevUp" : "chevDown"} /></button>
              <strong>${g.name.toUpperCase()}</strong>
              <span class="pl-pill">${ids.length} readings</span>
              <span class=${cls("pl-pill", read === ids.length && "ok")}>${read}/${ids.length} read</span>
              <button type="button" class="pl-link" onClick=${() => toggle(sel, setSel, ids, !allIn)}>${allIn ? "Clear topic" : "Select all in topic"}</button>
            </div></td></tr>
          ${open ? g.rows.map((r) => html`<${ReadingRow} key=${r.row} r=${r} selected=${sel.has(r.row)}
            onSelect=${(on) => toggle(sel, setSel, [r.row], on)} />`) : null}
        </tbody>`;
      })}
    </table></div>
    <p class="pl-note">Read, Reviewed and Mastery follow the app until you set them: <b>read</b> once every module is marked finished,
      <b>reviewed</b> once most of its LOS are practised, mastery from your answers. A dot marks a value you set; setting it back to what the
      app says removes the dot. Your app progress is never changed.</p>
  <//>`;
}

function ReadingRow({ r, selected, onSelect }) {
  const [note, setNote] = useState(r.manual.note);
  useEffect(() => setNote(r.manual.note), [r.manual.note]);
  const set = (change) => logEvents([readingEvent(r, change)]);
  const mine = (f) => (r.manual[f] != null ? html`<i class="pl-mine" title="Set by you"></i>` : null);
  return html`<tr class=${cls("reading-row", selected && "sel")}>
    <td class="c-sel"><input type="checkbox" aria-label=${`Select reading ${r.row}`} checked=${selected} onChange=${(e) => onSelect(e.target.checked)} /></td>
    <td class="c-n">${r.row}</td>
    <td class="c-topic">${r.topicName}</td>
    <td class="c-title"><a href=${href("m", r.modules[0])}>${r.title}</a></td>
    <td class="c"><input type="checkbox" aria-label="Read" checked=${r.value.read} onChange=${(e) => set({ read: e.target.checked })} />${mine("read")}</td>
    <td class="c"><input type="checkbox" aria-label="Reviewed" checked=${r.value.reviewed} onChange=${(e) => set({ reviewed: e.target.checked })} />${mine("reviewed")}</td>
    <td><select class="pl-select" aria-label="Mastery level" value=${r.manual.mastery ?? "auto"}
        onChange=${(e) => logEvents([["planner", { ...readingEvent(r, {})[1], mastery: e.target.value === "auto" ? null : Number(e.target.value) }]])}>
      <option value="auto">${r.auto.mastery}: ${MASTERY_LABEL[r.auto.mastery]} (app)</option>
      ${[1, 2, 3, 4, 5].map((l) => html`<option value=${l}>${l}: ${MASTERY_LABEL[l]}</option>`)}</select>${mine("mastery")}</td>
    <td><input type="text" class="pl-text" placeholder="..." value=${note} aria-label=${`Notes on reading ${r.row}`}
      onInput=${(e) => setNote(e.target.value)} onBlur=${() => note.trim() !== r.manual.note && set({ note: note.trim() })}
      onKeyDown=${(e) => e.key === "Enter" && e.target.blur()} /></td>
  </tr>`;
}

// ---------------------------------------------------------------- mocks

function Mocks({ p, ui }) {
  const add = () => ui.open({ kind: "mock", mock: null });
  return html`<${Card} tone="purple" title=${html`<span class="pl-dot"></span>Mocks tracker`} left=${true}
      action=${p.mocks.length ? html`<button type="button" class="pl-btn solid purple" onClick=${add}><${Icon} name="plus" />Add Mock</button>` : null}>
    ${p.mocks.length ? html`<div class="pl-table-wrap"><table class="pl-table pl-mocks">
        <thead><tr><th>Date</th><th>Provider</th><th>Mock name</th><th class="n">Score %</th><th class="n">Target %</th><th class="n">Delta</th><th>Notes</th><th></th></tr></thead>
        <tbody>${p.mocks.map((m) => html`<tr key=${m.id}>
          <td>${fmtDate(m.date)}</td><td>${m.provider || "—"}</td><td>${m.name || "Mock"}</td>
          <td class="n"><strong>${(m.score * 100).toFixed(1)}</strong></td><td class="n muted">${(m.target * 100).toFixed(1)}</td>
          <td class=${cls("n", m.delta >= 0 ? "pos" : "neg")}>${signed(m.delta * 100)}</td><td class="pl-notes">${m.note || ""}</td>
          <td class="pl-acts">${m.source === "manual" ? html`
            <button type="button" class="pl-icon-btn" aria-label="Edit mock" onClick=${() => ui.open({ kind: "mock", mock: m })}><${Icon} name="edit" /></button>
            <button type="button" class="pl-icon-btn danger" aria-label="Delete mock" onClick=${() => confirm("Delete this mock?") && deleteMock(m)}><${Icon} name="trash" /></button>`
            : html`<span class="chip" title="Sat in this app">app</span>`}</td>
        </tr>`)}</tbody>
      </table></div>
      <p class="pl-note">Target = the benchmark for that point of your study period (37.5% at the start, 72.5% on exam day).</p>`
    : html`<div class="pl-empty-state">
        <span class="pl-empty-icon"><${Icon} name="clipboard" /></span>
        <strong>No mock exams logged yet</strong>
        <p>Record your practice scores, dates, and notes here to track your progress and target weak areas before exam day.</p>
        <button type="button" class="pl-btn solid purple" onClick=${add}><${Icon} name="plus" />Log Your First Mock</button>
      </div>`}
  <//>`;
}

function MockDialog({ mock, onClose }) {
  const [m, setM] = useState(() => ({ provider: mock?.provider ?? "", name: mock?.name ?? "",
    score: mock ? String(Math.round(mock.score * 1000) / 10) : "", date: mock?.date ?? localDay(Date.now()), note: mock?.note ?? "" }));
  const field = (k) => (e) => { const val = e.target.value; setM((x) => ({ ...x, [k]: val })); };
  const score = Number(m.score);
  const ok = m.date && m.score !== "" && score >= 0 && score <= 100;
  const save = async (e) => {
    e.preventDefault();
    if (!ok) return;
    await saveMock({ ...m, id: mock?.id, score: score / 100 });
    onClose();
  };
  return html`<${Modal} title=${mock ? "Edit Mock" : "Add New Mock"} tone="purple" onClose=${onClose}>
    <form class="pl-form" noValidate onSubmit=${save}>
      <div class="pl-form-grid">
        <label>Provider<input type="text" placeholder="e.g. Schweser" value=${m.provider} onInput=${field("provider")} /></label>
        <label>Mock name<input type="text" placeholder="e.g. Mock 1" value=${m.name} onInput=${field("name")} /></label>
        <label>Score (%)<input type="number" inputmode="decimal" min="0" max="100" step="0.1" required value=${m.score} onInput=${field("score")} /></label>
        <label>Date<input type="date" required value=${m.date} onInput=${field("date")} /></label>
        <label class="full">Notes<textarea rows="3" value=${m.note} onInput=${field("note")}></textarea></label>
      </div>
      <div class="modal-actions"><button type="button" class="pl-text-btn" onClick=${onClose}>Cancel</button>
        <button class="pl-btn solid purple" disabled=${!ok}>Save Mock</button></div>
    </form>
  <//>`;
}

// ---------------------------------------------------------------- dialogs

function DatesDialog({ p, ui, onClose }) {
  const [v, setV] = useState({ start: p.cfg.start, exam: p.cfg.exam, hours: String(p.cfg.hours), target: String(Math.round(p.cfg.target * 100)) });
  const field = (k) => (e) => { const val = e.target.value; setV((x) => ({ ...x, [k]: val })); };
  const hours = Number(v.hours), target = Number(v.target);
  const err = !v.start || !v.exam ? "Pick both dates." : v.start > v.exam ? "The start date has to be on or before the exam date."
    : !(hours > 0) ? "Target hours must be above 0." : !(target > 0 && target <= 100) ? "Target score must be between 1 and 100%." : null;
  const save = async (e) => {
    e.preventDefault();
    if (err) return;
    if (v.start !== p.cfg.start || v.exam !== p.cfg.exam) await ui.snap("date-change");
    const out = [];
    if (v.start !== p.cfg.start) out.push(["setting", { key: "planner_start", value: v.start }]);
    if (v.exam !== p.cfg.exam) out.push(["setting", { key: "exam_date", value: v.exam }]);
    if (hours !== p.cfg.hours) out.push(["setting", { key: "planner_hours", value: hours }]);
    if (Math.abs(target / 100 - p.cfg.target) > 1e-9) out.push(["setting", { key: "planner_target", value: target / 100 }]);
    await logEvents(out);
    onClose();
  };
  return html`<${Modal} title="Dates & Targets" icon="planner" onClose=${onClose}>
    <form class="pl-form" noValidate onSubmit=${save}>
      <div class="pl-form-grid">
        <label>Start date<input type="date" value=${v.start} onInput=${field("start")} /></label>
        <label>Exam date<input type="date" value=${v.exam} onInput=${field("exam")} /></label>
        <label>Target total hours<input type="number" min="1" step="10" value=${v.hours} onInput=${field("hours")} /></label>
        <label>Target score (%)<input type="number" min="1" max="100" step="1" value=${v.target} onInput=${field("target")} /></label>
      </div>
      <p class="pl-note">The exam date is the same one Today's plan uses. Changing a date saves a snapshot first (History & Backups).</p>
      ${err ? html`<p class="pl-err" role="alert">${err}</p>` : null}
      <div class="modal-actions"><button type="button" class="pl-text-btn" onClick=${onClose}>Cancel</button>
        <button class="pl-btn solid blue" disabled=${Boolean(err)}>Save</button></div>
    </form>
  <//>`;
}

function WeekDialog({ p, ui, onClose }) {
  const [week, setWeek] = useState(() => p.dash.weekPlan.map((h) => String(Math.round(h * 2) / 2)));
  const [preserve, setPreserve] = useState(true);
  const values = week.map((h) => (h === "" ? 0 : Math.max(0, Number(h) || 0)));
  const total = weeklyPlanTotal(p.days, values, preserve);
  const apply = async (e) => {
    e.preventDefault();
    await ui.snap("weekly-plan");
    await logEvents(weeklyPlanEvents(p.days, values, preserve));
    onClose();
  };
  return html`<${Modal} title="Set Weekly Plan" onClose=${onClose}>
    <form class="pl-form" noValidate onSubmit=${apply}>
      <p>Set your baseline planned hours for a typical week. This will be applied to <b>all days</b> in your schedule.
        You can still make individual modifications for holidays or events.</p>
      <div class="pl-total-box">Total Scheduled Hours: <b>${fix1(total)}</b> hrs</div>
      <div class="pl-week-inputs">${WEEKDAYS.map((w, i) => html`<label class=${i >= 5 ? "we" : ""}>${w.toUpperCase()}
        <input type="number" min="0" max="24" step="0.5" inputmode="decimal" value=${week[i]}
          onInput=${(e) => { const v = e.target.value; setWeek((w) => w.map((x, k) => (k === i ? v : x))); }} /></label>`)}</div>
      <label class="pl-check"><input type="checkbox" checked=${preserve} onChange=${(e) => setPreserve(e.target.checked)} />
        <span>Preserve existing entries</span> <span class="pl-note">(days you changed by hand and holidays keep their hours)</span></label>
      <div class="modal-actions"><button type="button" class="pl-text-btn" onClick=${onClose}>Cancel</button>
        <button class="pl-btn solid blue">Apply to Schedule</button></div>
    </form>
  <//>`;
}

function HolidayDialog({ p, ui, onClose }) {
  const today = localDay(Date.now());
  const [from, setFrom] = useState(today);
  const [to, setTo] = useState(today);
  const [name, setName] = useState("");
  const [zero, setZero] = useState(true);
  const n = spanCount(from, to);
  const quick = [["1 Day", 1], ["3 Days", 3], ["1 Week", 7], ["2 Weeks", 14]];
  const apply = async (e) => {
    e.preventDefault();
    if (!n) return;
    await ui.snap("holiday");
    await logEvents(holidayEvents(p.days, from, to, name.trim(), zero));
    onClose();
  };
  return html`<${Modal} title="Add Holiday / Study Break" icon="palm" tone="amber" onClose=${onClose}>
    <form class="pl-form" noValidate onSubmit=${apply}>
      <p>Mark specific dates or an entire vacation period where you will be taking time off. Planned study hours will be automatically
        set to zero for these days.</p>
      <div class="pl-form-grid">
        <label>Start date<input type="date" required value=${from} onInput=${(e) => { setFrom(e.target.value); if (e.target.value > to) setTo(e.target.value); }} /></label>
        <label>End date<input type="date" required value=${to} min=${from} onInput=${(e) => setTo(e.target.value)} /></label>
      </div>
      <div class="pl-quick"><span class="pl-k">Quick span</span>${quick.map(([label, days]) => html`<button type="button" class="pl-chip-btn"
        aria-pressed=${n === days} onClick=${() => from && setTo(addDays(from, days - 1))}>${label}</button>`)}</div>
      <label class="pl-full">Holiday name / reason (optional)<input type="text" placeholder="e.g. Summer Vacation, Bank Holiday, Family Trip..."
        value=${name} onInput=${(e) => setName(e.target.value)} /></label>
      <label class="pl-check amber"><input type="checkbox" checked=${zero} onChange=${(e) => setZero(e.target.checked)} />
        <span>Set planned study hours to <b>0.0 hrs</b> for this period</span></label>
      <div class="pl-info">Selected schedule span: <b>${n} day${n === 1 ? "" : "s"} affected</b></div>
      <div class="modal-actions"><button type="button" class="pl-text-btn" onClick=${onClose}>Cancel</button>
        <button class="pl-btn solid amber" disabled=${!n}><${Icon} name="check" />Apply Holiday</button></div>
    </form>
  <//>`;
}

function OrderDialog({ p, onClose }) {
  const official = officialOrder(p.topics);
  const [order, setOrder] = useState(() => orderTopicsBy(official, p.cfg.order).map((t) => t.id));
  const byId = new Map(p.topics.map((t) => [t.id, t]));
  const totalW = p.topics.reduce((s, t) => s + t.weight, 0) || 1;
  const isDefault = order.every((id, i) => id === official[i].id);
  const move = (i, d) => { const n = [...order]; [n[i], n[i + d]] = [n[i + d], n[i]]; setOrder(n); };
  const save = async () => {
    await saveSetting("topic_order", isDefault ? null : order);
    onClose();
  };
  return html`<${Modal} title="Customize Topic Order" sub="CFA • Level 2" icon="list" onClose=${onClose}
      footer=${html`<button type="button" class="pl-text-btn" disabled=${isDefault} onClick=${() => setOrder(official.map((t) => t.id))}>Reset to Default</button>
        <span class="grow"></span><button type="button" class="pl-text-btn" onClick=${onClose}>Cancel</button>
        <button type="button" class="pl-btn solid blue" onClick=${save}><${Icon} name="check" />Save Topic Order</button>`}>
    <div class="pl-info blue"><b>Note:</b> Reordering propagates to your Study Planner schedule, Readings, and the Study and Practice topic
      lists. Mock exams keep the official topic order.</div>
    <ol class="pl-order">${order.map((id, i) => html`<li key=${id}>
      <span class="pl-order-n">${i + 1}</span>
      <div class="grow"><strong>${byId.get(id)?.name ?? id}</strong><div class="pl-mono">Weight: ${wt(byId.get(id).weight / totalW)}</div></div>
      <button type="button" class="pl-icon-btn" aria-label=${`Move ${byId.get(id)?.name} up`} disabled=${i === 0} onClick=${() => move(i, -1)}><${Icon} name="up" /></button>
      <button type="button" class="pl-icon-btn" aria-label=${`Move ${byId.get(id)?.name} down`} disabled=${i === order.length - 1} onClick=${() => move(i, 1)}><${Icon} name="down" /></button>
    </li>`)}</ol>
  <//>`;
}

function HistoryDialog({ p, ui, onClose }) {
  const [list, setList] = useState(null);
  const [msg, setMsg] = useState("");
  const fileRef = useRef(null);
  const reload = () => listSnapshots().then(setList, () => setList([]));
  useEffect(() => { reload(); }, []);
  const create = async () => { await saveSnapshot("manual", snapshotData(p.cfg, p.days)); setMsg("Snapshot saved."); reload(); };
  const restore = async (snap) => {
    if (!confirm(`Restore the schedule from ${new Date(snap.createdAt).toLocaleString()}? Your current schedule is saved as a snapshot first.`)) return;
    try {
      const events = restoreEvents(snap.data, p.events);
      await ui.snap("before-restore");
      await logEvents(events);
      setMsg("Restored."); reload();
    } catch (e) { setMsg(String(e.message ?? e)); }
  };
  const exportJson = () => {
    const data = {
      format: "cfa-trainer-planner", version: 1, exportedAt: new Date().toISOString(), ...snapshotData(p.cfg, p.days),
      readings: p.readings.map((r) => ({ id: r.row, topic: r.topic, title: r.title, read: r.value.read, reviewed: r.value.reviewed,
        mastery: r.value.mastery, notes: r.manual.note ?? "" })),
      mocks: p.mocks.filter((m) => m.source === "manual").map((m) => ({ id: m.id, provider: m.provider, name: m.name,
        score: Math.round(m.score * 1000) / 10, date: m.date, notes: m.note ?? "" })),
    };
    const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }));
    const a = Object.assign(document.createElement("a"), { href: url, download: `study-planner-${localDay(Date.now())}.json` });
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  const importJson = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    try {
      const data = JSON.parse(await file.text());
      const events = importEvents(data, p);
      if (!confirm(`Import this backup (${data.schedule.length} days, ${data.readings?.length ?? 0} readings, ${data.mocks?.length ?? 0} mocks)? Your current schedule is saved as a snapshot first.`)) return;
      await ui.snap("before-import");
      await logEvents(events);
      setMsg("Imported."); reload();
    } catch (err) { setMsg(err instanceof SyntaxError ? "That file isn't valid JSON." : String(err.message ?? err)); }
  };
  return html`<${Modal} title="Schedule History & Backups" sub="Restore previous versions, create snapshots, or export a backup copy." icon="history"
      onClose=${onClose} footer=${html`<span class="grow"></span><button type="button" class="pl-btn" onClick=${onClose}>Close</button>`}>
    <div class="pl-btn-row">
      <button type="button" class="pl-btn blue" onClick=${create}><${Icon} name="save" />Create Snapshot Now</button>
      <button type="button" class="pl-btn" onClick=${exportJson}><${Icon} name="download" />Export Schedule (JSON)</button>
      <button type="button" class="pl-btn" onClick=${() => fileRef.current?.click()}><${Icon} name="upload" />Import JSON</button>
      <input ref=${fileRef} type="file" accept="application/json,.json" hidden onChange=${importJson} />
    </div>
    ${msg ? html`<p class="pl-note" role="status">${msg}</p>` : null}
    ${list == null ? html`<${Loading} />` : list.length ? html`<ul class="pl-snaps">${list.map((s) => {
      const sched = s.data?.schedule ?? [];
      const sum = (f) => sched.reduce((x, d) => x + (Number(d[f]) || 0), 0);
      return html`<li key=${s.id}><div class="grow"><strong>${new Date(s.createdAt).toLocaleString()}</strong>
          <div class="pl-note">${REASONS[s.reason] ?? s.reason} · planned ${fix1(sum("planned"))} h · studied ${fix1(sum("studied"))} h</div></div>
        <button type="button" class="pl-mini" onClick=${() => restore(s)}>Restore</button></li>`;
    })}</ul>
    <p class="pl-note">This device keeps the last ${SNAP_MAX} snapshots. Export a backup to keep one longer or move it to another device.</p>`
    : html`<p class="pl-empty-line">No automated snapshots saved yet. Snapshots are created automatically before date changes, when logging study
        sessions, or when clicking "Create Snapshot Now".</p>`}
  <//>`;
}

/** The events an exported backup brings in: schedule and settings, readings you set, mocks you logged. */
function importEvents(data, p) {
  if (data?.format !== "cfa-trainer-planner") throw new Error("This file isn't a study planner backup.");
  checkScheduleData(data);
  const out = restoreEvents(data, p.events);
  const byRow = new Map(p.readings.map((r) => [r.row, r]));
  for (const x of Array.isArray(data.readings) ? data.readings : []) {
    const r = byRow.get(Number(x?.id));
    if (!r) continue;
    const change = {};
    if (typeof x.read === "boolean" && x.read !== r.value.read) change.read = x.read;
    if (typeof x.reviewed === "boolean" && x.reviewed !== r.value.reviewed) change.reviewed = x.reviewed;
    if ([1, 2, 3, 4, 5].includes(x.mastery) && x.mastery !== r.value.mastery) change.mastery = x.mastery;
    if (typeof x.notes === "string" && x.notes !== (r.manual.note ?? "")) change.note = x.notes;
    if (Object.keys(change).length) out.push(readingEvent(r, change));
  }
  const known = new Map(p.mocks.filter((m) => m.source === "manual").map((m) => [m.id, m]));
  for (const m of Array.isArray(data.mocks) ? data.mocks : []) {
    const score = Number(m?.score);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(m?.date ?? "") || !(score >= 0 && score <= 100)) continue;
    const next = { provider: String(m.provider ?? ""), name: String(m.name ?? ""), score: score / 100, date: m.date, note: String(m.notes ?? "") };
    const cur = typeof m.id === "string" ? known.get(m.id) : null;
    if (cur && cur.provider === next.provider && cur.name === next.name && Math.abs(cur.score - next.score) < 1e-9 && cur.date === next.date && (cur.note ?? "") === next.note) continue;
    out.push(["planner", { kind: "mock", id: typeof m.id === "string" && m.id ? m.id : crypto.randomUUID(), ...next }]);
  }
  return out;
}
