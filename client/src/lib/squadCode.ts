/** Pulls a squad code out of whatever was typed or pasted: a code, an invite link, or the copied handoff text. */
export function parseSquadCode(raw: string): string {
  const s = (raw || "").trim();
  const m = s.match(/\/join\/([A-Z0-9]{4,10})/i) || s.match(/FLEXIN-(?:SQUAD|TRIBE):([A-Z0-9]{4,10})/i);
  return (m ? m[1] : s.replace(/[^A-Z0-9]/gi, "")).toUpperCase().slice(0, 10);
}

const KEY = "flexin_pending_join_code";
const EVENT = "flexin-squad-code";

/** The code waiting to be joined once the person has an account. */
export function getPendingCode(): string { try { return localStorage.getItem(KEY) || ""; } catch { return ""; } }
export function setPendingCode(code: string) {
  try { if (code) localStorage.setItem(KEY, code); else localStorage.removeItem(KEY); } catch {}
  window.dispatchEvent(new Event(EVENT));
}
export function onPendingCode(fn: () => void) { window.addEventListener(EVENT, fn); return () => window.removeEventListener(EVENT, fn); }
