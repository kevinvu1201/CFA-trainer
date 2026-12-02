import { formatDate, localDay } from "../core/analytics.js";
import { losWord, spaceKey } from "../core/space.js";
import { chunkNow, getChunk, moduleInfo, neighbours } from "../core/data.js";
import { getEvents, logEvent, useEvents } from "../core/events.js";
import { useTranslator } from "../core/i18n.js";
import { finishedModules, setFinished } from "../core/plan.js";
import { latestResults, moduleTally } from "../core/progress.js";
import { drillKey, modulePool } from "../core/select.js";
import { useStudyClock } from "../core/clock.js";
import { renderMath } from "../core/katex.js";
import { href } from "../core/router.js";
import { kvGet, kvSet } from "../core/store.js";
import { html, useEffect, useRef, useState } from "../lib.js";
import { Blocks, ErrorBox, FormulaCards, LearningPanel, Loading, Md, StackBar } from "../ui.js";

const losLabel = (id) => id.replace(/^los\.0?/, `${losWord()} `);

function useChunk(topicId) {
  const [state, setState] = useState(() => ({ chunk: chunkNow(topicId), error: null }));
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const now = chunkNow(topicId);
    if (now) return setState({ chunk: now, error: null });
    let live = true;
    setState({ chunk: null, error: null });
    getChunk(topicId).then((chunk) => live && setState({ chunk, error: null }))
      .catch((error) => live && setState({ chunk: null, error }));
    return () => { live = false; };
  }, [topicId, attempt]);
  return { ...state, retry: () => setAttempt((n) => n + 1) };
}

const AUTO_STUDY_MS = 60_000; // reading a module this long counts as studied for coverage (once per day), not finished

function ModuleActions({ id, topic, chunk }) {
  const events = useEvents();
  const finished = events && finishedModules(events).has(id)
    ? events.filter((e) => e.type === "study" && !e.payload.auto && e.payload.module === id).at(-1) : null;
  const pool = modulePool(chunk, id);
  useStudyClock(id, topic); // reading time for the study planner
  const practisable = pool.own.length + pool.related.length;
  const [paused, setPaused] = useState(null); // a drill of this module left part-way
  useEffect(() => { kvGet(drillKey(topic, id)).then((d) => setPaused(d ?? null)); }, [id]);
  const countLabel = pool.related.length ? (pool.own.length ? `${pool.own.length} + ${pool.related.length} related` : `${pool.related.length} related`) : String(pool.own.length);
  useEffect(() => {
    const timer = setTimeout(async () => {
      const today = localDay(Date.now());
      const list = await getEvents();
      if (!list.some((e) => e.type === "study" && e.payload.module === id && localDay(e.ts) === today)) {
        logEvent("study", { module: id, topic, auto: true });
      }
    }, AUTO_STUDY_MS);
    return () => clearTimeout(timer);
  }, [id]);
  const mt = events ? moduleTally(chunk, id, latestResults(events)) : null;
  return html`<section class="card stack module-actions">
    ${mt && mt.total ? html`<div><div class="spread small"><span>Your practice on this module</span>
      <span class="muted">${mt.right} right · ${mt.wrong} wrong · ${mt.total - mt.right - mt.wrong} not tried</span></div>
      <${StackBar} ...${mt} /></div>` : null}
    <div class="row">
    ${practisable ? html`<a class="btn primary" href=${href("practice", "drill", topic, id)}>${paused
      ? `Resume practice (${paused.results.length}/${paused.ids.length} done)` : `Practise this module (${countLabel})`}</a>` : null}
    ${finished ? html`<span class="small muted">✓ Finished ${formatDate(finished.ts)}</span>
        <button class="btn" onClick=${() => setFinished(id, topic, false)}>Undo</button>`
      : html`<button class="btn" onClick=${() => setFinished(id, topic, true)}>Mark as finished</button>`}
    </div>
  </section>`;
}

const FIRST_PAINT_BLOCKS = 12; // the rest render right after the first paint so long modules open fast

function firstPaint(sections) {
  const out = [];
  let used = 0;
  for (const s of sections) {
    if (used >= FIRST_PAINT_BLOCKS) break;
    const room = FIRST_PAINT_BLOCKS - used;
    out.push(s.blocks.length > room ? { ...s, blocks: s.blocks.slice(0, room), partial: true } : s);
    used += s.blocks.length;
  }
  return out;
}

export function ModuleView({ id, los }) {
  const info = moduleInfo(id);
  const { chunk, error, retry } = useChunk(info?.topic.id);
  const root = useRef(null);
  const [complete, setComplete] = useState(null); // id of the module whose sections are all rendered
  const t = useTranslator(info?.topic.id);

  useEffect(() => { if (info) kvSet(spaceKey("lastModule"), id); }, [id]);
  useEffect(() => {
    if (!chunk) return;
    // After the first paint (rAF runs before it, the timeout after it), render the rest.
    let timer;
    const frame = requestAnimationFrame(() => { timer = setTimeout(() => setComplete(id), 0); });
    return () => { cancelAnimationFrame(frame); clearTimeout(timer); };
  }, [id, chunk]);
  const allRendered = complete === id;
  useEffect(() => {
    if (!chunk) return;
    const target = los && document.getElementById(los);
    if (target) target.scrollIntoView();
    else if (!los || allRendered) window.scrollTo(0, 0);
    if (allRendered) renderMath(root.current);
  }, [id, los, chunk, allRendered]);

  if (!info) return html`<p>Unknown module.</p>`;
  const { topic, reading, module } = info;
  const head = html`<div class="crumbs"><a href=${href("study", topic.id)}>${topic.name}</a> › Reading ${reading.n}: ${t(reading.title)}</div>
    <h1>${t(module.title)}</h1>`;
  if (error) return html`<div class="reader">${head}<${ErrorBox} error=${error} retry=${retry} /></div>`;
  if (!chunk) return html`<div class="reader">${head}<${Loading} /></div>`;

  const mod = chunk.modules.find((m) => m.id === id);
  const losById = new Map(chunk.los.filter((l) => l.modules.includes(id)).map((l) => [l.id, l]));
  const quizCount = chunk.questions.filter((q) => q.module === id && q.source === "schweser").length;
  const { prev, next } = neighbours(id);

  return html`<article class="reader" ref=${root}>
    ${head}
    <div class="row" style="margin:6px 0 14px">
      <span class="chip">Module ${id.slice(1).replace(/^0/, "")}</span>
      <span class="chip">${losById.size} ${losWord()}</span>
      ${quizCount ? html`<span class="chip">Module quiz · ${quizCount} questions</span>` : null}
      ${mod.stale_generated ? html`<span class="chip warn">Study notes predate a source change</span>` : null}
    </div>

    <nav class="card" aria-label="Learning outcomes">
      <div class="small muted" style="margin-bottom:4px">In this module</div>
      <ul class="los-index">${[...losById.values()].map((l) => html`<li>
        <a href=${href("m", id, l.id)}><span class="id">${l.letter}.</span><span>${t(l.text)}</span></a></li>`)}</ul>
    </nav>

    <${LearningPanel} learning=${chunk.learning[id]} t=${t} />
    <${FormulaCards} formulas=${chunk.formulas.filter((f) => f.los.some((l) => losById.has(l)))} t=${t} />

    ${(allRendered ? mod.sections : firstPaint(mod.sections)).map((s) => html`<section>
      ${s.los.map((l) => html`<div class="los-card" id=${l}>
        <div class="id">${losLabel(l)}${s.cont ? " · continued" : ""}</div><div class="text">${t(losById.get(l)?.text ?? "")}</div>
      </div>`)}
      <${Blocks} blocks=${s.blocks} chunk=${chunk} t=${t} />
      ${s.partial || s.cont ? null : s.los.filter((l) => losById.get(l)?.key_concepts.length).map((l) => html`<details class="key-concepts">
        <summary>Key concepts · ${losLabel(l)}</summary>
        <${Blocks} blocks=${losById.get(l).key_concepts} chunk=${chunk} t=${t} />
      </details>`)}
    </section>`)}

    <${ModuleActions} id=${id} topic=${topic.id} chunk=${chunk} />

    <nav class="pager" aria-label="Modules">
      ${prev ? html`<a href=${href("m", prev.module.id)}><div class="dir">‹ Previous</div><${Md} text=${t(prev.module.title)} /></a>` : html`<span></span>`}
      ${next ? html`<a class="next" href=${href("m", next.module.id)}><div class="dir">Next ›</div><${Md} text=${t(next.module.title)} /></a>` : null}
    </nav>
  </article>`;
}
