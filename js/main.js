import { fetchMeta, loadManifest, manifest, moduleInfo, protectStorage, pruneDataCache, restoreKey, topicInfo } from "./core/data.js";
import { getAllEvents } from "./core/events.js";
import { useLevel } from "./core/level.js";
import { CFA, currentSpace, exam, setExam, setSpace, storedSpace } from "./core/space.js";
import { useRoute } from "./core/router.js";
import { startAutoSync } from "./core/sync.js";
import { html, render, useEffect, useLayoutEffect, useRef, useState } from "./lib.js";
import { ErrorBox, Icon, Loading } from "./ui.js";
import { Home } from "./views/home.js";
import { ModuleView } from "./views/module.js";
import { Topic, Topics } from "./views/study.js";
import { Unlock } from "./views/unlock.js";

/**
 * A view loaded on first use, so startup only fetches and parses what the first screen needs.
 * (The service worker still caches every module after load, so this costs nothing offline.)
 */
const LAZY = [];
function lazy(load, name) {
  let Component = null;
  let pending = null;
  const fetchView = () => (pending ??= load().then((m) => { Component = m[name]; }));
  function LazyView(props) {
    const [, ready] = useState(0);
    const [error, setError] = useState(null);
    if (Component) return html`<${Component} ...${props} />`;
    fetchView().then(() => ready(1), (e) => { pending = null; setError(e); });
    return error ? html`<${ErrorBox} error=${error} retry=${() => location.reload()} />` : html`<${Loading} />`;
  }
  // Warmed in the background after startup, so opening a screen later doesn't wait on the network
  LazyView.preload = () => fetchView().catch(() => { pending = null; });
  LAZY.push(LazyView);
  return LazyView;
}

/** Load every lazy view once the first screen is up and the browser is idle. */
function warmViews() {
  const idle = window.requestIdleCallback ?? ((f) => setTimeout(f, 300));
  setTimeout(() => idle(() => { for (const v of LAZY) v.preload(); }, { timeout: 4000 }), 1500);
}

/** A short fade-and-rise when the page changes (not for in-page moves, e.g. jumping to an LOS). */
const reduceMotion = () => window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
function usePageTransition(page) {
  const ref = useRef(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el?.animate || reduceMotion()) return;
    el.animate([{ opacity: 0, transform: "translateY(8px)" }, { opacity: 1, transform: "none" }],
      { duration: 220, easing: "cubic-bezier(.2, .8, .2, 1)" });
  }, [page]);
  return ref;
}

const practice = () => import("./views/practice.js");
const PracticeHome = lazy(practice, "PracticeHome");
const Drill = lazy(practice, "Drill");
const ItemSet = lazy(practice, "ItemSet");
const Cards = lazy(practice, "Cards");
const SmartSession = lazy(practice, "SmartSession");
const Mock = lazy(() => import("./views/mock.js"), "Mock");
const ConceptMap = lazy(() => import("./views/map.js"), "ConceptMap");
const Stats = lazy(() => import("./views/stats.js"), "Stats");
const Settings = lazy(() => import("./views/settings.js"), "Settings");
const Planner = lazy(() => import("./views/planner.js"), "Planner");
const StudyMap = lazy(() => import("./views/studymap.js"), "StudyMap");
const level1 = () => import("./views/level1.js");
const L1Home = lazy(level1, "L1Home");
const L1Session = lazy(level1, "L1Session");
const L1Review = lazy(level1, "L1Review");
const L1Practice = lazy(level1, "L1Practice");
const L1List = lazy(level1, "L1List");

const TABS = [
  { route: "home", hash: "#/", label: "Home", icon: "home" },
  { route: "study", hash: "#/study", label: "Study", icon: "study" },
  { route: "practice", hash: "#/practice", label: "Practice", icon: "practice" },
  { route: "planner", hash: "#/planner", label: "Planner", icon: "planner", cfa: true },
  { route: "stats", hash: "#/stats", label: "Analytics", icon: "stats" },
  { route: "settings", hash: "#/settings", label: "Settings", icon: "settings" },
];

const L1_TABS = [
  { route: "home", hash: "#/", label: "Level I", icon: "home" },
  { route: "settings", hash: "#/settings", label: "Settings", icon: "settings" },
];

/** Level I has only its mock exams: home, a running session, a review, and Settings. */
function viewL1(route) {
  const [mock, n, part] = route.args;
  if (route.name === "l1" && mock === "practice") {
    const mode = ["wrong", "flagged"].includes(n) ? n : "pool";
    return { title: "Practice", back: "#/", tab: "home", body: html`<${L1Practice} key=${mode} mode=${mode} />` };
  }
  if (route.name === "l1" && mock === "list") {
    return { title: n === "flagged" ? "Flagged" : "Wrong answers", back: "#/", tab: "home", body: html`<${L1List} key=${n} kind=${n === "flagged" ? "flagged" : "wrong"} />` };
  }
  if (route.name === "l1" && mock && n) {
    return part === "review"
      ? { title: "Mock review", back: "#/", tab: "home", body: html`<${L1Review} key=${mock + n} mockId=${mock} n=${n} />` }
      : { title: "Mock exam", tab: "home", body: html`<${L1Session} key=${mock + n} mockId=${mock} n=${n} />` };
  }
  if (route.name === "settings") return { title: "Settings", body: html`<${Settings} />` };
  return { title: "CFA Trainer · Level I", tab: "home", body: html`<${L1Home} />` };
}

function view(route) {
  const [a, b] = route.args;
  switch (route.name) {
    case "study": return a ? { title: topicInfo(a)?.name ?? "Study", back: "#/study", body: html`<${Topic} id=${a} />` }
                           : { title: "Study", body: html`<${Topics} />` };
    case "m": {
      const info = moduleInfo(a);
      return { title: info?.topic.name ?? "Module", back: info ? `#/study/${info.topic.id}` : "#/study", tab: "study",
               body: html`<${ModuleView} id=${a} los=${b} />` };
    }
    case "practice": {
      const [mode, topic, module] = route.args;
      const back = { back: "#/practice", tab: "practice" };
      if (mode === "mock") return { title: "Mock exam", ...back, body: html`<${Mock} />` };
      if (mode === "smart") return { title: "Smart Session", ...back, body: html`<${SmartSession} minutes=${topic ?? "30"} />` };
      if (mode === "drill" && topic) return { title: "Drill", ...back, body: html`<${Drill} topic=${topic} module=${module} />` };
      if (mode === "set" && topic) return { title: "Item set", ...back, body: html`<${ItemSet} topic=${topic} />` };
      if (mode === "cards" && topic) return { title: "Formula cards", ...back, body: html`<${Cards} topic=${topic} />` };
      return { title: "Practice", body: html`<${PracticeHome} />` };
    }
    case "stats": return { title: "Analytics", body: html`<${Stats} />` };
    case "planner": return { title: "Study planner", body: html`<${Planner} tab=${a ?? "dashboard"} />` };
    case "cfi": return { title: "CFI study map", back: "#/", tab: "home", body: html`<${StudyMap} key=${a ?? "overview"} tab=${a ?? "overview"} arg=${b} />` };
    case "map": return { title: "Concept map", back: "#/study", tab: "study", body: html`<${ConceptMap} key=${a ?? "all"} focus=${a} />` };
    case "settings": return { title: "Settings", body: html`<${Settings} />` };
    default: return { title: `CFA Trainer · ${exam().name}`, tab: "home", body: html`<${Home} />` };
  }
}

function Tabs({ active, className, tabs = TABS }) {
  return html`<nav class=${className} aria-label="Main">
    ${tabs.map((t) => html`<a class="tab" href=${t.hash} aria-current=${active === t.route ? "page" : undefined}>
      <${Icon} name=${t.icon} /><span>${t.label}</span></a>`)}
  </nav>`;
}

function UpdateToast() {
  const [waiting, setWaiting] = useState(null);
  useEffect(() => {
    const onUpdate = (e) => setWaiting(e.detail);
    addEventListener("sw-update", onUpdate);
    return () => removeEventListener("sw-update", onUpdate);
  }, []);
  if (!waiting) return null;
  const apply = () => {
    updateRequested = true;
    waiting.postMessage("SKIP_WAITING");
  };
  return html`<div class="toast" role="status">New version ready
    <button class="btn primary" onClick=${apply}>Reload</button></div>`;
}

function App() {
  const route = useRoute();
  const level = useLevel();
  const v = level === 1 ? viewL1(route) : view(route);
  // The study planner is CFA Level II's: other spaces (FRM, CFI) don't get its tab
  const tabs = level === 1 ? L1_TABS : TABS.filter((t) => !t.cfa || currentSpace() === CFA);
  const active = v.tab ?? route.name;
  // In a module, the second part only picks an LOS to scroll to: same page, no transition
  const page = `${level}:${route.name === "m" ? `m/${route.args[0]}` : [route.name, ...route.args].join("/")}`;
  const viewRef = usePageTransition(page);
  useEffect(() => { document.title = v.title.startsWith("CFA Trainer") ? v.title : `${v.title} · CFA Trainer`; }, [v.title]);
  return html`<div class="shell">
    <header class="topbar">
      ${v.back ? html`<a class="back btn" href=${v.back} aria-label="Back" style="border:0;background:none">‹</a>` : null}
      <div class="title">${v.title}</div>
      <${Tabs} active=${active} className="topnav" tabs=${tabs} />
    </header>
    <main><div class="view" ref=${viewRef}>${v.body}</div></main>
    <${Tabs} active=${active} className="tabbar" tabs=${tabs} />
    <${UpdateToast} />
  </div>`;
}

function registerServiceWorker() {
  if (!("serviceWorker" in navigator)) return;
  navigator.serviceWorker.register("sw.js").then((reg) => {
    const announce = (worker) => dispatchEvent(new CustomEvent("sw-update", { detail: worker }));
    if (reg.waiting && navigator.serviceWorker.controller) announce(reg.waiting);
    reg.addEventListener("updatefound", () => {
      const worker = reg.installing;
      worker?.addEventListener("statechange", () => {
        if (worker.state === "installed" && navigator.serviceWorker.controller) announce(worker);
      });
    });
  }).catch(() => { /* offline support unavailable (e.g. plain http on a LAN IP) */ });
  // Reload only when the user accepted an update. The first install also fires
  // controllerchange (clients.claim), and reloading then would wipe whatever is on screen.
  navigator.serviceWorker.addEventListener("controllerchange", () => {
    if (updateRequested) location.reload();
  });
}

let updateRequested = false;
const root = document.getElementById("app");
root.textContent = ""; // drop the static "Loading…" placeholder before Preact takes over

async function start() {
  try {
    setSpace(await loadManifest(storedSpace()));
    setExam(manifest().exam);
  } catch (error) {
    return render(html`<main><${ErrorBox} error=${error} retry=${() => location.reload()} /></main>`, root);
  }
  render(html`<${App} />`, root);
  warmViews();
  pruneDataCache().catch(() => {});
  protectStorage();
  startAutoSync();
}

async function boot() {
  // Precaching the shell competes with the first load for bandwidth and CPU, so it waits for the
  // load event (every preloaded module and data file is in by then). Offline use only needs it to
  // finish before the next visit.
  if (document.readyState === "complete") registerServiceWorker();
  else addEventListener("load", registerServiceWorker, { once: true });
  // The progress log doesn't depend on the data key; read it while meta and the manifest load.
  getAllEvents().catch(() => {});
  try {
    await fetchMeta();
  } catch (error) {
    return render(html`<main><${ErrorBox} error=${error} retry=${() => location.reload()} /></main>`, root);
  }
  if (await restoreKey()) return start();
  render(html`<${Unlock} onUnlocked=${start} />`, root);
}

boot();
