import React, { useEffect, useRef, useState } from "react";
import { useTheme } from "@/lib/ThemeProvider";
import type { Theme } from "@/lib/theme";
import { api } from "@/lib/v2";
import { queryClient } from "@/lib/queryClient";
import { tap } from "@/lib/haptics";
import { Sheet } from "@/components/AppNav";
import { REACTIONS, ago, headline, markStorySeen, reactTo, storySeen, type Member, type Post, type SquadPayload } from "@/lib/squad";

// Social building blocks shared by Home and Squad: avatars with story rings,
// the story row + viewer, squad posts (double-tap to react), and pull to refresh.

const ringFill = (t: Theme) => `linear-gradient(45deg, ${t.accent}, ${t.name === "pink" ? "#b44dff" : "#4fd2ff"})`;
/** Rounded-square corner, same shape as the + button in the bottom bar. */
const corner = (size: number) => Math.round(size * 0.32);
const LABEL: Record<string, string> = { pr: "New PR", challenge_started: "Challenge", challenge_won: "Challenge won", protein_goal: "Protein goal", weight_loss: "Progress", week_milestone: "Milestone" };

export function Avatar({ name, url, size = 38, ring }: { name: string; url?: string | null; size?: number; ring?: "new" | "seen" }) {
  const t = useTheme();
  const face = (
    <span style={{ width: size, height: size, borderRadius: corner(size), overflow: "hidden", flexShrink: 0, background: `linear-gradient(${t.accentSoft}, ${t.accentSoft}), ${t.bg}`, display: "grid", placeItems: "center", fontWeight: 800, fontSize: size * 0.42, color: t.name === "pink" ? t.accent : t.text }}>
      {url ? <img src={url} alt="" draggable={false} style={{ width: "100%", height: "100%", objectFit: "cover" }} /> : (name[0] || "?").toUpperCase()}
    </span>
  );
  if (!ring) return face;
  return (
    <span style={{ display: "grid", padding: ring === "new" ? 2.5 : 1.5, margin: ring === "new" ? 0 : 1, borderRadius: corner(size) + (ring === "new" ? 5 : 4), background: ring === "new" ? ringFill(t) : t.border, flexShrink: 0 }}>
      <span style={{ display: "grid", padding: 2.5, borderRadius: corner(size) + 2.5, background: t.bg }}>{face}</span>
    </span>
  );
}

// ── Stories: each member's posts from the last 24 hours ──
type Person = Pick<Member, "id" | "name" | "avatarUrl"> & { isMe?: boolean; groupId?: number };
type Story = { member: Person; posts: Post[]; unseen: boolean };
const sid = (p: Post) => p.storyId ?? p.id;

export function StoryRow({ squad, myName, myPic, onLog, onOpenSquad, onReply }: {
  squad?: SquadPayload; myName: string; myPic?: string | null; onLog: () => void; onOpenSquad: (groupId?: number) => void; onReply: (p: Post) => void;
}) {
  const t = useTheme();
  const [openAt, setOpenAt] = useState<null | Story[]>(null);
  const [, redraw] = useState(0);
  const seen = storySeen();
  const since = Date.now() - 86400_000;
  // Everyone from all your squads, each person once.
  const stories: Story[] = ([...(squad?.members || []), ...(squad?.people || [])] as Person[])
    .filter((m) => !squad?.blocked?.includes(m.id))
    .map((member) => {
      const posts = (squad?.stories || []).filter((p) => p.userId === member.id && Date.parse(p.createdAt) > since).sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
      return { member, posts, unseen: posts.some((p) => sid(p) > (seen[member.id] || 0)) };
    });
  const mine = stories.find((s) => s.member.isMe);
  const others = stories.filter((s) => !s.member.isMe).sort((a, b) => Number(b.unseen) - Number(a.unseen) || Number(!!b.posts.length) - Number(!!a.posts.length));
  const play = (s: Story) => {
    tap();
    const queue = s.member.isMe ? [s] : others.filter((o) => o.posts.length);
    setOpenAt(queue.slice(queue.indexOf(s)));
  };
  const item: React.CSSProperties = { flex: "0 0 auto", width: 76, padding: 0, background: "transparent", border: "none", color: t.text, cursor: "pointer", display: "flex", flexDirection: "column", alignItems: "center", gap: 5, font: "inherit" };
  const name: React.CSSProperties = { fontSize: 12, maxWidth: 74, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" };

  return (
    <>
      <div data-testid="story-row" className="no-bar" style={{ display: "flex", gap: 8, overflowX: "auto", margin: "0 -14px", padding: "8px 12px 12px" }}>
        <div style={{ position: "relative", flex: "0 0 auto" }}>
          <button data-testid="story-me" aria-label={mine?.posts.length ? "Your story" : "Log a workout"} onClick={() => (mine?.posts.length ? play(mine) : onLog())} style={item}>
            <Avatar name={myName || "F"} url={myPic} size={62} ring={mine?.unseen ? "new" : "seen"} />
            <span style={{ ...name, color: t.textMuted }}>You</span>
          </button>
          <button aria-label="Quick log" onClick={onLog} style={{ position: "absolute", right: 1, top: 45, width: 24, height: 24, padding: 0, borderRadius: 9, border: `2.5px solid ${t.bg}`, background: t.accent, color: t.accentText, display: "grid", placeItems: "center", cursor: "pointer" }}>
            <svg width="11" height="11" viewBox="0 0 24 24"><path d="M12 4v16M4 12h16" stroke="currentColor" strokeWidth="4" strokeLinecap="round" /></svg>
          </button>
        </div>
        {others.map((s) => (
          <button key={s.member.id} data-testid={`story-${s.member.id}`} onClick={() => (s.posts.length ? play(s) : onOpenSquad(s.member.groupId))} style={item}>
            <Avatar name={s.member.name} url={s.member.avatarUrl} size={62} ring={s.unseen ? "new" : "seen"} />
            <span style={{ ...name, color: s.unseen ? t.text : t.textMuted }}>{s.member.name.split(" ")[0]}</span>
          </button>
        ))}
        {squad && (
          <button data-testid="story-invite" onClick={() => onOpenSquad()} style={item}>
            <span style={{ width: 68, height: 68, margin: 1, borderRadius: 23, background: t.bgElevated, display: "grid", placeItems: "center", color: t.textMuted, fontSize: 28, fontWeight: 300, lineHeight: 1 }}>+</span>
            <span style={{ ...name, color: t.textMuted }}>{squad.active ? "Invite" : "Add squad"}</span>
          </button>
        )}
      </div>
      {openAt && <StoryViewer stories={openAt} myId={mine?.member.id} onClose={() => { setOpenAt(null); redraw((n) => n + 1); }} onReply={onReply} />}
    </>
  );
}

function StoryViewer({ stories, myId, onClose, onReply }: { stories: Story[]; myId?: number; onClose: () => void; onReply: (p: Post) => void }) {
  const t = useTheme();
  const [at, setAt] = useState({ s: 0, p: 0 });
  const [paused, setPaused] = useState(false);
  const [sent, setSent] = useState<string | null>(null);
  const down = useRef<null | { x: number; y: number; at: number }>(null);
  const story = stories[at.s];
  const post = story.posts[at.p];

  useEffect(() => { markStorySeen(post.userId, sid(post)); setSent(null); }, [post.id]);
  useEffect(() => {
    const y = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { document.body.style.overflow = y; };
  }, []);

  const go = (d: 1 | -1) => {
    if (d === 1) {
      if (at.p + 1 < story.posts.length) setAt({ s: at.s, p: at.p + 1 });
      else if (at.s + 1 < stories.length) setAt({ s: at.s + 1, p: 0 });
      else onClose();
    } else if (at.p > 0) setAt({ s: at.s, p: at.p - 1 });
    else if (at.s > 0) setAt({ s: at.s - 1, p: stories[at.s - 1].posts.length - 1 });
  };

  return (
    <div data-testid="story-viewer" className="flx-story" style={{ position: "fixed", inset: 0, zIndex: 95, color: "#fff", background: t.name === "pink" ? "linear-gradient(160deg, #d92d6f, #6d1fa8)" : "linear-gradient(160deg, #1849c4, #050b22 75%)", display: "flex", flexDirection: "column", padding: "max(env(safe-area-inset-top), 12px) 12px max(env(safe-area-inset-bottom), 18px)" }}>
      <div style={{ display: "flex", gap: 4 }}>
        {story.posts.map((p, i) => (
          <span key={p.id} style={{ flex: 1, height: 3, borderRadius: 2, background: "rgba(255,255,255,0.35)", overflow: "hidden" }}>
            {i < at.p && <span style={{ display: "block", height: "100%", background: "#fff" }} />}
            {i === at.p && <span key={p.id} className="flx-story-bar" onAnimationEnd={() => go(1)} style={{ animationPlayState: paused ? "paused" : "running" }} />}
          </span>
        ))}
      </div>
      <div style={{ display: "flex", alignItems: "center", gap: 10, padding: "12px 2px" }}>
        <Avatar name={story.member.name} url={story.member.avatarUrl} size={34} />
        <span style={{ fontWeight: 700, fontSize: 15 }}>{story.member.isMe ? "You" : story.member.name.split(" ")[0]}</span>
        <span style={{ fontSize: 14, opacity: 0.8 }}>{ago(post.createdAt)}</span>
        <button aria-label="Close story" onClick={onClose} style={{ marginLeft: "auto", width: 44, height: 44, background: "transparent", border: "none", color: "#fff", fontSize: 30, lineHeight: 1, cursor: "pointer" }}>×</button>
      </div>
      <div
        data-testid="story-body"
        onPointerDown={(e) => { down.current = { x: e.clientX, y: e.clientY, at: Date.now() }; setPaused(true); }}
        onPointerCancel={() => { down.current = null; setPaused(false); }}
        onPointerUp={(e) => {
          const d = down.current; down.current = null; setPaused(false);
          if (!d) return;
          if (e.clientY - d.y > 80) return onClose();
          if (Date.now() - d.at < 300 && Math.abs(e.clientX - d.x) < 30) go(e.clientX < window.innerWidth / 3 ? -1 : 1);
        }}
        style={{ flex: 1, display: "flex", flexDirection: "column", justifyContent: "center", alignItems: "center", textAlign: "center", gap: 14, padding: "0 18px", touchAction: "none", userSelect: "none", cursor: "pointer" }}
      >
        {LABEL[post.type] && <div style={{ fontSize: 14, fontWeight: 700, padding: "6px 14px", borderRadius: 20, background: "rgba(255,255,255,0.2)" }}>{LABEL[post.type]}</div>}
        <div style={{ fontSize: 36, fontWeight: 800, lineHeight: 1.15, letterSpacing: -0.8, maxWidth: 420, overflowWrap: "anywhere" }}>{headline(post)}</div>
      </div>
      {post.userId !== myId ? (
        <div style={{ display: "flex", gap: 8, alignItems: "center", maxWidth: 456, width: "100%", margin: "0 auto" }}>
          <button data-testid="story-reply" onClick={() => { onClose(); onReply(post); }} style={{ flex: 1, height: 46, borderRadius: 23, border: "1.5px solid rgba(255,255,255,0.6)", background: "transparent", color: "#fff", textAlign: "left", padding: "0 18px", fontSize: 15, cursor: "pointer" }}>Reply…</button>
          {REACTIONS.map((icon) => (
            <button key={icon} aria-label={`React ${icon}`} data-testid={`story-react-${icon}`} disabled={!!sent}
              onClick={() => { setSent(icon); if (!post.reactions.some((r) => r.icon === icon && r.userId === myId)) reactTo(post.id, icon, post.groupId); else tap(); }}
              className={sent === icon ? "flx-pop-in" : undefined}
              style={{ width: 46, height: 46, padding: 0, borderRadius: 23, border: "none", background: sent === icon ? "rgba(255,255,255,0.28)" : "transparent", fontSize: 26, cursor: "pointer" }}>{icon}</button>
          ))}
        </div>
      ) : <div style={{ textAlign: "center", fontSize: 14, opacity: 0.85, height: 46, display: "grid", placeItems: "center" }}>{post.reactions.length ? `${post.reactions.map((r) => r.icon).join(" ")}` : "Shared with your squad"}</div>}
    </div>
  );
}

// ── Home: what's new in the squad you have open ──
export function SquadCard({ squad, onOpen }: { squad?: SquadPayload; onOpen: () => void }) {
  const t = useTheme();
  if (!squad) return null;
  const me = squad.members.find((m) => m.isMe)?.id;
  const rows = [
    ...squad.activity.map((p) => ({ key: `p${p.id}`, userId: p.userId, name: p.name, at: p.createdAt, text: headline(p) })),
    ...(squad.latestMessages || []).map((m) => ({ key: `m${m.id}`, userId: m.userId, name: m.name, at: m.createdAt, text: m.photo ? `Shared a photo${m.body ? `: ${m.body}` : ""}` : [m.icon, m.body].filter(Boolean).join(" ") })),
  ].sort((a, b) => Date.parse(b.at) - Date.parse(a.at)).slice(0, 3);
  return (
    <button data-testid="squad-card" onClick={onOpen} style={{ display: "block", width: "100%", textAlign: "left", font: "inherit", color: t.text, cursor: "pointer", background: t.bgElevated, border: "none", borderRadius: 16, padding: "12px 14px", margin: "2px 0 14px" }}>
      <span style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: rows.length ? 6 : 2 }}>
        <span style={{ flex: 1, minWidth: 0, fontSize: 15, fontWeight: 800, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{squad.active?.name || "Squad activity"}</span>
        <svg aria-hidden width="16" height="16" viewBox="0 0 24 24" fill="none" stroke={t.textMuted} strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><path d="M9 5l7 7-7 7" /></svg>
      </span>
      {rows.map((r) => (
        <span key={r.key} style={{ display: "flex", alignItems: "center", gap: 9, padding: "5px 0" }}>
          <Avatar name={r.name} url={squad.members.find((m) => m.id === r.userId)?.avatarUrl} size={28} />
          <span style={{ flex: 1, minWidth: 0, fontSize: 14, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
            <b>{r.userId === me ? "You" : r.name.split(" ")[0]}</b> {r.text}
          </span>
          <span style={{ fontSize: 12, color: t.textMuted, flexShrink: 0 }}>{ago(r.at)}</span>
        </span>
      ))}
      {!rows.length && <span style={{ fontSize: 14, color: t.textMuted, lineHeight: 1.45 }}>{squad.active ? "Nothing yet. Log a workout and it shows up here." : "Start a squad and your friends' workouts show up here."}</span>}
    </button>
  );
}

// ── Squad post ──
export function PostCard({ post, members, compact, onReply, onMenu }: { post: Post; members: Member[]; compact?: boolean; onReply: () => void; onMenu: () => void }) {
  const t = useTheme();
  const [pop, setPop] = useState(0);
  const last = useRef(0);
  const me = members.find((m) => m.isMe)?.id;
  const big = post.type === "pr" || post.type === "challenge_won";
  const mine = (icon: string) => post.reactions.some((r) => r.icon === icon && r.userId === me);
  const who = Array.from(new Set(post.reactions.map((r) => r.userId))).map((id) => (id === me ? "you" : members.find((m) => m.id === id)?.name.split(" ")[0])).filter(Boolean) as string[];
  const doubleTap = () => {
    const now = Date.now();
    if (now - last.current < 320) {
      last.current = 0;
      setPop((n) => n + 1);
      // Double-tap only ever adds a reaction, never removes one.
      if (!mine("💪")) reactTo(post.id, "💪"); else tap();
    } else last.current = now;
  };
  return (
    <article data-testid={`post-${post.id}`} style={{ flexShrink: 0 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 10, padding: "10px 14px" }}>
        <Avatar name={post.name} url={members.find((m) => m.id === post.userId)?.avatarUrl} size={34} />
        <span style={{ fontWeight: 700, fontSize: 15, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{post.userId === me ? "You" : post.name.split(" ")[0]}</span>
        <span style={{ fontSize: 13, color: t.textMuted }}>{ago(post.createdAt)}</span>
        {me !== undefined && post.userId !== me && (
          <button aria-label="More" onClick={onMenu} style={{ marginLeft: "auto", width: 40, height: 34, background: "transparent", border: "none", color: t.text, fontSize: 20, lineHeight: 1, cursor: "pointer" }}>···</button>
        )}
      </div>
      <div
        data-testid={`post-tile-${post.id}`}
        onClick={doubleTap}
        style={{ position: "relative", overflow: "hidden", minHeight: compact ? 84 : 190, padding: compact ? "18px 20px" : "28px 24px", display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 8, textAlign: "center", userSelect: "none", WebkitUserSelect: "none",
          background: big ? `linear-gradient(135deg, ${t.gradientFrom}, ${t.gradientTo})` : t.accentSoft, color: big ? t.accentText : t.text }}
      >
        {LABEL[post.type] && <div style={{ fontSize: 13, fontWeight: 700, color: big ? t.accentText : t.textMuted }}>{LABEL[post.type]}</div>}
        <div style={{ fontSize: compact ? 19 : 27, fontWeight: 800, lineHeight: 1.2, letterSpacing: -0.4, overflowWrap: "anywhere" }}>{headline(post)}</div>
        {pop > 0 && <span key={pop} className="flx-pop" aria-hidden>💪</span>}
      </div>
      <div style={{ display: "flex", alignItems: "center", gap: 2, padding: "5px 8px 0" }}>
        {REACTIONS.map((icon) => {
          const n = post.reactions.filter((r) => r.icon === icon).length;
          const on = mine(icon);
          return (
            <button key={icon} aria-pressed={on} aria-label={`React ${icon}`} onClick={() => reactTo(post.id, icon)} style={{ height: 38, minWidth: 40, padding: "0 7px", borderRadius: 19, border: "none", cursor: "pointer", background: on ? t.accentSoft : "transparent", color: t.text, fontSize: 21, display: "inline-flex", alignItems: "center", gap: 5 }}>
              <span key={String(on)} className={on ? "flx-pop-in" : undefined}>{icon}</span>{n > 0 && <span style={{ fontSize: 14, fontWeight: 700 }}>{n}</span>}
            </button>
          );
        })}
        <button aria-label="Reply" data-testid={`reply-${post.id}`} onClick={onReply} style={{ marginLeft: "auto", height: 38, padding: "0 8px", border: "none", background: "transparent", color: t.text, cursor: "pointer", display: "inline-flex", alignItems: "center", gap: 7, fontSize: 14, fontWeight: 700 }}>
          <ChatIcon color={t.text} size={23} /> Reply
        </button>
      </div>
      <div style={{ fontSize: 13, padding: "2px 14px 12px", color: t.textMuted, minHeight: 18 }}>
        {who.length ? <>Reacted: <span style={{ color: t.text, fontWeight: 700 }}>{who.slice(0, 2).join(", ")}</span>{who.length > 2 ? ` and ${who.length - 2} more` : ""}</> : "Double-tap to react"}
      </div>
    </article>
  );
}

/** Report / block for the person behind a post (App Store guideline 1.2). */
export function PostMenu({ post, onClose, toast }: { post: { userId: number; name: string } | null; onClose: () => void; toast: (m: string) => void }) {
  const t = useTheme();
  const first = post?.name.split(" ")[0];
  const btn: React.CSSProperties = { width: "100%", textAlign: "left", padding: "13px 14px", marginBottom: 8, borderRadius: 12, background: t.bgInput, border: "none", color: t.text, cursor: "pointer", fontWeight: 700, fontSize: 15 };
  const run = async (path: string, body: object, ok: string) => {
    try { await api.post(path, body); toast(ok); } catch (e: any) { toast(e.message); }
    onClose();
    queryClient.invalidateQueries({ queryKey: ["v2-squad"] });
    queryClient.invalidateQueries({ queryKey: ["v2-chat"] });
  };
  return (
    <Sheet open={!!post} onClose={onClose} title={post?.name || ""}>
      {post && (
        <>
          <button onClick={() => run("/api/squad/report", { userId: post.userId, reason: "Reported from squad feed" }, "Thanks. We'll review it.")} style={btn}>Report {first}</button>
          <button onClick={() => run("/api/squad/block", { userId: post.userId }, `Blocked ${first}`)} style={{ ...btn, color: "#ff5a6a" }}>Block {first}</button>
        </>
      )}
    </Sheet>
  );
}

export function ChatIcon({ color, size = 25 }: { color: string; size?: number }) {
  return (
    <svg aria-hidden width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d="M12 3.5c5 0 9 3.5 9 8s-4 8-9 8c-1.2 0-2.4-.2-3.5-.6L4 20.5l1.2-3.6C3.8 15.5 3 13.6 3 11.500c0-4.500 4-8 9-8z" />
    </svg>
  );
}

// ── Pull down from the top to refresh ──
export function PullToRefresh({ onRefresh }: { onRefresh: () => Promise<unknown> }) {
  const t = useTheme();
  const [pull, setPull] = useState(0);
  const [busy, setBusy] = useState(false);
  const cb = useRef(onRefresh);
  cb.current = onRefresh;
  useEffect(() => {
    let y0: number | null = null, dist = 0, running = false;
    const start = (e: TouchEvent) => {
      const el = e.target as Element;
      // Not from inside sheets, stories or the squad feed's own scroll area.
      y0 = !running && window.scrollY <= 0 && !el.closest("[data-no-pull]") ? e.touches[0].clientY : null;
      dist = 0;
    };
    const move = (e: TouchEvent) => {
      if (y0 === null) return;
      if (window.scrollY > 0) { y0 = null; setPull(0); return; }
      dist = Math.max(0, Math.min(90, (e.touches[0].clientY - y0) * 0.45));
      setPull(dist);
    };
    const end = async () => {
      if (y0 === null) return;
      y0 = null;
      if (dist < 55) return setPull(0);
      running = true; setBusy(true); setPull(55); tap();
      await Promise.all([cb.current().catch(() => {}), new Promise((r) => setTimeout(r, 500))]);
      running = false; setBusy(false); setPull(0);
    };
    window.addEventListener("touchstart", start, { passive: true });
    window.addEventListener("touchmove", move, { passive: true });
    window.addEventListener("touchend", end);
    window.addEventListener("touchcancel", end);
    return () => { window.removeEventListener("touchstart", start); window.removeEventListener("touchmove", move); window.removeEventListener("touchend", end); window.removeEventListener("touchcancel", end); };
  }, []);
  return (
    <div aria-hidden={!busy} data-testid="pull-spinner" style={{ height: pull, overflow: "hidden", display: "grid", placeItems: "center", transition: pull === 0 || busy ? "height 0.2s ease" : "none" }}>
      <span className={busy ? "flx-spin" : undefined} style={{ width: 24, height: 24, borderRadius: 12, border: `2.5px solid ${t.border}`, borderTopColor: t.accent, transform: busy ? undefined : `rotate(${pull * 5}deg)` }} />
    </div>
  );
}
