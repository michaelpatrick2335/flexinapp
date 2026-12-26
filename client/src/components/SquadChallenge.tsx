import React, { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTheme } from "@/lib/ThemeProvider";
import { api, localDate, prettyDate } from "@/lib/v2";
import { Card, Sheet, PrimaryButton, GhostButton, inputStyle } from "@/components/AppNav";

// Squad PR challenge. Any member suggests 1–4 lifts and a length; the squad
// votes. When everyone has voted (or the organizer starts it) the top lift
// wins and the challenge runs. Heaviest logged set of that lift wins.

const POPULAR = ["Bench Press", "Back Squat", "Deadlift", "Overhead Press", "Hip Thrust", "Barbell Row", "Leg Press", "Incline Bench Press"];

interface Payload {
  current: null | {
    id: number; status: "voting" | "active"; options: string[]; exercise: string | null; durationDays: number;
    startDate: string | null; endDate: string | null; createdByMe: boolean; createdByName: string; daysLeft: number | null;
    votes?: { option: string; count: number }[]; myVote?: string | null; votesIn?: number; memberCount?: number;
    leaderboard?: { userId: number; name: string; best: number | null; previousBest: number | null; improvement: number | null }[];
  };
  last: null | { exercise: string; winnerName: string | null; winnerWeight: number | null; endDate: string };
}

export function SquadChallenge({ groupId, myId, toast }: { groupId: number; myId?: number; toast: (m: string) => void }) {
  const t = useTheme();
  const today = localDate();
  const { data, refetch, isLoading } = useQuery<Payload>({
    queryKey: ["v2-challenge", groupId, today],
    queryFn: () => api.get(`/api/squad/challenge?groupId=${groupId}&date=${today}`),
    refetchInterval: 30_000,
    refetchOnMount: "always",
  });
  const [open, setOpen] = useState(false);
  const [picked, setPicked] = useState<string[]>([]);
  const [custom, setCustom] = useState("");
  const [days, setDays] = useState(7);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  const toggle = (n: string) => setPicked((p) => (p.includes(n) ? p.filter((x) => x !== n) : p.length >= 4 ? p : [...p, n]));
  async function create() {
    setBusy(true); setErr("");
    try {
      await api.post("/api/squad/challenge", { groupId, options: picked, durationDays: days, localDate: today });
      setOpen(false); setPicked([]); setCustom("");
      toast(picked.length === 1 ? "Challenge started" : "Vote sent to your squad");
      refetch();
    } catch (e: any) { setErr(e.message); } finally { setBusy(false); }
  }
  async function act(url: string, body: any, msg?: string) {
    try { await api.post(url, { ...body, localDate: today }); if (msg) toast(msg); refetch(); }
    catch (e: any) { toast(e.message); }
  }

  const c = data?.current;
  const chip = (on: boolean): React.CSSProperties => ({ padding: "9px 12px", borderRadius: 20, cursor: "pointer", border: `1.5px solid ${on ? t.accent : t.border}`, background: on ? t.accentSoft : t.bgInput, color: t.text, fontWeight: on ? 800 : 600, fontSize: 14 });
  const safety = <div style={{ fontSize: 12, color: t.textDim, marginTop: 12, lineHeight: 1.4 }}>Lift within your limits. Warm up, use good form, and use a spotter or safety bars for heavy attempts. Stop if anything hurts.</div>;

  if (isLoading) return <div style={{ color: t.textMuted, marginTop: 10 }}>Loading…</div>;

  return (
    <div style={{ display: "grid", gap: 12 }}>
      {!c ? (
        <Card style={{ textAlign: "center", padding: 22 }}>
          <div style={{ fontSize: 19, fontWeight: 800 }}>PR Challenge</div>
          <div style={{ fontSize: 14, color: t.textMuted, margin: "8px 0 16px", lineHeight: 1.5 }}>Suggest a few lifts and your squad votes on one. Then everyone goes for their heaviest set before time runs out.</div>
          <PrimaryButton testId="challenge-new" onClick={() => { setErr(""); setOpen(true); }}>Start a challenge</PrimaryButton>
          {safety}
        </Card>
      ) : c.status === "voting" ? (
        <Card>
          <div style={{ fontSize: 13, color: t.accent, fontWeight: 800, letterSpacing: 0.5 }}>VOTE ON THE LIFT</div>
          <div style={{ fontSize: 17, fontWeight: 800, marginTop: 4 }}>{c.createdByMe ? "You" : c.createdByName.split(" ")[0]} started a {c.durationDays}-day PR challenge</div>
          <div style={{ fontSize: 13, color: t.textMuted, marginTop: 2 }}>{c.votesIn} of {c.memberCount} voted. It starts when everyone votes.</div>
          <div style={{ display: "grid", gap: 8, marginTop: 12 }}>
            {c.votes!.map((v) => {
              const mine = c.myVote === v.option;
              const pct = c.memberCount ? Math.round((v.count / c.memberCount) * 100) : 0;
              return (
                <button key={v.option} data-testid={`vote-${v.option}`} onClick={() => act("/api/squad/challenge/vote", { challengeId: c.id, option: v.option })} style={{ position: "relative", overflow: "hidden", textAlign: "left", padding: "12px 14px", borderRadius: 12, cursor: "pointer", border: `1.5px solid ${mine ? t.accent : t.border}`, background: t.bgInput, color: t.text, fontWeight: 700, fontSize: 15 }}>
                  <span style={{ position: "absolute", inset: 0, width: `${pct}%`, background: t.accentSoft }} />
                  <span style={{ position: "relative", display: "flex", justifyContent: "space-between" }}>
                    <span>{v.option}{mine ? " ✓" : ""}</span><span style={{ color: t.textMuted }}>{v.count}</span>
                  </span>
                </button>
              );
            })}
          </div>
          {c.createdByMe && (
            <div style={{ display: "flex", gap: 8, marginTop: 12 }}>
              <PrimaryButton onClick={() => act("/api/squad/challenge/start", { challengeId: c.id }, "Challenge started")} style={{ flex: 1 }}>Start with top pick</PrimaryButton>
              <GhostButton onClick={() => act("/api/squad/challenge/cancel", { challengeId: c.id }, "Challenge cancelled")} style={{ flex: "0 0 96px" }}>Cancel</GhostButton>
            </div>
          )}
        </Card>
      ) : (
        <Card>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline" }}>
            <div style={{ fontSize: 13, color: t.accent, fontWeight: 800, letterSpacing: 0.5 }}>PR CHALLENGE</div>
            <div style={{ fontSize: 13, color: t.textMuted }}>{c.daysLeft === 1 ? "Last day" : `${c.daysLeft} days left`}</div>
          </div>
          <div style={{ fontSize: 22, fontWeight: 800, marginTop: 2 }}>{c.exercise}</div>
          <div style={{ fontSize: 13, color: t.textMuted, marginTop: 2 }}>{prettyDate(c.startDate!)} – {prettyDate(c.endDate!)} · Heaviest set wins. Log it under Log Exercises.</div>
          <div style={{ display: "grid", gap: 8, marginTop: 14 }}>
            {c.leaderboard!.map((m, i) => (
              <div key={m.userId} style={{ display: "flex", alignItems: "center", gap: 10, padding: "10px 12px", borderRadius: 12, background: i === 0 && m.best ? t.accentSoft : t.bgInput, border: `1px solid ${i === 0 && m.best ? t.accent : t.border}` }}>
                <div style={{ width: 22, fontWeight: 800, color: i === 0 && m.best ? t.accent : t.textMuted }}>{m.best ? i + 1 : "–"}</div>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontWeight: 700 }}>{m.userId === myId ? "You" : m.name}</div>
                  <div style={{ fontSize: 12, color: t.textMuted }}>
                    {m.best == null ? "No lift logged yet" : m.improvement != null ? (m.improvement > 0 ? `+${m.improvement} lbs over previous best` : `Previous best ${m.previousBest} lbs`) : "First time logging this lift"}
                  </div>
                </div>
                <div style={{ fontWeight: 800, fontSize: 18 }}>{m.best != null ? `${m.best}` : ""}<span style={{ fontSize: 12, color: t.textMuted, fontWeight: 600 }}>{m.best != null ? " lbs" : ""}</span></div>
              </div>
            ))}
          </div>
          {c.createdByMe && (
            <button onClick={() => act("/api/squad/challenge/cancel", { challengeId: c.id }, "Challenge ended")} style={{ marginTop: 12, background: "transparent", border: "none", color: t.textMuted, fontSize: 13, cursor: "pointer", textDecoration: "underline" }}>End challenge early</button>
          )}
          {safety}
        </Card>
      )}

      {data?.last && (
        <Card style={{ padding: 14 }}>
          <div style={{ fontSize: 13, color: t.textMuted }}>Last challenge · {data.last.exercise}</div>
          <div style={{ fontSize: 15, fontWeight: 700, marginTop: 2 }}>
            {data.last.winnerName ? `🏆 ${data.last.winnerName.split(" ")[0]} won with ${data.last.winnerWeight} lbs` : "No lifts were logged"}
          </div>
        </Card>
      )}

      <Sheet open={open} onClose={() => setOpen(false)} title="New PR challenge">
        <div style={{ fontSize: 14, color: t.textMuted, marginBottom: 10 }}>Pick up to 4 lifts for your squad to vote on. Pick just one to start right away.</div>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
          {Array.from(new Set([...POPULAR, ...picked])).map((n) => (
            <button key={n} data-testid={`pick-${n}`} onClick={() => toggle(n)} style={chip(picked.includes(n))}>{n}</button>
          ))}
        </div>
        <div style={{ display: "flex", gap: 8, marginTop: 10 }}>
          <input value={custom} onChange={(e) => setCustom(e.target.value)} placeholder="Other lift" maxLength={60} style={inputStyle(t)} />
          <button onClick={() => { if (custom.trim()) { toggle(custom.trim()); setCustom(""); } }} style={{ padding: "0 16px", borderRadius: 12, border: "none", background: t.accent, color: t.accentText, fontWeight: 800, cursor: "pointer" }}>Add</button>
        </div>
        <div style={{ fontSize: 14, fontWeight: 700, marginTop: 16, marginBottom: 8 }}>How long?</div>
        <div style={{ display: "flex", gap: 8 }}>
          {[[7, "1 week"], [14, "2 weeks"], [30, "30 days"]].map(([d, l]) => (
            <button key={d} onClick={() => setDays(d as number)} style={{ ...chip(days === d), flex: 1 }}>{l}</button>
          ))}
        </div>
        {err && <div style={{ color: "#ff5a6a", fontSize: 13, marginTop: 10 }}>{err}</div>}
        <PrimaryButton testId="challenge-create" onClick={create} disabled={busy || !picked.length} style={{ marginTop: 16 }}>
          {busy ? "Starting…" : picked.length > 1 ? "Send to squad vote" : "Start challenge"}
        </PrimaryButton>
      </Sheet>
    </div>
  );
}
