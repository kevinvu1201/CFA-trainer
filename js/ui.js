// Shared components.

import { figureNow, figureURL } from "./core/data.js";
import { inline, splitFigures } from "./core/md.js";
import { identity } from "./core/i18n.js";
import { html, useEffect, useRef, useState } from "./lib.js";

export function useAsync(fn, deps) {
  const [state, setState] = useState({ value: undefined, error: null, loading: true });
  useEffect(() => {
    let live = true;
    setState((s) => ({ ...s, loading: true, error: null }));
    Promise.resolve()
      .then(fn)
      .then((value) => live && setState({ value, error: null, loading: false }))
      .catch((error) => live && setState({ value: undefined, error, loading: false }));
    return () => { live = false; };
  }, deps);
  return state;
}

/** Inline markdown; figure tokens inside the text become figures. */
export function Md({ text, chunk, tag = "span" }) {
  const parts = splitFigures(text);
  if (parts.length === 1 && typeof parts[0] === "string") {
    return html`<${tag} dangerouslySetInnerHTML=${{ __html: inline(text) }} />`;
  }
  return html`<${tag}>${parts.map((p) =>
    typeof p === "string" ? html`<span dangerouslySetInnerHTML=${{ __html: inline(p) }} />` : html`<${Fig} id=${p.fig} chunk=${chunk} inText />`)}</${tag}>`;
}

const PT_TO_PX = 4 / 3;

const GLYPH_MAX_PT = 30; // a figure this short inside a sentence is a symbol (R̄²ₐ), drawn inline

export function Fig({ id, chunk, caption, inText = false }) {
  const fig = chunk?.figures?.[id];
  const repair = chunk?.repairs?.[id];
  // Derived from the figure on every render, so a reused component never shows a stale image.
  const src = fig?.src ? figureNow(fig.src) : null;
  const [, rerender] = useState(0);
  const [failedSrc, setFailedSrc] = useState(null);
  const failed = failedSrc === fig?.src;
  useEffect(() => {
    if (!fig?.src || src) return;
    let live = true;
    figureURL(fig.src).then(() => live && rerender((n) => n + 1)).catch(() => live && setFailedSrc(fig.src));
    return () => { live = false; };
  }, [fig?.src]);

  const cap = caption ? html`<figcaption><${Md} text=${caption} /></figcaption>` : null;
  if (fig?.src && inText && fig.h <= GLYPH_MAX_PT) {
    const h = Math.round(fig.h * PT_TO_PX);
    return src ? html`<img class="fig fig-inline" src=${src} style=${`height:${h}px`} alt="" />`
               : html`<span class="fig-inline" style=${`display:inline-block;height:${h}px;width:${Math.round(fig.w * PT_TO_PX)}px`}></span>`;
  }
  if (fig?.src) {
    const w = Math.round(fig.w * PT_TO_PX);
    const style = `width:${w}px;aspect-ratio:${fig.w}/${fig.h}`;
    const body = failed
      ? html`<span class="fig-missing">Figure not available offline yet</span>`
      : src ? html`<img class="fig" src=${src} style=${style} alt=${caption || "Figure"} loading="lazy" decoding="async" />`
            : html`<div class="fig-ph" style=${style}></div>`;
    return html`<figure>${cap}${body}</figure>`;
  }
  if (repair?.kind === "formula") return html`<figure>${cap}<span class="tex" data-display="1" data-tex=${repair.latex}></span></figure>`;
  if (repair?.kind === "table") return html`<figure>${cap}<${Table} rows=${repair.rows} /></figure>`;
  if (repair?.kind === "text") return html`<figure>${cap}<${Md} text=${repair.md} tag="p" /></figure>`;
  if (repair?.kind === "drop" || fig?.kind === "noise") return null;
  return html`<figure>${cap}<span class="fig-missing">Figure unavailable in this source</span></figure>`;
}

function Table({ rows }) {
  const [head, ...body] = rows;
  return html`<table><thead><tr>${head.map((c) => html`<th><${Md} text=${c} /></th>`)}</tr></thead>
    <tbody>${body.map((r) => html`<tr>${r.map((c) => html`<td><${Md} text=${c} /></td>`)}</tr>`)}</tbody></table>`;
}

function Block({ b, chunk, t }) {
  switch (b.t) {
    case "h": return html`<h3><${Md} text=${t(b.md)} /></h3>`;
    case "p": return html`<${Md} tag="p" text=${t(b.md)} chunk=${chunk} />`;
    case "ul": return html`<ul>${b.items.map((x) => html`<${Md} tag="li" text=${t(x)} chunk=${chunk} />`)}</ul>`;
    case "ol": return html`<ol>${b.items.map((x) => html`<${Md} tag="li" text=${t(x)} chunk=${chunk} />`)}</ol>`;
    case "note": return html`<aside class="note"><b>Professor's note</b><${Md} text=${t(b.md)} /></aside>`;
    case "cap": return html`<p class="small muted"><strong><${Md} text=${t(b.md)} /></strong></p>`;
    case "fig": return html`<${Fig} id=${b.id} chunk=${chunk} />`;
    case "table": return html`<${Table} rows=${b.rows.map((r) => r.map(t))} />`;
    case "ans": return html`<p class="ex-title">Answer</p>`;
    default: return null;
  }
}

/**
 * Renders a block list. A worked example runs from its title to the next heading or example.
 * `t` translates content strings (core/i18n.js); English by default.
 */
export function Blocks({ blocks, chunk, t = identity }) {
  const out = [];
  for (let i = 0; i < blocks.length; ) {
    const b = blocks[i];
    if (b.t === "ex") {
      let j = i + 1;
      while (j < blocks.length && blocks[j].t !== "ex" && blocks[j].t !== "h") j++;
      out.push(html`<div class="example">
        <p class="ex-title">Example<b><${Md} text=${t(b.md)} /></b></p>
        ${blocks.slice(i + 1, j).map((x) => html`<${Block} b=${x} chunk=${chunk} t=${t} />`)}
      </div>`);
      i = j;
    } else if (b.t === "cap" && blocks[i + 1]?.t === "fig") {
      out.push(html`<${Fig} id=${blocks[i + 1].id} chunk=${chunk} caption=${t(b.md)} />`);
      i += 2;
    } else {
      out.push(html`<${Block} b=${b} chunk=${chunk} t=${t} />`);
      i++;
    }
  }
  return out;
}

const STAGE = { assumption: "Assumptions", mechanism: "Mechanism", result: "Result", interpretation: "Interpretation" };
const EDGE = { requires: "Builds on", applies: "Applied in", contrasts_with: "Contrast with", extends: "Extends" };

/** The generated learning layer for a module (logic chain, why it matters, exam approach). */
export function LearningPanel({ learning, moduleTitle, t = identity }) {
  if (!learning) return null;
  const a = learning.exam_approach;
  return html`<section class="panel stack">
    <div class="card"><div class="small muted">Why it matters</div><${Md} tag="p" text=${t(learning.why_it_matters)} /></div>
    <details class="card" open>
      <summary>Logic chain</summary>
      <ol class="chain">${learning.logic_chain.map((s) => html`<li><div class="stage">${STAGE[s.stage]}</div><${Md} text=${t(s.md)} /></li>`)}</ol>
    </details>
    <details class="card">
      <summary>Exam approach</summary>
      <p class="small muted">Look at first</p><ul>${a.look_first.map((x) => html`<${Md} tag="li" text=${t(x)} />`)}</ul>
      <p class="small muted">Common traps</p><ul>${a.traps.map((x) => html`<${Md} tag="li" text=${t(x)} />`)}</ul>
      <p class="small muted">Typical distractors</p><ul>${a.distractors.map((x) => html`<${Md} tag="li" text=${t(x)} />`)}</ul>
    </details>
    ${learning.connections?.length ? html`<details class="card">
      <summary>Connections</summary>
      <ul>${learning.connections.map((c) => html`<li><span class="chip accent">${EDGE[c.type]}</span>${" "}
        <a href=${"#/m/" + c.to}>${c.to}</a> — <${Md} text=${t(c.note)} /></li>`)}</ul>
    </details>` : null}
  </section>`;
}

/** Formula cards for the LOS of a module (LaTeX rendered lazily by KaTeX). */
export function FormulaCards({ formulas, t = identity }) {
  if (!formulas.length) return null;
  return html`<details class="card panel">
    <summary>Formula cards (${formulas.length})</summary>
    ${formulas.map((f) => html`<div class="formula">
      <div class="small muted">${t(f.name)}</div>
      <div class="tex" data-display="1" data-tex=${f.latex}></div>
      <ul class="small">${f.variables.map((v) => html`<li><span class="tex" data-tex=${v.sym}></span>: <${Md} text=${t(v.def)} /></li>`)}</ul>
      <p class="small"><strong>Intuition.</strong> <${Md} text=${t(f.intuition)} /></p>
      <p class="small"><strong>When to use.</strong> <${Md} text=${t(f.when_to_use)} /></p>
      <p class="small"><strong>Common mistake.</strong> <${Md} text=${t(f.common_mistake)} /></p>
    </div>`)}
  </details>`;
}

/** Practice progress: green right, red wrong (latest answer), grey not tried yet. */
export function StackBar({ right, wrong, total }) {
  const w = (n) => `width:${total ? (100 * n) / total : 0}%`;
  return html`<div class="stackbar" role="img" aria-label=${`${right} right, ${wrong} wrong, ${total - right - wrong} not tried`}>
    <span class="r" style=${w(right)}></span><span class="w" style=${w(wrong)}></span></div>`;
}

/** Two labelled rows: modules read and questions practised. */
export function ProgressRows({ read, practice }) {
  return html`<div class="prog">
    ${read ? html`<span class="small muted">Read</span>
      <div class="progress"><span style=${`width:${read.total ? (100 * read.read) / read.total : 0}%`}></span></div>
      <span class="small muted n">${read.read}/${read.total}</span>` : null}
    <span class="small muted">Practised</span>
    <${StackBar} ...${practice} />
    <span class="small muted n">${practice.right + practice.wrong}/${practice.total}</span>
  </div>`;
}

export function Loading({ label = "Loading…" }) {
  // Fades in after a beat, so a quick load never flashes a placeholder
  return html`<div class="loading muted" role="status"><span class="spinner" aria-hidden="true"></span><span>${label}</span></div>`;
}

export function ErrorBox({ error, retry }) {
  const offline = !navigator.onLine;
  return html`<div class="card stack">
    <p><strong>${offline ? "You're offline and this isn't downloaded yet." : "Something went wrong loading this."}</strong></p>
    <p class="small muted">${String(error?.message ?? error)}</p>
    ${retry ? html`<button class="btn" onClick=${retry}>Try again</button>` : null}
  </div>`;
}

const ICONS = {
  home: "M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z",
  study: "M4 4.5A1.5 1.5 0 0 1 5.5 3H20v15H5.5A1.5 1.5 0 0 0 4 19.5zM4 19.5A1.5 1.5 0 0 0 5.5 21H20",
  practice: "M9 11l3 3 8-8M20 12v7a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h9",
  stats: "M4 20V11M10 20V5M16 20v-6M3 20h18",
  planner: "M4 7a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2zM4 10h16M8 3v4M16 3v4",
  history: "M3.5 12a8.5 8.5 0 1 0 2.5-6M3 3.5V8h4.5M12 7.5V12l3 2",
  list: "M10 6h10M10 12h10M10 18h10M4.5 4.5v3M4 13.5c0-1 2-1.5 2-.2 0 .9-2 1.6-2 2.7h2M4 18h2l-1 1.2c.8 0 1 .4 1 .9s-.5.9-1 .9H4",
  palm: "M12 21c0-4 .5-7 2-10M14 11c-1-3-4-4-7-3 2 0 4 1 5 3M14 11c1-3 4-4 7-2-2 0-4 .5-5 2.2M14 11c2-1 4.5 0 5.5 2.5M14 11c-2-.8-4.5.3-5 3M7 21h10",
  copy: "M9 9h10v11H9zM6 15H5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1h9a1 1 0 0 1 1 1v1",
  save: "M5 4h11l4 4v11a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1zM8 4v5h7M8 20v-6h8v6",
  download: "M12 4v11M7 10l5 5 5-5M4 20h16",
  upload: "M12 20V9M7 14l5-5 5 5M4 4h16",
  plus: "M12 5v14M5 12h14",
  close: "M6 6l12 12M18 6 6 18",
  chevDown: "M6 9l6 6 6-6",
  chevUp: "M6 15l6-6 6 6",
  up: "M12 19V5M6 11l6-6 6 6",
  down: "M12 5v14M6 13l6 6 6-6",
  edit: "M4 20h4L19 9l-4-4L4 16zM13.5 6.5l4 4",
  trash: "M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3",
  clipboard: "M9 3h6v4H9zM8 5H5v16h14V5h-3M9 12h6M9 16h4",
  check: "M5 12.5l4.5 4.5L19 7",
  settings: "M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zm7.4-3a7.4 7.4 0 0 0-.1-1.2l2-1.6-2-3.4-2.4 1a7.6 7.6 0 0 0-2-1.2L14.5 3h-5l-.4 2.6a7.6 7.6 0 0 0-2 1.2l-2.4-1-2 3.4 2 1.6a7.4 7.4 0 0 0 0 2.4l-2 1.6 2 3.4 2.4-1a7.6 7.6 0 0 0 2 1.2l.4 2.6h5l.4-2.6a7.6 7.6 0 0 0 2-1.2l2.4 1 2-3.4-2-1.6c.1-.4.1-.8.1-1.2z",
};

export function Icon({ name, className }) {
  return html`<svg class=${className} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d=${ICONS[name]} /></svg>`;
}

/**
 * A centred dialog over a dimmed, blurred page (native <dialog>: focus stays inside, Esc closes).
 * Closing by Esc, the ✕, or a click outside calls onClose; the parent removes it.
 */
export function Modal({ title, sub, icon, tone = "", onClose, footer, children, labelId = "modal-title" }) {
  const ref = useRef(null);
  useEffect(() => {
    const d = ref.current;
    if (d && !d.open) { try { d.showModal(); } catch { d.setAttribute("open", ""); } }
  }, []);
  return html`<dialog ref=${ref} class=${`modal ${tone}`} aria-labelledby=${labelId}
      onCancel=${(e) => { e.preventDefault(); onClose(); }} onClick=${(e) => e.target === ref.current && onClose()}>
    <div class="modal-box">
      <header class="modal-head">
        ${icon ? html`<span class="modal-icon"><${Icon} name=${icon} /></span>` : html`<span class="modal-dot"></span>`}
        <div class="grow"><h2 id=${labelId}>${title}</h2>${sub ? html`<div class="modal-sub">${sub}</div>` : null}</div>
        <button type="button" class="modal-x" aria-label="Close" onClick=${onClose}><${Icon} name="close" /></button>
      </header>
      <div class="modal-body">${children}</div>
      ${footer ? html`<footer class="modal-foot">${footer}</footer>` : null}
    </div>
  </dialog>`;
}

/** Text with an explanation that shows on hover, focus or tap (dotted underline). */
export function Tip({ text, children }) {
  return html`<span class="tip" tabindex="0">${children}<span class="tip-box" role="tooltip">${text}</span></span>`;
}
