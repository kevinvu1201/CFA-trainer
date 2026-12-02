// Reading time for the study planner: while a module is open, on screen and in use (a scroll,
// tap or key in the last two minutes), time accumulates and is logged as
// {type: "time", payload: {module, topic, ms}} every few minutes and when you leave.

import { useEffect } from "../lib.js";
import { logEvent } from "./events.js";

const TICK_MS = 15_000;
const IDLE_MS = 120_000; // no input for this long: you've stepped away
const FLUSH_MS = 5 * 60_000;
const ACTIVITY = ["pointerdown", "keydown", "scroll", "wheel", "touchstart"];

export function useStudyClock(module, topic) {
  useEffect(() => {
    if (!module) return undefined;
    let lastInput = Date.now();
    let lastTick = Date.now();
    let pending = 0;
    const visible = () => document.visibilityState === "visible";
    const flush = () => {
      if (pending >= 10_000) logEvent("time", { module, topic, ms: Math.round(pending) });
      pending = 0;
    };
    const tick = () => {
      const now = Date.now();
      if (visible() && now - lastInput < IDLE_MS) pending += Math.min(now - lastTick, TICK_MS * 2);
      lastTick = now;
      if (pending >= FLUSH_MS) flush();
    };
    const onInput = () => {
      if (Date.now() - lastInput >= IDLE_MS) lastTick = Date.now(); // back from a break: the break doesn't count
      lastInput = Date.now();
    };
    const onVisibility = () => {
      tick();
      if (!visible()) flush();
      else lastTick = Date.now();
    };
    const timer = setInterval(tick, TICK_MS);
    ACTIVITY.forEach((t) => addEventListener(t, onInput, { passive: true, capture: true }));
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      clearInterval(timer);
      ACTIVITY.forEach((t) => removeEventListener(t, onInput, { capture: true }));
      document.removeEventListener("visibilitychange", onVisibility);
      tick();
      flush();
    };
  }, [module]);
}
