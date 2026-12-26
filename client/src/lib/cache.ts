// Opens the app straight onto real content: the last Home + Squad data is kept
// on the phone and shown right away while fresh data loads behind it.
// Cleared on log out, account deletion and when the 7-day login ends.
import { Capacitor } from "@capacitor/core";
import { queryClient, getUserEmail, hasFreshSession, CACHE_KEY } from "./queryClient";
import { addDays, localDate, mondayOf } from "./v2";

const KEEP = ["/api/user", "v2-home", "v2-squad"];

export function restoreCache() {
  try {
    const email = getUserEmail();
    if (!email || (Capacitor.isNativePlatform() && !hasFreshSession())) return;
    const saved = JSON.parse(localStorage.getItem(CACHE_KEY) || "null");
    if (!saved || saved.email !== email) return;
    const today = localDate();
    // updatedAt 0 = already stale, so everything refetches on mount.
    const put = (key: unknown[], data: unknown) => data && queryClient.setQueryData(key, data, { updatedAt: 0 });
    put(["/api/user"], saved["/api/user"]);
    put(["v2-home", today], forToday(saved["v2-home"], today));
    const sq = saved["v2-squad"];
    if (sq?.members) for (const m of sq.members) m.daysSinceWorkout = m.lastWorkoutDate ? days(m.lastWorkoutDate, today) : null;
    put(["v2-squad", today], sq);
  } catch {}
}

const days = (a: string, b: string) => Math.max(0, Math.round((Date.parse(b) - Date.parse(a)) / 86400000));

/** Roll yesterday's saved Home forward so old protein or an old week never shows as today's. */
function forToday(h: any, today: string) {
  if (!h || h.today === today) return h;
  const mon = mondayOf(today);
  return {
    ...h, today,
    nutrition: { ...h.nutrition, protein: 0, carbs: 0, fat: 0, calories: 0, mealCount: 0 },
    week: h.week?.weekStart === mon ? h.week : { weekStart: mon, weekEnd: addDays(mon, 6), count: 0, daysTrained: 0, days: Array.from({ length: 7 }, (_, i) => ({ date: addDays(mon, i), workouts: [] })) },
  };
}

export function persistCache() {
  let timer = 0;
  queryClient.getQueryCache().subscribe((e) => {
    if (e.type !== "updated" || e.action.type !== "success" || !KEEP.includes(String(e.query.queryKey[0]))) return;
    window.clearTimeout(timer);
    timer = window.setTimeout(() => {
      const email = getUserEmail();
      if (!email) return;
      const out: Record<string, unknown> = { email };
      for (const k of KEEP) out[k] = queryClient.getQueryData(k.startsWith("v2-") ? [k, localDate()] : [k]);
      try { localStorage.setItem(CACHE_KEY, JSON.stringify(out)); }
      catch { try { localStorage.removeItem(CACHE_KEY); } catch {} }
    }, 400);
  });
}
