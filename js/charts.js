// Small, dependency-free charts. Single series in --series-1; coverage uses a validated
// two-step ordinal ramp (--ord-1 studied, --ord-2 practised). Every chart has a hover/tap
// tooltip and prints its key values as text, so nothing depends on color alone.

import { MIN_N, TARGET, formatMs, pct } from "./core/analytics.js";
import { losWord } from "./core/space.js";
import { html, useRef, useState } from "./lib.js";

function useTooltip() {
  const [tip, setTip] = useState(null); // {x, y, lines}
  const box = useRef(null);
  const show = (evt, lines) => {
    const r = box.current.getBoundingClientRect();
    const p = evt.touches?.[0] ?? evt;
    setTip({ x: p.clientX - r.left, y: p.clientY - r.top, lines });
  };
  const view = tip && html`<div class="viz-tip" role="tooltip"
      style=${`left:${Math.min(Math.max(tip.x, 70), (box.current?.clientWidth ?? 300) - 70)}px;top:${tip.y}px`}>
    ${tip.lines.map((l, i) => (i ? html`<div>${l}</div>` : html`<strong>${l}</strong>`))}</div>`;
  return { box, show, hide: () => setTip(null), view };
}

/** Horizontal bars of accuracy (0–1) with a target marker. Rows below MIN_N are muted. */
export function AccuracyBars({ rows, label = "Accuracy" }) {
  const t = useTooltip();
  return html`<div class="viz-root bars" ref=${t.box} onPointerLeave=${t.hide}>
    <div class="bars-axis small muted"><span>0%</span><span style=${`left:${TARGET * 100}%`}>target ${pct(TARGET)}</span><span>100%</span></div>
    ${rows.map((r) => {
      const lines = [r.label, `${label}: ${pct(r.acc)} (${r.correct}/${r.n})`, r.medianMs != null ? `Median time ${formatMs(r.medianMs)}` : null].filter(Boolean);
      return html`<div class=${`bar-row ${r.n >= MIN_N ? "" : "thin"}`} onPointerMove=${(e) => t.show(e, lines)} onClick=${(e) => t.show(e, lines)}>
        <div class="bar-label"><span>${r.label}</span><span class="small muted">${r.n >= MIN_N ? pct(r.acc) : `n = ${r.n}`}</span></div>
        <div class="bar-track"><span class="bar-fill" style=${`width:${(r.acc ?? 0) * 100}%`}></span>
          <span class="bar-target" style=${`left:${TARGET * 100}%`}></span></div>
        <div class="small muted bar-n">${r.n} answered${r.n < MIN_N ? " · too few to judge" : ""}</div>
      </div>`;
    })}
    ${t.view}
  </div>`;
}

/** Readiness per topic: bar = mean mastery, whisker = credible band, tick = target. */
export function ReadinessBars({ rows, target }) {
  const t = useTooltip();
  return html`<div class="viz-root bars" ref=${t.box} onPointerLeave=${t.hide}>
    ${rows.map((r) => {
      const lines = [r.label, `Readiness ${pct(r.mean)} (likely ${pct(r.lo)}–${pct(r.hi)})`, `${pct(r.coverage)} of ${losWord()} practised`, `Exam weight ${pct(r.weight, 1)}`];
      return html`<div class="bar-row" onPointerMove=${(e) => t.show(e, lines)} onClick=${(e) => t.show(e, lines)}>
        <div class="bar-label"><span>${r.label}</span><span class="small muted">${pct(r.mean)} · ${pct(r.coverage)} practised</span></div>
        <div class="bar-track"><span class="bar-fill" style=${`width:${r.mean * 100}%`}></span>
          ${r.lo != null ? html`<span class="whisker" style=${`left:${r.lo * 100}%;width:${(r.hi - r.lo) * 100}%`}></span>` : null}
          <span class="bar-target" style=${`left:${target * 100}%`}></span></div>
      </div>`;
    })}
    ${t.view}
  </div>`;
}

const W = 320, H = 130, PAD_L = 28, PAD_B = 18, PAD_T = 10, PAD_R = 8;
const plotH = H - PAD_B - PAD_T;

/** Daily answered counts (columns) for the last N days. */
export function DailyColumns({ rows }) {
  const t = useTooltip();
  const max = Math.max(5, ...rows.map((r) => r.n));
  const step = (W - PAD_L - PAD_R) / rows.length;
  const bw = Math.min(24, step - 2);
  const y = (v) => PAD_T + plotH * (1 - v / max);
  return html`<div class="viz-root" ref=${t.box} onPointerLeave=${t.hide}>
    <svg viewBox=${`0 0 ${W} ${H}`} role="img" aria-label="Questions answered per day, last 30 days">
      <line class="grid" x1=${PAD_L} x2=${W - PAD_R} y1=${y(max)} y2=${y(max)} />
      <line class="grid" x1=${PAD_L} x2=${W - PAD_R} y1=${H - PAD_B} y2=${H - PAD_B} />
      <text class="axis" x=${PAD_L - 4} y=${y(max) + 4} text-anchor="end">${max}</text>
      <text class="axis" x=${PAD_L - 4} y=${H - PAD_B + 4} text-anchor="end">0</text>
      ${rows.map((r, i) => {
        const x = PAD_L + i * step + (step - bw) / 2;
        const h = (H - PAD_B) - y(r.n);
        const lines = [r.day, `${r.n} answered`, r.n ? `${pct(r.correct / r.n)} correct` : "no practice"];
        return html`<g onPointerMove=${(e) => t.show(e, lines)} onClick=${(e) => t.show(e, lines)}>
          <rect class="hit" x=${PAD_L + i * step} y="0" width=${step} height=${H - PAD_B} />
          ${r.n ? html`<path class="col" d=${roundedTop(x, y(r.n), bw, h, Math.min(4, h))} />` : null}
        </g>`;
      })}
      <text class="axis" x=${PAD_L} y=${H - 3}>${rows[0]?.day.slice(5)}</text>
      <text class="axis" x=${W - PAD_R} y=${H - 3} text-anchor="end">today</text>
    </svg>
    ${t.view}
  </div>`;
}

function roundedTop(x, y, w, h, r) {
  return `M${x},${y + h} V${y + r} Q${x},${y} ${x + r},${y} H${x + w - r} Q${x + w},${y} ${x + w},${y + r} V${y + h} Z`;
}

/** Rolling accuracy line (gaps where there are too few answers), with the target as a hairline. */
export function AccuracyLine({ rows, label = "7-day accuracy", target = TARGET }) {
  const t = useTooltip();
  const step = (W - PAD_L - PAD_R) / Math.max(rows.length - 1, 1);
  const x = (i) => PAD_L + i * step;
  const y = (v) => PAD_T + plotH * (1 - v);
  const segments = [];
  let cur = [];
  rows.forEach((r, i) => {
    if (r.acc == null) { if (cur.length) segments.push(cur); cur = []; } else cur.push([x(i), y(r.acc)]);
  });
  if (cur.length) segments.push(cur);
  const lastIdx = rows.map((r) => r.acc != null).lastIndexOf(true);
  const [hover, setHover] = useState(null);
  const move = (e) => {
    const r = t.box.current.querySelector("svg").getBoundingClientRect();
    const p = e.touches?.[0] ?? e;
    const i = Math.round(((p.clientX - r.left) * (W / r.width) - PAD_L) / step);
    const k = Math.max(0, Math.min(rows.length - 1, i));
    setHover(k);
    const row = rows[k];
    t.show(e, [row.day, row.acc == null ? `not enough answers yet (${row.n})` : `${label} ${pct(row.acc)}`, `${row.n} answers in window`]);
  };
  return html`<div class="viz-root" ref=${t.box} onPointerLeave=${() => { t.hide(); setHover(null); }}>
    <svg viewBox=${`0 0 ${W} ${H}`} role="img" aria-label="Seven-day rolling accuracy" onPointerMove=${move} onClick=${move}>
      ${[0, 0.5, 1].map((v) => html`<line class="grid" x1=${PAD_L} x2=${W - PAD_R} y1=${y(v)} y2=${y(v)} /><text class="axis" x=${PAD_L - 4} y=${y(v) + 3} text-anchor="end">${v * 100}</text>`)}
      <line class="target" x1=${PAD_L} x2=${W - PAD_R} y1=${y(target)} y2=${y(target)} />
      <text class="axis target-label" x=${PAD_L - 4} y=${y(target) + 3} text-anchor="end">${Math.round(target * 100)}</text>
      ${segments.map((s) => html`<polyline class="line" points=${s.map((p) => p.join(",")).join(" ")} />`)}
      ${lastIdx >= 0 ? html`<circle class="dot" cx=${x(lastIdx)} cy=${y(rows[lastIdx].acc)} r="4" />` : null}
      ${hover != null ? html`<line class="crosshair" x1=${x(hover)} x2=${x(hover)} y1="0" y2=${H - PAD_B} />` : null}
      <rect class="hit" x="0" y="0" width=${W} height=${H} />
    </svg>
    ${t.view}
  </div>`;
}

const STATE_LABEL = { untouched: "Not started", studied: "Studied", practised: "Practised" };

/** One cell per module, grouped by topic: untouched / studied / practised. */
export function CoverageGrid({ topics, states }) {
  const t = useTooltip();
  return html`<div class="viz-root coverage" ref=${t.box} onPointerLeave=${t.hide}>
    <div class="legend small">${["untouched", "studied", "practised"].map((s) => html`<span><i class=${`cell ${s}`}></i>${STATE_LABEL[s]}</span>`)}</div>
    ${topics.map((topic) => {
      const mods = topic.readings.flatMap((r) => r.modules);
      const counts = { untouched: 0, studied: 0, practised: 0 };
      mods.forEach((m) => counts[states.get(m.id)]++);
      return html`<div class="cov-row">
        <div class="cov-label small"><span>${topic.name}</span><span class="muted">${counts.practised + counts.studied}/${mods.length}</span></div>
        <div class="cov-cells">${mods.map((m) => {
          const lines = [m.title, `Module ${m.id.slice(1).replace(/^0/, "")} · ${STATE_LABEL[states.get(m.id)]}`];
          return html`<a class=${`cell ${states.get(m.id)}`} href=${`#/m/${m.id}`} aria-label=${`${m.title}: ${STATE_LABEL[states.get(m.id)]}`}
            onPointerMove=${(e) => t.show(e, lines)}></a>`;
        })}</div>
      </div>`;
    })}
    ${t.view}
  </div>`;
}

/**
 * Hours per week: app time (darker) stacked under hand-logged time (lighter), with the week's
 * planned hours as a tick. Uses the validated two-step ordinal ramp.
 */
export function WeeklyHours({ rows, endLabel = "exam" }) {
  const t = useTooltip();
  const max = Math.max(5, ...rows.map((r) => Math.max(r.app + r.manual, r.planned)));
  const top = Math.ceil(max / 5) * 5;
  const step = (W - PAD_L - PAD_R) / Math.max(1, rows.length);
  const bw = Math.max(3, Math.min(18, step - 3));
  const y = (v) => PAD_T + plotH * (1 - v / top);
  const fmt = (h) => `${h.toFixed(1)} h`;
  return html`<div class="viz-root" ref=${t.box} onPointerLeave=${t.hide}>
    <div class="legend small"><span><i class="cell practised"></i>In the app</span><span><i class="cell studied"></i>Logged by you</span>
      <span><i class="tick-key"></i>Planned</span></div>
    <svg viewBox=${`0 0 ${W} ${H}`} role="img" aria-label="Study hours per week: app time, logged time and planned hours">
      ${[top / 2, top].map((v) => html`<line class="grid" x1=${PAD_L} x2=${W - PAD_R} y1=${y(v)} y2=${y(v)} />
        <text class="axis" x=${PAD_L - 4} y=${y(v) + 3} text-anchor="end">${v}</text>`)}
      <line class="grid" x1=${PAD_L} x2=${W - PAD_R} y1=${H - PAD_B} y2=${H - PAD_B} />
      <text class="axis" x=${PAD_L - 4} y=${H - PAD_B + 3} text-anchor="end">0</text>
      ${rows.map((r, i) => {
        const x = PAD_L + i * step + (step - bw) / 2;
        const base = H - PAD_B;
        const hApp = base - y(r.app);
        const hMan = base - y(r.manual);
        const gap = r.app && r.manual ? 2 : 0;
        const lines = [`Week of ${r.label}${r.current ? " (this week)" : ""}`, `Studied ${fmt(r.app + r.manual)} of ${fmt(r.planned)} planned`,
          `App ${fmt(r.app)} · logged ${fmt(r.manual)}`];
        return html`<g onPointerMove=${(e) => t.show(e, lines)} onClick=${(e) => t.show(e, lines)}>
          <rect class="hit" x=${PAD_L + i * step} y="0" width=${step} height=${base} />
          ${r.app > 0 ? html`<path class="col-app" d=${roundedTop(x, base - hApp, bw, hApp, r.manual ? 0 : Math.min(4, hApp))} />` : null}
          ${r.manual > 0 ? html`<path class="col-manual" d=${roundedTop(x, base - hApp - gap - hMan, bw, hMan, Math.min(4, hMan))} />` : null}
          ${r.planned > 0 ? html`<line class="plan-tick" x1=${x - 2} x2=${x + bw + 2} y1=${y(r.planned)} y2=${y(r.planned)} />` : null}
          ${r.current && i > 1 && i < rows.length - 3 ? html`<text class="axis" x=${x + bw / 2} y=${H - 3} text-anchor="middle">now</text>` : null}
          ${r.current ? html`<path class="now-mark" d=${`M${x + bw / 2 - 3},${base + 2} h6 l-3,4 z`} />` : null}
        </g>`;
      })}
      <text class="axis" x=${PAD_L} y=${H - 3}>${rows[0]?.label}</text>
      <text class="axis" x=${W - PAD_R} y=${H - 3} text-anchor="end">${endLabel}</text>
    </svg>
    ${t.view}
  </div>`;
}

// ---------------------------------------------------------------- study planner

const shortDay = (date) => new Date(`${date}T12:00:00`).toLocaleDateString(undefined, { day: "numeric", month: "short" });
const hrs = (h) => `${Math.round(h)} h`;

/**
 * Burn-up: cumulative hours studied (line + soft area) against the cumulative plan (dashed hairline)
 * from the start date to the exam, with a dotted projection from today at the recent pace.
 * One axis (hours); crosshair tooltip on any day.
 */
export function PaceChart({ series }) {
  const t = useTooltip();
  const [hover, setHover] = useState(null);
  const { rows, todayIdx, projected, plan, studied, pace } = series;
  const PH = 160, PL = 30, PR = 62, PT = 10, PB = 18;
  const top = Math.max(10, Math.ceil(Math.max(plan, projected, studied) / 50) * 50);
  const n = Math.max(1, rows.length - 1);
  const x = (i) => PL + ((W - PL - PR) * i) / n;
  const y = (v) => PT + (PH - PT - PB) * (1 - v / top);
  const base = PH - PB;
  const planPts = rows.map((r, i) => `${x(i)},${y(r.plan)}`).join(" ");
  const done = todayIdx >= 0 ? rows.slice(0, todayIdx + 1) : [];
  const studPts = done.map((r, i) => `${x(i)},${y(r.studied)}`).join(" ");
  const area = done.length ? `M${x(0)},${base} L${studPts.replaceAll(" ", " L")} L${x(done.length - 1)},${base} Z` : "";
  const proj = todayIdx >= 0 && todayIdx < rows.length - 1;
  // keep the two end labels apart
  let yPlan = y(plan), yProj = y(projected);
  if (proj && Math.abs(yPlan - yProj) < 11) {
    const mid = (yPlan + yProj) / 2, up = yPlan <= yProj ? -1 : 1;
    yPlan = mid + up * 5.5; yProj = mid - up * 5.5;
  }
  const move = (e) => {
    const r = t.box.current.querySelector("svg").getBoundingClientRect();
    const p = e.touches?.[0] ?? e;
    const i = Math.max(0, Math.min(rows.length - 1, Math.round((((p.clientX - r.left) * W) / r.width - PL) / ((W - PL - PR) / n))));
    setHover(i);
    const row = rows[i];
    const lines = [`${shortDay(row.date)}${i === todayIdx ? " (today)" : ""}`, `Plan by then: ${hrs(row.plan)}`];
    if (row.studied != null) lines.push(`Studied by then: ${hrs(row.studied)} (${row.studied >= row.plan ? "+" : "−"}${hrs(Math.abs(row.studied - row.plan))})`);
    else if (proj) lines.push(`At your pace: ${hrs(studied + pace * (i - todayIdx))}`);
    t.show(e, lines);
  };
  const anchor = todayIdx / n > 0.85 ? "end" : todayIdx / n < 0.15 ? "start" : "middle";
  return html`<div class="viz-root" ref=${t.box} onPointerLeave=${() => { t.hide(); setHover(null); }}>
    <div class="legend small"><span><i class="line-key"></i>Studied</span><span><i class="line-key plan"></i>Plan</span>
      ${proj ? html`<span><i class="line-key proj"></i>At your recent pace</span>` : null}</div>
    <svg viewBox=${`0 0 ${W} ${PH}`} role="img" onPointerMove=${move} onClick=${move}
      aria-label=${`Cumulative study hours: ${hrs(studied)} studied, plan ${hrs(plan)} by the exam, about ${hrs(projected)} at your recent pace`}>
      ${[0, top / 2, top].map((v) => html`<line class="grid" x1=${PL} x2=${W - PR} y1=${y(v)} y2=${y(v)} />
        <text class="axis" x=${PL - 4} y=${y(v) + 3} text-anchor="end">${v}</text>`)}
      ${area ? html`<path class="area" d=${area} />` : null}
      <polyline class="plan-line" points=${planPts} />
      ${proj ? html`<line class="proj" x1=${x(todayIdx)} y1=${y(studied)} x2=${x(rows.length - 1)} y2=${y(projected)} />` : null}
      ${done.length > 1 ? html`<polyline class="line" points=${studPts} />` : null}
      ${todayIdx >= 0 ? html`<line class="today-line" x1=${x(todayIdx)} x2=${x(todayIdx)} y1=${PT} y2=${base} />
        <circle class="dot" cx=${x(todayIdx)} cy=${y(studied)} r="4" />
        <text class="axis" x=${x(todayIdx)} y=${PH - 3} text-anchor=${anchor}>today</text>` : null}
      <text class="lbl" x=${W - PR + 4} y=${yPlan + 3}>Plan ${hrs(plan)}</text>
      ${proj ? html`<text class="lbl soft" x=${W - PR + 4} y=${yProj + 3}>Pace ${hrs(projected)}</text>` : null}
      ${todayIdx / n > 0.2 ? html`<text class="axis" x=${PL} y=${PH - 3}>${shortDay(rows[0]?.date)}</text>` : null}
      ${todayIdx / n < 0.85 ? html`<text class="axis" x=${W - PR} y=${PH - 3} text-anchor="end">exam</text>` : null}
      ${hover != null ? html`<line class="crosshair" x1=${x(hover)} x2=${x(hover)} y1=${PT} y2=${base} />` : null}
      <rect class="hit" x="0" y="0" width=${W} height=${PH} />
    </svg>
    ${t.view}
  </div>`;
}

const HEAT_LABEL = ["none", "under 1 h", "1–2 h", "2–3 h", "3 h or more"];

/**
 * One cell per day from the start date to the exam: columns are weeks (Mon–Sun top to bottom),
 * shade is hours studied (single-hue ordinal ramp), holidays hatched, future days outlined,
 * today ringed. Tap a cell for the day's numbers.
 */
export function DayHeatmap({ days, today, level }) {
  const t = useTooltip();
  if (!days.length) return null;
  const lead = (new Date(`${days[0].date}T12:00:00`).getDay() + 6) % 7; // Monday = 0
  const cols = Math.ceil((lead + days.length) / 7);
  const PL = 14, PT = 14;
  const step = Math.min(16, (W - PL - 2) / cols);
  const c = step - 2;
  const HH = PT + 7 * step + 2;
  let lastMonth = null;
  const months = [];
  for (let k = 0; k < cols; k++) {
    const d = days[Math.min(days.length - 1, Math.max(0, k * 7 - lead))];
    const m = d.date.slice(0, 7);
    if (m !== lastMonth) {
      if (!months.length || k - months.at(-1).k >= 3) months.push({ k, label: new Date(`${d.date}T12:00:00`).toLocaleDateString(undefined, { month: "short" }) });
      lastMonth = m;
    }
  }
  const fmt = (h) => (h ? `${Math.floor(h)} h ${String(Math.round((h % 1) * 60)).padStart(2, "0")}` : "0 h");
  return html`<div class="viz-root" ref=${t.box} onPointerLeave=${t.hide}>
    <div class="legend small heat-legend"><span>Less</span>${[0, 1, 2, 3, 4].map((l) => html`<i class=${`heat-key h${l}`} title=${HEAT_LABEL[l]}></i>`)}<span>More</span>
      <span><i class="heat-key hol"></i>Holiday</span><span><i class="heat-key ring"></i>Today</span></div>
    <svg viewBox=${`0 0 ${W} ${HH}`} role="img" aria-label="Hours studied each day from the start date to the exam">
      <defs><pattern id="heat-hatch" patternUnits="userSpaceOnUse" width="4" height="4" patternTransform="rotate(45)">
        <rect width="4" height="4" class="hatch-bg" /><line x1="0" y1="0" x2="0" y2="4" class="hatch-line" /></pattern></defs>
      ${["M", "W", "F"].map((l, i) => html`<text class="axis" x="0" y=${PT + i * 2 * step + c - 1}>${l}</text>`)}
      ${months.map((m) => html`<text class="axis" x=${PL + m.k * step} y="9">${m.label}</text>`)}
      ${days.map((d, i) => {
        const k = lead + i;
        const cx = PL + Math.floor(k / 7) * step, cy = PT + (k % 7) * step;
        const future = d.date > today;
        const cls = d.holiday ? "hol" : future ? "future" : `h${level(d.studied)}`;
        const lines = [`${d.weekday} ${shortDay(d.date)}${d.date === today ? " (today)" : ""}${d.holiday ? " · holiday" : ""}`,
          future ? `Planned ${fmt(d.planned)}` : `Studied ${fmt(d.studied)} of ${fmt(d.planned)} planned`,
          ...(!future && d.studied ? [`App ${fmt(d.app)} · logged ${fmt(d.manual)}`] : []), ...(d.note ? [d.note] : [])];
        return html`<rect class=${`heat ${cls}${d.date === today ? " today" : ""}`} x=${cx} y=${cy} width=${c} height=${c} rx="2"
          onPointerMove=${(e) => t.show(e, lines)} onClick=${(e) => t.show(e, lines)} />`;
      })}
    </svg>
    ${t.view}
  </div>`;
}

/**
 * Mock scores (dots) against the planner's benchmark curve for that point of the study period
 * (hairline), from the start date to the exam. Tooltip on each mock.
 */
export function MockChart({ mocks, start, span, curve, todayFrac }) {
  const t = useTooltip();
  const PH = 150, PL = 30, PR = 14, PT = 10, PB = 18;
  const lo = 0.3, hi = 0.9;
  const x = (f) => PL + (W - PL - PR) * Math.min(1, Math.max(0, f));
  const y = (v) => PT + (PH - PT - PB) * (1 - (Math.min(hi, Math.max(lo, v)) - lo) / (hi - lo));
  const frac = (date) => Math.round((new Date(`${date}T12:00:00`) - new Date(`${start}T12:00:00`)) / 86_400_000) / span;
  const bench = Array.from({ length: 41 }, (_, i) => `${x(i / 40)},${y(curve(i / 40))}`).join(" ");
  const sorted = [...mocks].sort((a, b) => a.date.localeCompare(b.date));
  const latest = sorted.at(-1);
  const lf = latest ? frac(latest.date) : 0;
  return html`<div class="viz-root" ref=${t.box} onPointerLeave=${t.hide}>
    <div class="legend small"><span><i class="dot-key"></i>Your mocks</span><span><i class="line-key bench"></i>Benchmark for that point</span></div>
    <svg viewBox=${`0 0 ${W} ${PH}`} role="img" aria-label=${`Mock scores against the benchmark: ${sorted.map((m) => `${shortDay(m.date)} ${pct(m.score)}`).join(", ") || "none yet"}`}>
      ${[0.3, 0.5, 0.7, 0.9].map((v) => html`<line class="grid" x1=${PL} x2=${W - PR} y1=${y(v)} y2=${y(v)} />
        <text class="axis" x=${PL - 4} y=${y(v) + 3} text-anchor="end">${Math.round(v * 100)}</text>`)}
      <polyline class="bench-line" points=${bench} />
      ${todayFrac >= 0 && todayFrac <= 1 ? html`<line class="today-line" x1=${x(todayFrac)} x2=${x(todayFrac)} y1=${PT} y2=${PH - PB} />
        <text class="axis" x=${x(todayFrac)} y=${PH - 3} text-anchor="middle">today</text>` : null}
      ${sorted.map((m) => {
        const lines = [`${m.provider ? `${m.provider} · ` : ""}${m.name || "Mock"}`, `${shortDay(m.date)}: ${pct(m.score)}`,
          `Benchmark then ${pct(m.target)} (${m.delta >= 0 ? "+" : "−"}${Math.abs(m.delta * 100).toFixed(1)} points)`];
        return html`<g onPointerMove=${(e) => t.show(e, lines)} onClick=${(e) => t.show(e, lines)}>
          <circle class="hit" cx=${x(frac(m.date))} cy=${y(m.score)} r="12" />
          <circle class="dot" cx=${x(frac(m.date))} cy=${y(m.score)} r="4.5" /></g>`;
      })}
      ${latest ? html`<text class="lbl" x=${x(lf) + (lf > 0.8 ? -8 : 8)} y=${y(latest.score) - 8} text-anchor=${lf > 0.8 ? "end" : "start"}>${pct(latest.score)}</text>` : null}
      ${todayFrac > 0.12 ? html`<text class="axis" x=${PL} y=${PH - 3}>start</text>` : null}
      ${todayFrac < 0.88 ? html`<text class="axis" x=${W - PR} y=${PH - 3} text-anchor="end">exam</text>` : null}
    </svg>
    ${t.view}
  </div>`;
}
