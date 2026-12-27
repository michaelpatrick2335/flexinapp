import { Logo } from "@/components/Logo";
import { parseSquadCode } from "@/lib/squadCode";
import React, { useEffect, useRef, useState } from "react";
import { useTheme } from "@/lib/ThemeProvider";
import { tint } from "@/lib/theme";
import { api } from "@/lib/v2";
import { queryClient } from "@/lib/queryClient";
import { markSquadSeen, useSquad, type Post } from "@/lib/squad";
import { Card, PinnedHeader, Sheet, PrimaryButton, GhostButton, inputStyle } from "@/components/AppNav";
import { SquadFeed } from "@/components/SquadFeed";
import { Avatar, PostMenu, PullToRefresh } from "@/components/Social";
import { SquadChallenge } from "@/components/SquadChallenge";

export function SquadV2({ toast, replyTo }: { toast: (m: string) => void; replyTo?: Post | null }) {
  const t = useTheme();
  const { data, isLoading, refetch } = useSquad(20_000);
  // Always load the latest when this page opens.
  useEffect(() => { refetch(); }, []);
  // Looking at the feed clears the "new" dot.
  useEffect(() => { markSquadSeen(data); }, [data]);
  const [sheet, setSheet] = useState<null | "create" | "join" | "invite">(null);
  const [nameDraft, setNameDraft] = useState("");
  const [codeDraft, setCodeDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [postMenu, setPostMenu] = useState<null | { userId: number; name: string }>(null);

  const me = data?.members.find((m) => m.isMe);

  const [switching, setSwitching] = useState<number | null>(null);
  /** Posts, chat and challenge together. */
  const refresh = () => Promise.all([refetch(), queryClient.invalidateQueries({ predicate: (q) => ["v2-chat", "v2-challenge"].includes(String(q.queryKey[0])) })]);

  const challengeRef = useRef<HTMLDivElement>(null);
  const toChallenge = () => challengeRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });

  async function switchTo(id: number) {
    if (switching) return;
    setSwitching(id);
    window.scrollTo({ top: 0, behavior: "smooth" });
    try { await api.post("/api/groups/active", { groupId: id }); await refresh(); }
    catch { toast("Couldn't switch squads. Try again."); }
    finally { setSwitching(null); }
  }
  async function create() {
    setBusy(true); setErr("");
    try { await api.post("/api/groups", { name: nameDraft }); setSheet(null); setNameDraft(""); await refetch(); setSheet("invite"); }
    catch (e: any) { setErr(e.message); } finally { setBusy(false); }
  }
  async function join() {
    setBusy(true); setErr("");
    try { await api.post("/api/groups/join", { code: codeDraft }); setSheet(null); setCodeDraft(""); toast("You joined the squad"); refetch(); }
    catch (e: any) { setErr(e.message); } finally { setBusy(false); }
  }
  async function encourage(memberId: number, name: string) {
    try { await api.post("/api/squad/encourage", { memberId }); toast(`Sent encouragement to ${name.split(" ")[0]}`); refetch(); }
    catch (e: any) { toast(e.message); }
  }
  async function setSharing(v: { shareWeightLoss?: boolean; shareProteinGoal?: boolean }) {
    try { await api.patch("/api/squad/sharing", v); refetch(); } catch (e: any) { toast(e.message); }
  }
  async function unblock(userId: number) {
    await api.del(`/api/squad/block?userId=${userId}`).catch(() => {});
    refetch();
  }
  async function share() {
    if (!data?.active) return;
    const link = `https://www.flexinfitapp.com/join/${data.active.joinCode}`;
    // Link only, so Messages shows the card with the Flexin logo and "JOIN Flexin Squad".
    try {
      if ((navigator as any).share) await (navigator as any).share({ title: "JOIN Flexin Squad", url: link });
      else { await navigator.clipboard.writeText(link); toast("Invite link copied"); }
    } catch {}
  }

  return (
    <div style={{ maxWidth: 480, margin: "0 auto", padding: "0 14px 120px", color: t.text, overflowAnchor: "none" }}>
      {/* Header: stays put while the page scrolls underneath */}
      <PinnedHeader testId="squad-header">
        <button type="button" aria-label="Squad, back to top" onClick={() => window.scrollTo({ top: 0, behavior: "smooth" })} style={{ padding: "6px 0", background: "transparent", border: "none", color: t.text, font: "inherit", fontSize: 25, fontWeight: 800, letterSpacing: -0.4, cursor: "pointer" }}>Squad</button>
        {data?.active && (
          <div style={{ display: "flex", gap: 8 }}>
            <button onClick={toChallenge} data-testid="squad-to-challenge" style={headBtn(t)}>PR Challenge</button>
            <button onClick={() => setSheet("invite")} data-testid="squad-invite" style={headBtn(t)}>Invite</button>
          </div>
        )}
      </PinnedHeader>
      <PullToRefresh onRefresh={refresh} />

      {/* Squad switcher */}
      <div className="no-bar" style={{ display: "flex", gap: 8, overflowX: "auto", margin: "4px -14px 0", padding: "0 14px 2px" }}>
        {data?.groups.map((g) => {
          const on = g.id === (switching ?? data.active?.id);
          return (
            <button key={g.id} onClick={() => switchTo(g.id)} style={{ flex: "0 0 auto", padding: "8px 14px", borderRadius: 12, cursor: "pointer", border: "none", background: on ? tint(t) : t.bgElevated, color: t.text, fontWeight: on ? 800 : 600, fontSize: 14 }}>
              {g.name} <span style={{ color: t.textMuted, fontWeight: 500 }}>· {g.memberCount}</span>
            </button>
          );
        })}
        <button onClick={() => { setErr(""); setSheet("create"); }} data-testid="squad-create" style={chip(t)}>+ New squad</button>
        <button onClick={() => { setErr(""); setSheet("join"); }} data-testid="squad-join" style={chip(t)}>Join with code</button>
      </div>

      {isLoading ? (
        <div style={{ color: t.textMuted, marginTop: 20 }}>Loading…</div>
      ) : !data?.active ? (
        <Card style={{ marginTop: 16, textAlign: "center", padding: 24 }}>
          <div style={{ fontSize: 19, fontWeight: 800 }}>Train with your people</div>
          <div style={{ fontSize: 14, color: t.textMuted, margin: "8px 0 18px", lineHeight: 1.5 }}>Create a squad and invite friends, or join one with a squad code. You'll see each other's workouts, PRs, and weekly consistency.</div>
          <PrimaryButton onClick={() => setSheet("create")}>Create a squad</PrimaryButton>
          <GhostButton onClick={() => setSheet("join")} style={{ marginTop: 10 }}>Join with a squad code</GhostButton>
        </Card>
      ) : (
        <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: 12, marginTop: 14, opacity: switching ? 0.45 : 1, transition: "opacity 0.15s ease" }}>
          {/* One feed: posts and chat together */}
          <SquadFeed
            key={`f${data.active.id}`}
            groupId={data.active.id}
            posts={data.activity}
            members={data.members}
            initialReply={replyTo}
            toast={toast}
            onPostMenu={(p) => setPostMenu({ userId: p.userId, name: p.name })}
            onBlocked={() => refetch()}
          />

          {/* PR challenge */}
          <div ref={challengeRef} style={{ fontSize: 17, fontWeight: 800, margin: "6px 2px 0", scrollMarginTop: "calc(max(env(safe-area-inset-top), 8px) + 60px)" }}>PR Challenge</div>
          <SquadChallenge key={`c${data.active.id}`} groupId={data.active.id} myId={me?.id} toast={toast} />

          {/* Weekly consistency */}
          <Card>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline" }}>
              <div style={{ fontSize: 17, fontWeight: 800 }}>This week</div>
              <div style={{ fontSize: 13, color: t.textMuted }}><span style={{ color: t.accentInk, fontWeight: 700 }}>{data.squadWeekTotal ?? 0}</span> squad workouts</div>
            </div>
            <div style={{ display: "grid", gap: 10, marginTop: 12 }}>
              {data.members.map((m) => (
                <div key={m.id} style={{ display: "flex", alignItems: "center", gap: 10 }}>
                  <Avatar name={m.name} url={m.avatarUrl} size={42} />
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontWeight: 700, fontSize: 15 }}>{m.isMe ? "You" : m.name}</div>
                    <div style={{ fontSize: 12, color: t.textMuted }}>
                      {m.restToday ? "Rest day" : m.daysSinceWorkout === null ? "No workouts yet" : m.daysSinceWorkout === 0 ? "Trained today" : m.daysSinceWorkout === 1 ? "Trained yesterday" : `Last workout ${m.daysSinceWorkout} days ago`}
                    </div>
                  </div>
                  <div style={{ display: "flex", gap: 3 }}>
                    {Array.from({ length: 7 }, (_, i) => (
                      <span key={i} style={{ width: 8, height: 18, borderRadius: 3, background: i < m.weekCount ? t.accent : t.bgInput }} />
                    ))}
                  </div>
                  <div style={{ width: 22, textAlign: "right", fontWeight: 800 }}>{m.weekCount}</div>
                </div>
              ))}
            </div>
          </Card>

          {/* Accountability reminders */}
          {data.reminders.length > 0 && (
            <Card>
              <div style={{ fontSize: 17, fontWeight: 800, marginBottom: 8 }}>Check in on your squad</div>
              {data.reminders.map((r) => (
                <div key={r.memberId} style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, padding: "8px 0" }}>
                  <div style={{ fontSize: 14, color: t.text }}>{r.text}</div>
                  <button onClick={() => encourage(r.memberId, r.name)} style={{ flex: "0 0 auto", padding: "7px 12px", borderRadius: 10, border: "none", background: t.bgInput, color: t.text, fontWeight: 700, cursor: "pointer", fontSize: 13 }}>Encourage</button>
                </div>
              ))}
            </Card>
          )}

          {/* Sharing + blocked */}
          <Card>
            <label style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, cursor: "pointer" }}>
              <span>
                <div style={{ fontWeight: 700, fontSize: 15 }}>Share weight loss with my squads</div>
                <div style={{ fontSize: 12, color: t.textMuted, marginTop: 2 }}>Posts how many lbs you're down. Your actual weight is never shared.</div>
              </span>
              <input type="checkbox" data-testid="share-weight-toggle" checked={data.shareWeightLoss !== false} onChange={(e) => setSharing({ shareWeightLoss: e.target.checked })} style={{ width: 22, height: 22, flexShrink: 0, accentColor: t.accent as any }} />
            </label>
            <label style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, cursor: "pointer", marginTop: 12, paddingTop: 12, borderTop: `1px solid ${t.border}` }}>
              <span>
                <div style={{ fontWeight: 700, fontSize: 15 }}>Share when I hit my protein goal</div>
                <div style={{ fontSize: 12, color: t.textMuted, marginTop: 2 }}>One post a day. Your meals and numbers are never shared.</div>
              </span>
              <input type="checkbox" data-testid="share-protein-toggle" checked={data.shareProteinGoal !== false} onChange={(e) => setSharing({ shareProteinGoal: e.target.checked })} style={{ width: 22, height: 22, flexShrink: 0, accentColor: t.accent as any }} />
            </label>
            {!!data.blocked?.length && (
              <div style={{ marginTop: 12, borderTop: `1px solid ${t.border}`, paddingTop: 10 }}>
                <div style={{ fontSize: 13, color: t.textMuted, marginBottom: 6 }}>Blocked members</div>
                {data.blocked.map((id) => (
                  <div key={id} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "4px 0", fontSize: 14 }}>
                    <span>{data.members.find((m) => m.id === id)?.name || "Member"}</span>
                    <button onClick={() => unblock(id)} style={{ background: "transparent", border: "none", color: t.accentInk, fontWeight: 700, cursor: "pointer" }}>Unblock</button>
                  </div>
                ))}
              </div>
            )}
          </Card>
        </div>
      )}

      <PostMenu post={postMenu} onClose={() => setPostMenu(null)} toast={toast} />
      <Sheet open={sheet === "create"} onClose={() => setSheet(null)} title="New squad">
        <input value={nameDraft} onChange={(e) => setNameDraft(e.target.value)} placeholder="Squad name" maxLength={60} style={inputStyle(t)} data-testid="squad-name-input" />
        {err && <div style={{ color: "#ff5a6a", fontSize: 13, marginTop: 8 }}>{err}</div>}
        <PrimaryButton onClick={create} disabled={busy || !nameDraft.trim()} style={{ marginTop: 14 }}>{busy ? "Creating…" : "Create squad"}</PrimaryButton>
      </Sheet>
      <Sheet open={sheet === "join"} onClose={() => setSheet(null)} title="Join a squad">
        <input value={codeDraft} onChange={(e) => setCodeDraft(parseSquadCode(e.target.value))} placeholder="Squad code" style={{ ...inputStyle(t), letterSpacing: 3, fontWeight: 800, textAlign: "center" }} data-testid="squad-code-input" />
        {err && <div style={{ color: "#ff5a6a", fontSize: 13, marginTop: 8 }}>{err}</div>}
        <PrimaryButton onClick={join} disabled={busy || !codeDraft.trim()} style={{ marginTop: 14 }}>{busy ? "Joining…" : "Join"}</PrimaryButton>
      </Sheet>
      <Sheet open={sheet === "invite"} onClose={() => setSheet(null)} title="Invite to your squad">
        <div style={{ textAlign: "center" }}>
          <Logo width={190} />
          <div style={{ fontSize: 22, fontWeight: 800, marginTop: 6 }}>JOIN Flexin Squad</div>
          <div style={{ fontSize: 14, color: t.textMuted, marginTop: 14 }}>Squad code for {data?.active?.name}</div>
        </div>
        <div style={{ fontSize: 34, fontWeight: 800, letterSpacing: 6, textAlign: "center", margin: "4px 0 12px", color: t.accentInk }}>{data?.active?.joinCode}</div>
        <div style={{ fontSize: 13, color: t.textMuted, textAlign: "center", margin: "0 0 16px", lineHeight: 1.45 }}>New friends add this code when they create their account. If they already have Flexin, they tap Squad, then Join with code.</div>
        <PrimaryButton onClick={share}>Share invite</PrimaryButton>
      </Sheet>
    </div>
  );
}

const headBtn = (t: any): React.CSSProperties => ({ height: 38, padding: "0 13px", borderRadius: 11, border: "none", background: t.bgElevated, color: t.text, fontWeight: 700, fontSize: 14, cursor: "pointer", whiteSpace: "nowrap" });
function chip(t: any): React.CSSProperties {
  return { flex: "0 0 auto", padding: "8px 14px", borderRadius: 12, cursor: "pointer", border: "none", background: t.bgElevated, color: t.accentInk, fontWeight: 700, fontSize: 14 };
}
