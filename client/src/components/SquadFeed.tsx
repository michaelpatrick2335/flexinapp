import React, { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTheme } from "@/lib/ThemeProvider";
import { api } from "@/lib/v2";
import { Sheet } from "@/components/AppNav";

// One squad feed: workouts, PRs and goals sit in the same timeline as chat, and
// any post can be replied to. Only members of this squad can read or send. Every message from someone else can be reported, and members
// can be blocked (App Store guideline 1.2 for user-generated content).

export const CHAT_ICONS = ["💪", "🔥", "👏", "🏆", "⚡", "🙌", "😤", "❤️"];

interface Msg { id: number; userId: number; name: string; body: string; icon: string | null; avatarUrl: string | null; createdAt: string; isMe: boolean; replyTo?: string | null }
export interface Post { id: number; userId: number; name: string; type: string; text: string; createdAt: string; reactions: { icon: string; userId: number }[] }
type Row = { at: number; key: string; msg?: Msg; post?: Post };

const REACTIONS = ["💪", "🔥", "👏"];
const POST_LABEL: Record<string, string> = { pr: "PR", challenge_started: "Challenge", protein_goal: "Protein" };

function time(iso: string) {
  const d = new Date(iso);
  const today = new Date();
  const same = d.toDateString() === today.toDateString();
  return same ? d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) : d.toLocaleDateString([], { month: "short", day: "numeric" }) + " " + d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

export function SquadFeed({ groupId, myId, posts, avatars, toast, onReact, onPostMenu, onBlocked }: {
  groupId: number; myId?: number; posts: Post[]; avatars: Record<number, string | null>; toast: (m: string) => void;
  onReact: (postId: number, icon: string) => void; onPostMenu: (p: Post) => void; onBlocked: () => void;
}) {
  const t = useTheme();
  const { data, refetch } = useQuery<{ messages: Msg[] }>({
    queryKey: ["v2-chat", groupId],
    queryFn: () => api.get(`/api/squad/messages?groupId=${groupId}`),
    refetchInterval: 5000,
  });
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [menu, setMenu] = useState<Msg | null>(null);
  const [reporting, setReporting] = useState(false);
  const [replyTo, setReplyTo] = useState<Post | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const msgs = data?.messages || [];
  const rows: Row[] = [
    ...posts.map((post) => ({ at: new Date(post.createdAt).getTime(), key: `p${post.id}`, post })),
    ...msgs.map((msg) => ({ at: new Date(msg.createdAt).getTime(), key: `m${msg.id}`, msg })),
  ].sort((a, b) => a.at - b.at);
  // Newest is at the bottom. Scroll only the feed box (never the whole page), and
  // leave it alone if someone has scrolled up to read older posts.
  const listRef = useRef<HTMLDivElement>(null);
  const atBottom = useRef(true);
  const lastKey = rows[rows.length - 1]?.key;
  useEffect(() => { const el = listRef.current; if (el && atBottom.current) el.scrollTop = el.scrollHeight; }, [lastKey, rows.length]);

  async function send(payload: { body?: string; icon?: string }) {
    if (sending) return;
    setSending(true);
    try {
      await api.post("/api/squad/messages", { groupId, ...payload, ...(replyTo ? { replyToActivityId: replyTo.id } : {}) });
      if (payload.body) setDraft("");
      setReplyTo(null);
      atBottom.current = true;
      await refetch();
    } catch (e: any) { toast(e?.message || "Couldn't send"); } finally { setSending(false); }
  }
  async function del(m: Msg) {
    await api.del(`/api/squad/messages?groupId=${groupId}&id=${m.id}`).catch(() => {});
    setMenu(null); refetch();
  }
  async function report(m: Msg, reason: string) {
    try {
      await api.post("/api/squad/report", { messageId: m.id, reason });
      toast("Thanks. We'll review it. The message is hidden for you.");
    } catch (e: any) { toast(e?.message || "Couldn't report"); }
    setMenu(null); setReporting(false); refetch();
  }
  async function block(m: Msg) {
    try {
      await api.post("/api/squad/block", { userId: m.userId });
      toast(`Blocked ${m.name.split(" ")[0]}. You won't see their messages or posts.`);
    } catch (e: any) { toast(e?.message || "Couldn't block"); }
    setMenu(null); refetch(); onBlocked();
  }

  const menuBtn: React.CSSProperties = { width: "100%", textAlign: "left", padding: "13px 14px", marginBottom: 8, borderRadius: 12, background: t.bgInput, border: `1px solid ${t.border}`, color: t.text, cursor: "pointer", fontWeight: 700, fontSize: 15 };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 10, minWidth: 0, width: "100%" }}>
      <div
        ref={listRef}
        onScroll={(e) => { const el = e.currentTarget; atBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 60; }}
        style={{ background: t.bgElevated, border: `1px solid ${t.border}`, borderRadius: 14, padding: 12, minHeight: 160, maxHeight: "min(50vh, 440px)", overflowY: "auto", display: "flex", flexDirection: "column", gap: 12 }}
        data-testid="squad-feed"
      >
        {!rows.length && <div style={{ color: t.textMuted, fontSize: 14, lineHeight: 1.5, textAlign: "center", margin: "auto", padding: "0 10px" }}>Nothing here yet. Workouts, PRs and protein goals show up here, and you can all chat about them.</div>}
        {rows.map((row, i) => {
          if (row.post) {
            const a = row.post;
            const big = a.type === "pr" || a.type === "challenge_won";
            return (
              <div key={row.key} data-testid={`post-${a.id}`} style={{ flexShrink: 0, border: `1px solid ${big ? t.accent : t.border}`, background: t.accentSoft, borderRadius: 12, padding: "10px 12px" }}>
                <div style={{ display: "flex", gap: 10, alignItems: "center" }}>
                  <span style={{ width: 34, height: 34, borderRadius: 17, overflow: "hidden", flexShrink: 0, background: t.bgElevated, border: `1.5px solid ${t.accent}`, display: "grid", placeItems: "center", fontWeight: 800, color: t.accent }}>
                    {avatars[a.userId] ? <img src={avatars[a.userId]!} alt="" style={{ width: "100%", height: "100%", objectFit: "cover" }} /> : (a.name[0] || "?").toUpperCase()}
                  </span>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontSize: 15, lineHeight: 1.35, fontWeight: big ? 800 : 600 }}>
                      {POST_LABEL[a.type] && <span style={{ color: t.accent }}>{POST_LABEL[a.type]} · </span>}{a.type === "challenge_won" && "🏆 "}{a.text}
                    </div>
                    <div style={{ fontSize: 12, color: t.textMuted, marginTop: 1 }}>{time(a.createdAt)}</div>
                  </div>
                  {myId !== undefined && a.userId !== myId && (
                    <button aria-label="More" onClick={() => onPostMenu(a)} style={{ background: "transparent", border: "none", color: t.textMuted, fontSize: 20, cursor: "pointer", padding: "0 4px", alignSelf: "flex-start" }}>···</button>
                  )}
                </div>
                <div style={{ display: "flex", gap: 6, marginTop: 9 }}>
                  {REACTIONS.map((icon) => {
                    const n = a.reactions.filter((r) => r.icon === icon).length;
                    const mine = a.reactions.some((r) => r.icon === icon && r.userId === myId);
                    return (
                      <button key={icon} onClick={() => onReact(a.id, icon)} style={{ padding: "5px 9px", borderRadius: 10, cursor: "pointer", border: `1px solid ${mine ? t.accent : t.border}`, background: t.bgElevated, color: t.text, fontSize: 14 }}>
                        {icon}{n ? ` ${n}` : ""}
                      </button>
                    );
                  })}
                  <button data-testid={`reply-${a.id}`} onClick={() => { setReplyTo(a); inputRef.current?.focus({ preventScroll: false }); }} style={{ marginLeft: "auto", padding: "5px 12px", borderRadius: 10, cursor: "pointer", border: `1px solid ${t.accent}`, background: t.bgElevated, color: t.accent, fontWeight: 700, fontSize: 14 }}>Reply</button>
                </div>
              </div>
            );
          }
          const m = row.msg!;
          const showName = !m.isMe && rows[i - 1]?.msg?.userId !== m.userId;
          const iconOnly = !!m.icon && !m.body;
          return (
            <div key={row.key} style={{ flexShrink: 0, display: "flex", flexDirection: "column", alignItems: m.isMe ? "flex-end" : "flex-start" }}>
              {showName && <div style={{ fontSize: 12, color: t.textMuted, margin: "0 0 3px 6px", fontWeight: 700 }}>{m.name.split(" ")[0]}</div>}
              {m.replyTo && (
                <div style={{ maxWidth: "80%", fontSize: 12, lineHeight: 1.35, color: t.textMuted, borderLeft: `2px solid ${t.accent}`, padding: "1px 0 1px 8px", margin: "0 4px 4px" }}>{m.replyTo}</div>
              )}
              <button
                onClick={() => setMenu(m)}
                data-testid={`chat-msg-${m.id}`}
                style={{
                  maxWidth: "80%", textAlign: "left", cursor: "pointer", font: "inherit", wordBreak: "break-word", whiteSpace: "pre-wrap",
                  padding: iconOnly ? "2px 6px" : "9px 13px", borderRadius: 16,
                  background: iconOnly ? "transparent" : m.isMe ? t.accent : t.bgInput,
                  color: m.isMe && !iconOnly ? t.accentText : t.text,
                  border: iconOnly ? "none" : `1px solid ${m.isMe ? t.accent : t.border}`,
                  fontSize: iconOnly ? 34 : 15, lineHeight: iconOnly ? 1.1 : 1.35,
                }}
              >
                {m.icon && m.body ? `${m.icon} ` : m.icon}{m.body}
              </button>
              <div style={{ fontSize: 11, color: t.textDim, margin: "2px 6px 0" }}>{time(m.createdAt)}</div>
            </div>
          );
        })}
      </div>

      <div style={{ display: "grid", gridTemplateColumns: "repeat(8, minmax(0, 1fr))", gap: 5 }}>
        {CHAT_ICONS.map((ic) => (
          <button key={ic} onClick={() => send({ icon: ic })} disabled={sending} data-testid={`chat-icon-${ic}`} style={{ minWidth: 0, height: 40, padding: 0, borderRadius: 12, border: `1px solid ${t.border}`, background: t.bgInput, fontSize: 20, cursor: "pointer" }}>{ic}</button>
        ))}
      </div>
      {replyTo && (
        <div data-testid="replying" style={{ display: "flex", alignItems: "center", gap: 8, borderLeft: `3px solid ${t.accent}`, background: t.accentSoft, borderRadius: 8, padding: "7px 6px 7px 10px" }}>
          <div style={{ flex: 1, minWidth: 0, fontSize: 13, color: t.textMuted, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>Replying to: <span style={{ color: t.text, fontWeight: 700 }}>{replyTo.text}</span></div>
          <button aria-label="Cancel reply" onClick={() => setReplyTo(null)} style={{ background: "transparent", border: "none", color: t.textMuted, fontSize: 20, lineHeight: 1, cursor: "pointer", padding: "2px 6px" }}>×</button>
        </div>
      )}
      <div style={{ display: "flex", gap: 8 }}>
        <input
          ref={inputRef}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter" && draft.trim()) send({ body: draft.trim() }); }}
          placeholder={replyTo ? "Write a reply" : "Message your squad"}
          maxLength={500}
          data-testid="chat-input"
          style={{ flex: 1, padding: "12px 14px", borderRadius: 12, border: `1px solid ${t.border}`, background: t.bgInput, color: t.text, fontSize: 16, outline: "none", minWidth: 0 }}
        />
        <button onClick={() => draft.trim() && send({ body: draft.trim() })} disabled={sending || !draft.trim()} data-testid="chat-send" style={{ padding: "0 18px", borderRadius: 12, border: "none", background: t.accent, color: t.accentText, fontWeight: 800, cursor: "pointer", opacity: draft.trim() ? 1 : 0.5 }}>Send</button>
      </div>

      <div style={{ fontSize: 12, color: t.textDim, textAlign: "center" }}>Only your squad sees this. Keep it respectful. Tap a message to report it or block someone.</div>

      <Sheet open={!!menu} onClose={() => { setMenu(null); setReporting(false); }} title={menu?.isMe ? "Your message" : menu ? `Message from ${menu.name.split(" ")[0]}` : ""}>
        {menu && (menu.isMe ? (
          <button onClick={() => del(menu)} style={{ ...menuBtn, color: "#ff5a6a" }}>Delete message</button>
        ) : reporting ? (
          <>
            <div style={{ fontSize: 14, color: t.textMuted, marginBottom: 10 }}>Why are you reporting this?</div>
            {["Harassment or bullying", "Hate speech", "Sexual content", "Spam", "Something else"].map((r) => (
              <button key={r} onClick={() => report(menu, r)} style={menuBtn}>{r}</button>
            ))}
          </>
        ) : (
          <>
            <button onClick={() => setReporting(true)} data-testid="chat-report" style={menuBtn}>Report message</button>
            <button onClick={() => block(menu)} data-testid="chat-block" style={{ ...menuBtn, color: "#ff5a6a" }}>Block {menu.name.split(" ")[0]}</button>
          </>
        ))}
      </Sheet>
    </div>
  );
}
