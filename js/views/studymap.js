// The CFI study map page (CFA Level II): your CFI courses mapped onto the Level II modules, in a
// phased study path, with progress you record here (status, chapters, gaps, time, scores).
// Everything is "cfi" events (and planner hours for time): it never changes app progress.

import { formatDate, localDay, pct } from "../core/analytics.js";
import { getStudyMap } from "../core/data.js";
import { useEvents } from "../core/events.js";
import { deleteHours, formatHours } from "../core/planner.js";
import { href } from "../core/router.js";
import { CFA, currentSpace } from "../core/space.js";
import { STATUS, SUPPORT, allGaps, logSession, mapProgress, mapSummary, setItem, setScore, setStatus } from "../core/studymap.js";
import { html, useMemo, useState } from "../lib.js";
import { ErrorBox, Loading, Md, useAsync } from "../ui.js";

const TABS = [["overview", "Overview"], ["courses", "Courses"], ["gaps", "Gaps"], ["modules", "Modules"]];
const PRIORITY = { core: "core", optional: "optional", targeted: "targeted" };
const hrs = (h) => (h == null ? "—" : `${Number.isInteger(h) ? h : h.toFixed(1)} h`);

export function StudyMap({ tab = "overview", arg }) {
  const { value: map, error } = useAsync(() => getStudyMap(), []);
  const events = useEvents();
  const count = events?.length ?? -1;
  const view = useMemo(() => {
    if (!map || !events) return null;
    const prog = mapProgress(events);
    return { map, prog, s: mapSummary(map, prog) };
  }, [map, count]);
  if (currentSpace() !== CFA) return html`<p class="muted">The CFI study map is for CFA Level II.</p>`;
  if (error) return html`<${ErrorBox} error=${error} />`;
  if (!view) return html`<${Loading} />`;
  const body = { overview: Overview, courses: Courses, gaps: Gaps, modules: Modules }[tab] ?? Overview;
  return html`<div class="stack planner studymap viz-root">
    <nav class="seg planner-tabs" aria-label="Study map sections">${TABS.map(([id, label]) => html`<a href=${href("cfi", id)}
      aria-current=${id === tab ? "page" : undefined}>${label}</a>`)}</nav>
    <${body} v=${view} arg=${arg} />
  </div>`;
}

// ---------------------------------------------------------------- overview

function Overview({ v }) {
  const { map, s } = v;
  return html`
    <div class="tiles">
      <div class="tile"><div class="k">Core courses</div><div class="v">${s.coreDone}/${s.core}</div>
        <div class="sub">done · ${map.courses.length - s.core} optional besides</div></div>
      <div class="tile"><div class="k">Core hours</div><div class="v">${Math.round(s.coreHoursDone)} h</div>
        <div class="sub">of about ${Math.round(s.coreHours)} h · ${hrs(Math.round(s.spent * 10) / 10)} logged</div></div>
      <div class="tile"><div class="k">Gaps reviewed</div><div class="v">${s.gapsDone}/${s.gaps}</div>
        <div class="sub">curriculum items CFI doesn't cover</div></div>
      <div class="tile"><div class="k">Now</div><div class="v">${s.current ? `Phase ${s.current.n}` : "All done"}</div>
        <div class="sub">${s.current?.title ?? "every core course finished"}</div></div>
    </div>

    ${s.next ? html`<section class="card stack next-course">
      <div class="spread"><strong>Next up</strong><span class=${`chip status-${s.states.get(s.next.id).status}`}>${STATUS[s.states.get(s.next.id).status]}</span></div>
      <a class="inline" href=${href("cfi", "courses", s.next.id)}>${s.next.title} ›</a>
      <div class="small muted">Phase ${s.next.phases.join(" & ")} · ${hrs(s.next.hours)} · ${s.next.topic} · ${s.next.modules.join(", ")}</div>
    </section>` : null}

    <h2 class="section-title">Phases</h2>
    <div class="viz-root bars">
      <div class="legend small"><span><i class="legend-key a"></i>Courses done</span><span><i class="legend-key b"></i>Partly done</span>
        <span class="muted">share of core-course hours</span></div>
      ${s.phases.map((p) => html`<a class="bar-row phase-row" href=${href("cfi", "courses", `phase-${p.n}`)}>
        <div class="bar-label"><span><span class="muted small">${p.n}</span> ${p.title}${p.weight ? html` <span class="small muted">${p.weight}</span>` : null}</span>
          <span class="small muted">${p.core ? `${p.done}/${p.core} · ${Math.round(p.hoursDone)}/${Math.round(p.hours)} h` : "curriculum only"}</span></div>
        ${p.core ? html`<div class="seg-track" role="img" aria-label=${`Phase ${p.n}: ${p.done} of ${p.core} core courses done, ${p.inProgress} in progress`}>
          ${p.hoursFinished ? html`<span class="seg-a" style=${`width:${(p.hoursFinished / (p.hours || 1)) * 100}%`}></span>` : null}
          ${p.hoursDone - p.hoursFinished > 0.01 ? html`<span class="seg-b" style=${`width:${((p.hoursDone - p.hoursFinished) / (p.hours || 1)) * 100}%`}></span>` : null}</div>`
          : html`<div class="small muted bar-n"><${Md} text=${p.purpose} /></div>`}
      </a>`)}
    </div>
    <p class="small muted">Suggested order: ${map.order}. CFI is reinforcement; the CFA curriculum is the primary source.
      Map version ${map.version}${map.generated ? ` (${map.generated})` : ""} · ${map.basis}</p>`;
}

// ---------------------------------------------------------------- courses

function Courses({ v, arg }) {
  const { map, s } = v;
  const phase = arg?.startsWith("phase-") ? Number(arg.slice(6)) : null;
  const open = arg && !phase ? arg : null;
  const [coreOnly, setCoreOnly] = useState(false);
  const shown = s.phases.filter((p) => phase == null || p.n === phase);
  return html`
    <div class="row filter-row">
      <a class=${`chip ${phase == null ? "accent" : ""}`} href=${href("cfi", "courses")}>All phases</a>
      ${map.phases.map((p) => html`<a class=${`chip ${phase === p.n ? "accent" : ""}`} href=${href("cfi", "courses", `phase-${p.n}`)}>${p.n}</a>`)}
      <label class="check small"><input type="checkbox" checked=${coreOnly} onChange=${(e) => setCoreOnly(e.target.checked)} /> Core only</label>
    </div>
    ${shown.map((p) => {
      const courses = p.courses.filter((c) => (!coreOnly || c.priority === "core") && (phase != null || c.phases[0] === p.n));
      return html`<section class="stack">
        <h2 class="section-title">Phase ${p.n} · ${p.title}${p.weight ? ` · CFA ${p.weight}` : ""}</h2>
        <p class="small muted"><${Md} text=${p.purpose} />${p.core ? ` · ${hrs(Math.round(p.hours * 10) / 10)} of core courses` : ""}</p>
        ${p.notes ? html`<details class="small"><summary>Curriculum to study first</summary><div class="stack">${p.notes.split("\n").filter(Boolean)
          .map((l) => html`<${Md} tag="p" text=${l.replace(/^\d+\.\s*/, "")} />`)}</div></details>` : null}
        ${courses.map((c) => html`<${CourseCard} key=${c.id} c=${c} st=${s.states.get(c.id)} prog=${v.prog} open=${open === c.id}
          also=${c.phases[0] !== p.n ? c.phases[0] : null} />`)}
        ${!courses.length ? html`<p class="small muted">${p.n === 11 ? "Curriculum only: the Standards of Practice Handbook." : "No core courses here."}</p>` : null}
        ${p.curriculum.map((b) => html`<${GapBlock} block=${b} prog=${v.prog} />`)}
      </section>`;
    })}`;
}

function CourseCard({ c, st, prog, open, also }) {
  const total = c.chapters.length;
  const sessions = prog.sessions.filter((h) => h.course === c.id);
  return html`<details class="card course" open=${open}>
    <summary>
      <div class="spread"><strong>${c.title}</strong><span class=${`chip status-${st.status}`}>${STATUS[st.status]}</span></div>
      <div class="small muted">${PRIORITY[c.priority]} · ${hrs(c.hours)} · ${c.coverage} coverage${also != null ? ` · first in phase ${also}` : ""}
        ${st.minutes ? ` · ${formatHours(st.minutes / 60)} logged` : ""}${st.score != null ? ` · Q-bank ${pct(st.score)}` : ""}</div>
      <div class="seg-track" role="img" aria-label=${`${c.title}: ${pct(st.fraction)} done${total ? `, ${st.chaptersDone} of ${total} chapters` : ""}`}>
        ${st.fraction ? html`<span class=${st.status === "done" ? "seg-a" : "seg-b"} style=${`width:${st.fraction * 100}%`}></span>` : null}</div>
    </summary>
    <div class="stack course-body">
      <div class="small muted">${c.topic} · ${c.modules.join(" · ")}</div>
      <div class="small"><strong>Status</strong>${st.explicit == null ? html` <span class="muted">· automatic: ${STATUS[st.derived].toLowerCase()}</span>` : null}</div>
      <div class="seg status-seg" role="group" aria-label="Status">
        ${[[null, "Auto"], ...Object.entries(STATUS)].map(([k, label]) => html`<button type="button" aria-pressed=${st.explicit === k}
          title=${k == null ? `Automatic: ${STATUS[st.derived].toLowerCase()} (from chapters ticked and time logged)` : undefined}
          onClick=${() => setStatus(c.id, k)}>${label}</button>`)}
      </div>

      ${total ? html`<div class="stack"><strong class="small">Chapters to do · ${st.chaptersDone}/${total}</strong>
        ${c.chapters.map((ch) => html`<${Check} item=${ch} prog=${prog} label=${ch.phase ? `${ch.phase} · ${ch.text}` : ch.text} />`)}</div>` : null}
      ${c.skip && c.skip.toLowerCase() !== "none" ? html`<p class="small"><span class="muted">Skip:</span> <${Md} text=${c.skip} /></p>` : null}

      ${c.links.length ? html`<details class="small"><summary>How it maps to the CFA (${c.links.length})</summary>
        <ul class="plain-list">${c.links.map((l) => html`<li><${Md} text=${l} /></li>`)}</ul></details>` : null}

      ${c.gaps.length ? html`<div class="stack"><strong class="small">Gaps: study from the curriculum · ${st.gapsDone}/${c.gaps.length} reviewed</strong>
        ${c.gaps.map((g) => html`<${Check} item=${g} prog=${prog} label=${g.text} />`)}
        ${c.gap_note ? html`<p class="small muted">${c.gap_note}</p>` : null}</div>` : null}
      ${c.note ? html`<p class="small"><span class="chip">note</span> <${Md} text=${c.note} /></p>` : null}

      <${SessionForm} c=${c} />
      ${sessions.length ? html`<ul class="plain-list small">${sessions.map((h) => html`<li class="spread">
        <span>${formatDate(`${h.date}T12:00`)} · ${formatHours(h.minutes / 60)}</span>
        <button class="btn" aria-label="Delete session" onClick=${() => confirm("Delete this session?") && deleteHours(h)}>✕</button></li>`)}</ul>` : null}
      <${ScoreField} c=${c} score=${st.score} />
      <a class="btn" href=${c.url} target="_blank" rel="noopener">Open on CFI ↗</a>
    </div>
  </details>`;
}

function Check({ item, prog, label }) {
  const done = Boolean(prog.items.get(item.key));
  return html`<label class="check small"><input type="checkbox" checked=${done} onChange=${(e) => setItem(item.key, e.target.checked)} />
    <${Md} text=${label} /></label>`;
}

function SessionForm({ c }) {
  const [date, setDate] = useState(localDay(Date.now()));
  const [min, setMin] = useState("");
  const minutes = Math.round((Number(min) || 0));
  const save = async (e) => {
    e.preventDefault();
    if (!(minutes > 0)) return;
    await logSession(c, date, minutes);
    setMin("");
  };
  return html`<form class="row session-form" onSubmit=${save}>
    <label class="small stack">Date<input type="date" value=${date} onInput=${(e) => setDate(e.target.value)} /></label>
    <label class="small stack">Minutes<input type="number" inputmode="numeric" min="0" step="5" value=${min} onInput=${(e) => setMin(e.target.value)} /></label>
    <button class="btn primary" disabled=${!(minutes > 0)}>Log session</button>
    <span class="small muted grow">Also counts in the study planner</span>
  </form>`;
}

function ScoreField({ c, score }) {
  const save = (e) => {
    const raw = e.target.value.trim();
    const v = raw === "" ? null : Math.min(100, Math.max(0, Number(raw))) / 100;
    if (raw !== "" && Number.isNaN(v)) return;
    if (v !== score) setScore(c.id, v);
  };
  return html`<label class="small stack">Question-bank score on the linked modules afterwards (%)
    <input type="number" min="0" max="100" step="1" placeholder="e.g. 72" value=${score == null ? "" : Math.round(score * 100)} onChange=${save} /></label>`;
}

// ---------------------------------------------------------------- gaps

function GapBlock({ block, prog }) {
  const done = block.items.filter((g) => prog.items.get(g.key)).length;
  return html`<div class="card stack gap-block"><strong class="small">${block.title} · curriculum only · ${done}/${block.items.length}</strong>
    ${block.items.map((g) => html`<${Check} item=${g} prog=${prog} label=${g.text} />`)}
    ${block.note ? html`<p class="small muted">${block.note}</p>` : null}</div>`;
}

function Gaps({ v }) {
  const { map, prog, s } = v;
  const [todo, setTodo] = useState(true);
  const gaps = allGaps(map);
  const groups = [];
  for (const g of gaps) {
    if (todo && prog.items.get(g.key)) continue;
    let grp = groups.find((x) => x.phase === g.phase);
    if (!grp) groups.push(grp = { phase: g.phase, title: map.phases.find((p) => p.n === g.phase)?.title, items: [] });
    grp.items.push(g);
  }
  groups.sort((a, b) => a.phase - b.phase);
  return html`
    <div class="viz-root bullet">
      <div class="bar-row"><div class="bar-label"><span>Gap items reviewed in the curriculum</span><span class="small">${s.gapsDone} of ${s.gaps}</span></div>
        <div class="bar-track"><span class="bar-fill" style=${`width:${(s.gapsDone / (s.gaps || 1)) * 100}%`}></span></div></div>
    </div>
    <p class="small muted">What the CFA tests that the CFI courses don't. Tick each item once you've studied it from the curriculum.
      They also make good prompts for practice questions.</p>
    <label class="check small"><input type="checkbox" checked=${todo} onChange=${(e) => setTodo(e.target.checked)} /> Only items still to review</label>
    ${groups.map((grp) => html`<section class="stack">
      <h2 class="section-title">Phase ${grp.phase} · ${grp.title}</h2>
      ${grp.items.map((g) => html`<div><${Check} item=${g} prog=${prog} label=${g.text} />
        <div class="small muted gap-src">${g.course ? html`<a class="inline" href=${href("cfi", "courses", g.course)}>${g.source}</a>` : g.source}</div></div>`)}
    </section>`)}
    ${!groups.length ? html`<p class="muted">Nothing left to review. 🎉</p>` : null}`;
}

// ---------------------------------------------------------------- modules

function Modules({ v }) {
  const { map, s } = v;
  const topics = [];
  for (const m of map.modules) {
    let t = topics.find((x) => x.topic === m.topic);
    if (!t) topics.push(t = { topic: m.topic, rows: [] });
    t.rows.push(m);
  }
  const byId = new Map(map.courses.map((c) => [c.id, c]));
  return html`
    <div class="legend small support-legend">${Object.entries(SUPPORT).map(([k, [g, label]]) => html`<span><b class=${`support ${k}`}>${g}</b> ${label}</span>`)}</div>
    <p class="small muted">The 45 Level II learning modules, how well CFI supports each one, and how far you are with those courses
      (✓ done, ◔ in progress).</p>
    ${topics.map((t) => html`<section class="stack">
      <h2 class="section-title">${t.topic}</h2>
      <ul class="list module-list">${t.rows.map((m) => html`<li><div class="item">
        <b class=${`support ${m.support}`} title=${SUPPORT[m.support][1]}>${SUPPORT[m.support][0]}</b>
        <div class="grow"><div>${m.module}</div>
          <div class="small muted">${m.courses.length && !m.note ? m.courses.map((id, i) => {
            const c = byId.get(id), st = s.states.get(id)?.status;
            const mark = st === "done" ? "✓ " : st === "in_progress" ? "◔ " : "";
            return html`${i ? " · " : ""}${c ? html`<a class="inline" href=${href("cfi", "courses", id)}>${mark}${c.title}</a>` : id}`;
          }) : m.note || "Curriculum only"}</div></div>
      </div></li>`)}</ul>
    </section>`)}`;
}
