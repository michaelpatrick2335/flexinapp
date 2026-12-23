import React, { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTheme } from "@/lib/ThemeProvider";
import { api, localDate } from "@/lib/v2";
import { Card, Sheet, PrimaryButton, GhostButton, inputStyle } from "@/components/AppNav";
import { SquadChat } from "@/components/SquadChat";
import { SquadChallenge } from "@/components/SquadChallenge";

interface SquadPayload {
  groups: { id: number; name: string; joinCode: string; memberCount: number }[];
  active: { id: number; name: string; joinCode: string; memberCount: number } | null;
  members: { id: number; name: string; avatarUrl: string | null; weekCount: number; lastWorkoutDate: string | null; daysSinceWorkout: number | null; restToday: boolean; isMe: boolean }[];
  activity: { id: number; userId: number; name: string; type: string; text: string; createdAt: string; reactions: { icon: string; userId: number }[] }[];
  reminders: { memberId: number; name: string; text: string }[];
  squadWeekTotal?: number;
  shareWeightLoss?: boolean;
  shareProteinGoal?: boolean;
  blocked?: number[];
}

const REACTIONS = ["💪", "🔥", "👏"];
const POST_LABEL: Record<string, string> = { pr: "PR", challenge_started: "Challenge", protein_goal: "Protein" };

function ago(iso: string) {
  const m = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000));
  if (m < 60) return m <= 1 ? "just now" : `${m}m ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h}h ago`;
  return `${Math.round(h / 24)}d ago`;
}

export function SquadV2({ toast }: { toast: (m: string) => void }) {
  const t = useTheme();
  const today = localDate();
  const { data, isLoading, refetch } = useQuery<SquadPayload>({
    queryKey: ["v2-squad", today],
    queryFn: () => api.get(`/api/squad?date=${today}`),
    refetchInterval: 60_000,
  });
  const [sheet, setSheet] = useState<null | "create" | "join" | "invite">(null);
  const [nameDraft, setNameDraft] = useState("");
  const [codeDraft, setCodeDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [showAll, setShowAll] = useState(false);
  const [postMenu, setPostMenu] = useState<null | { userId: number; name: string }>(null);

  const me = data?.members.find((m) => m.isMe);

  async function switchTo(id: number) {
    await api.post("/api/groups/active", { groupId: id }).catch(() => {});
    refetch();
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
  async function react(aid: number, icon: string) {
    if (!data?.active) return;
    await api.post(`/api/groups/${data.active.id}/activity/${aid}/reactions`, { icon }).catch(() => {});
    refetch();
  }
  async function encourage(memberId: number, name: string) {
    try { await api.post("/api/squad/encourage", { memberId }); toast(`Sent encouragement to ${name.split(" ")[0]}`); refetch(); }
    catch (e: any) { toast(e.message); }
  }
  async function setSharing(v: { shareWeightLoss?: boolean; shareProteinGoal?: boolean }) {
    try { await api.patch("/api/squad/sharing", v); refetch(); } catch (e: any) { toast(e.message); }
  }
  async function blockMember(userId: number, name: string) {
    try { await api.post("/api/squad/block", { userId }); toast(`Blocked ${name.split(" ")[0]}`); } catch (e: any) { toast(e.message); }
    setPostMenu(null); refetch();
  }
  async function unblock(userId: number) {
    await api.del(`/api/squad/block?userId=${userId}`).catch(() => {});
    refetch();
  }
  async function reportMember(userId: number) {
    try { await api.post("/api/squad/report", { userId, reason: "Reported from squad feed" }); toast("Thanks. We'll review it."); } catch (e: any) { toast(e.message); }
    setPostMenu(null);
  }
  async function share() {
    if (!data?.active) return;
    const link = `https://www.flexinfitapp.com/join/${data.active.joinCode}`;
    const text = `Join my squad "${data.active.name}" on Flexin. Code: ${data.active.joinCode}`;
    try {
      if ((navigator as any).share) await (navigator as any).share({ title: "Join my Flexin squad", text, url: link });
      else { await navigator.clipboard.writeText(`${text}\n${link}`); toast("Invite copied"); }
    } catch {}
  }

  return (
    <div style={{ maxWidth: 480, margin: "0 auto", padding: "max(env(safe-area-inset-top), 14px) 14px 120px", color: t.text }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginTop: 6 }}>
        <div style={{ fontSize: 27, fontWeight: 800 }}>Squad</div>
        {data?.active && (
          <button onClick={() => setSheet("invite")} data-testid="squad-invite" style={{ padding: "8px 14px", borderRadius: 12, border: `1.5px solid ${t.accent}`, background: t.accentSoft, color: t.text, fontWeight: 700, cursor: "pointer" }}>Invite</button>
        )}
      </div>
      <div style={{ fontSize: 14, color: t.textMuted, marginTop: 2 }}>Show up together.</div>

      {/* Squad switcher */}
      <div style={{ display: "flex", gap: 8, overflowX: "auto", marginTop: 14, paddingBottom: 2 }}>
        {data?.groups.map((g) => {
          const on = g.id === data.active?.id;
          return (
            <button key={g.id} onClick={() => switchTo(g.id)} style={{ flex: "0 0 auto", padding: "8px 14px", borderRadius: 20, cursor: "pointer", border: `1.5px solid ${on ? t.accent : t.border}`, background: on ? t.accentSoft : t.bgElevated, color: t.text, fontWeight: on ? 800 : 600, fontSize: 14 }}>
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
          <div style={{ fontSize: 14, color: t.textMuted, margin: "8px 0 18px", lineHeight: 1.5 }}>Create a squad and invite friends, or join one with an invite code. You'll see each other's workouts, PRs, and weekly consistency.</div>
          <PrimaryButton onClick={() => setSheet("create")}>Create a squad</PrimaryButton>
          <GhostButton onClick={() => setSheet("join")} style={{ marginTop: 10 }}>Join with a code</GhostButton>
        </Card>
      ) : (
        <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: 12, marginTop: 14 }}>
          {/* Activity feed: newest first, short by default so the rest of the page stays close */}
          <Card style={{ padding: "14px 14px 6px" }}>
            <div style={{ fontSize: 17, fontWeight: 800 }}>Activity</div>
            {!data.activity.length ? (
              <div style={{ color: t.textMuted, fontSize: 14, lineHeight: 1.5, padding: "8px 0 10px" }}>No activity yet. Workouts, PRs, protein goals and weight loss show up here for your squad.</div>
            ) : (
              <div data-testid="squad-activity">
                {data.activity.slice(0, showAll ? undefined : 3).map((a, i) => (
                  <div key={a.id} style={{ padding: "12px 0", borderTop: i ? `1px solid ${t.border}` : "none" }}>
                    <div style={{ display: "flex", gap: 10, alignItems: "center" }}>
                      <Avatar t={t} name={a.name} url={data.members.find((m) => m.id === a.userId)?.avatarUrl || null} />
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ fontSize: 15, lineHeight: 1.35, fontWeight: a.type === "pr" || a.type === "challenge_won" ? 800 : 600 }}>
                          {POST_LABEL[a.type] && <span style={{ color: t.accent }}>{POST_LABEL[a.type]} · </span>}{a.type === "challenge_won" && <span>🏆 </span>}{a.text}
                        </div>
                        <div style={{ fontSize: 12, color: t.textDim, marginTop: 2 }}>{ago(a.createdAt)}</div>
                      </div>
                      {me && a.userId !== me.id && (
                        <button aria-label="More" onClick={() => setPostMenu({ userId: a.userId, name: a.name })} style={{ background: "transparent", border: "none", color: t.textMuted, fontSize: 20, cursor: "pointer", padding: "0 4px", alignSelf: "flex-start" }}>···</button>
                      )}
                    </div>
                    <div style={{ display: "flex", gap: 6, marginTop: 8, paddingLeft: 48 }}>
                      {REACTIONS.map((icon) => {
                        const n = a.reactions.filter((r) => r.icon === icon).length;
                        const mine = !!me && a.reactions.some((r) => r.icon === icon && r.userId === me.id);
                        return (
                          <button key={icon} onClick={() => react(a.id, icon)} style={{ padding: "5px 10px", borderRadius: 10, cursor: "pointer", border: `1px solid ${mine ? t.accent : t.border}`, background: mine ? t.accentSoft : "transparent", color: t.text, fontSize: 14 }}>
                            {icon}{n ? ` ${n}` : ""}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ))}
                {data.activity.length > 3 && (
                  <button data-testid="activity-more" onClick={() => setShowAll(!showAll)} style={{ width: "100%", padding: "12px 0", background: "transparent", border: "none", borderTop: `1px solid ${t.border}`, color: t.accent, fontWeight: 700, fontSize: 14, cursor: "pointer" }}>{showAll ? "Show less" : "Show more"}</button>
                )}
              </div>
            )}
          </Card>

          {/* Weekly consistency */}
          <Card>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline" }}>
              <div style={{ fontSize: 17, fontWeight: 800 }}>This week</div>
              <div style={{ fontSize: 13, color: t.textMuted }}><span style={{ color: t.accent, fontWeight: 700 }}>{data.squadWeekTotal ?? 0}</span> squad workouts</div>
            </div>
            <div style={{ display: "grid", gap: 10, marginTop: 12 }}>
              {data.members.map((m) => (
                <div key={m.id} style={{ display: "flex", alignItems: "center", gap: 10 }}>
                  <Avatar t={t} name={m.name} url={m.avatarUrl} />
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontWeight: 700, fontSize: 15 }}>{m.isMe ? "You" : m.name}</div>
                    <div style={{ fontSize: 12, color: t.textMuted }}>
                      {m.restToday ? "Rest day" : m.daysSinceWorkout === null ? "No workouts yet" : m.daysSinceWorkout === 0 ? "Trained today" : m.daysSinceWorkout === 1 ? "Trained yesterday" : `Last workout ${m.daysSinceWorkout} days ago`}
                    </div>
                  </div>
                  <div style={{ display: "flex", gap: 3 }}>
                    {Array.from({ length: 7 }, (_, i) => (
                      <span key={i} style={{ width: 8, height: 18, borderRadius: 3, background: i < m.weekCount ? t.accent : t.bgInput, border: `1px solid ${i < m.weekCount ? t.accent : t.border}` }} />
                    ))}
                  </div>
                  <div style={{ width: 22, textAlign: "right", fontWeight: 800 }}>{m.weekCount}</div>
                </div>
              ))}
            </div>
          </Card>

          {/* PR challenge */}
          <div style={{ fontSize: 17, fontWeight: 800, margin: "6px 2px 0" }}>PR Challenge</div>
          <SquadChallenge key={`c${data.active.id}`} groupId={data.active.id} myId={me?.id} toast={toast} />

          {/* Chat */}
          <div style={{ fontSize: 17, fontWeight: 800, margin: "6px 2px 0" }}>Squad Chat</div>
          <SquadChat key={`m${data.active.id}`} groupId={data.active.id} toast={toast} onBlocked={() => refetch()} />

          {/* Accountability reminders */}
          {data.reminders.length > 0 && (
            <Card>
              <div style={{ fontSize: 17, fontWeight: 800, marginBottom: 8 }}>Check in on your squad</div>
              {data.reminders.map((r) => (
                <div key={r.memberId} style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, padding: "8px 0" }}>
                  <div style={{ fontSize: 14, color: t.text }}>{r.text}</div>
                  <button onClick={() => encourage(r.memberId, r.name)} style={{ flex: "0 0 auto", padding: "7px 12px", borderRadius: 10, border: `1.5px solid ${t.accent}`, background: "transparent", color: t.accent, fontWeight: 700, cursor: "pointer", fontSize: 13 }}>Encourage</button>
                </div>
              ))}
            </Card>
          )}

          {/* Sharing + blocked */}
          <Card style={{ padding: 14 }}>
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
                    <button onClick={() => unblock(id)} style={{ background: "transparent", border: "none", color: t.accent, fontWeight: 700, cursor: "pointer" }}>Unblock</button>
                  </div>
                ))}
              </div>
            )}
          </Card>
        </div>
      )}

      <Sheet open={!!postMenu} onClose={() => setPostMenu(null)} title={postMenu ? postMenu.name : ""}>
        {postMenu && (
          <>
            <button onClick={() => reportMember(postMenu.userId)} style={{ width: "100%", textAlign: "left", padding: "13px 14px", marginBottom: 8, borderRadius: 12, background: t.bgInput, border: `1px solid ${t.border}`, color: t.text, cursor: "pointer", fontWeight: 700, fontSize: 15 }}>Report {postMenu.name.split(" ")[0]}</button>
            <button onClick={() => blockMember(postMenu.userId, postMenu.name)} style={{ width: "100%", textAlign: "left", padding: "13px 14px", borderRadius: 12, background: t.bgInput, border: `1px solid ${t.border}`, color: "#ff5a6a", cursor: "pointer", fontWeight: 700, fontSize: 15 }}>Block {postMenu.name.split(" ")[0]}</button>
          </>
        )}
      </Sheet>
      <Sheet open={sheet === "create"} onClose={() => setSheet(null)} title="New squad">
        <input value={nameDraft} onChange={(e) => setNameDraft(e.target.value)} placeholder="Squad name" maxLength={60} style={inputStyle(t)} data-testid="squad-name-input" />
        {err && <div style={{ color: "#ff5a6a", fontSize: 13, marginTop: 8 }}>{err}</div>}
        <PrimaryButton onClick={create} disabled={busy || !nameDraft.trim()} style={{ marginTop: 14 }}>{busy ? "Creating…" : "Create squad"}</PrimaryButton>
      </Sheet>
      <Sheet open={sheet === "join"} onClose={() => setSheet(null)} title="Join a squad">
        <input value={codeDraft} onChange={(e) => setCodeDraft(e.target.value.toUpperCase())} placeholder="Invite code" maxLength={12} style={{ ...inputStyle(t), letterSpacing: 3, fontWeight: 800, textAlign: "center" }} data-testid="squad-code-input" />
        {err && <div style={{ color: "#ff5a6a", fontSize: 13, marginTop: 8 }}>{err}</div>}
        <PrimaryButton onClick={join} disabled={busy || !codeDraft.trim()} style={{ marginTop: 14 }}>{busy ? "Joining…" : "Join"}</PrimaryButton>
      </Sheet>
      <Sheet open={sheet === "invite"} onClose={() => setSheet(null)} title="Invite to your squad">
        <div style={{ fontSize: 14, color: t.textMuted }}>Share this code with friends. They enter it under Squad → Join with code.</div>
        <div style={{ fontSize: 34, fontWeight: 800, letterSpacing: 6, textAlign: "center", margin: "16px 0", color: t.accent }}>{data?.active?.joinCode}</div>
        <PrimaryButton onClick={share}>Share invite</PrimaryButton>
      </Sheet>
    </div>
  );
}

function chip(t: any): React.CSSProperties {
  return { flex: "0 0 auto", padding: "8px 14px", borderRadius: 20, cursor: "pointer", border: `1.5px dashed ${t.borderStrong}`, background: "transparent", color: t.accent, fontWeight: 700, fontSize: 14 };
}
function Avatar({ t, name, url }: { t: any; name: string; url: string | null }) {
  return (
    <span style={{ width: 38, height: 38, borderRadius: 19, overflow: "hidden", flexShrink: 0, background: t.accentSoft, border: `1.5px solid ${t.accent}`, display: "grid", placeItems: "center", fontWeight: 800, color: t.accent }}>
      {url ? <img src={url} alt="" style={{ width: "100%", height: "100%", objectFit: "cover" }} /> : (name[0] || "?").toUpperCase()}
    </span>
  );
}
