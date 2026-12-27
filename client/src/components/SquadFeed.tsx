import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTheme } from "@/lib/ThemeProvider";
import { api, compressImage } from "@/lib/v2";
import { CameraIcon } from "@/components/AppNav";
import { Sheet } from "@/components/AppNav";
import { PostCard } from "@/components/Social";
import type { Member, Post } from "@/lib/squad";

// One squad feed: workouts, PRs and goals sit in the same timeline as chat, and
// any post can be replied to. Only members of this squad can read or send. Every message from someone else can be reported, and members
// can be blocked (App Store guideline 1.2 for user-generated content).

const FEED_START = 5;
export const CHAT_ICONS = ["💪", "🔥", "👏", "🏆", "⚡", "🙌", "😤", "❤️"];

interface Msg { id: number; userId: number; name: string; body: string; icon: string | null; avatarUrl: string | null; createdAt: string; isMe: boolean; replyTo?: string | null; photo?: { w: number; h: number } | null }
type Row = { at: number; key: string; msg?: Msg; post?: Post };

function time(iso: string) {
  const d = new Date(iso);
  const today = new Date();
  const same = d.toDateString() === today.toDateString();
  return same ? d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) : d.toLocaleDateString([], { month: "short", day: "numeric" }) + " " + d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

/** Photo inside a chat message. Loaded one at a time, only when it scrolls into view. */
function usePhoto(id: number, enabled = true) {
  return useQuery<{ image: string }>({ queryKey: ["chat-photo", id], queryFn: () => api.get(`/api/squad/photo?id=${id}`), enabled, staleTime: Infinity, retry: 1 });
}
function ChatPhoto({ m, onOpen }: { m: Msg; onOpen: () => void }) {
  const t = useTheme();
  const box = useRef<HTMLButtonElement>(null);
  const [near, setNear] = useState(false);
  const { data, isError } = usePhoto(m.id, near);
  useEffect(() => {
    const io = new IntersectionObserver((e) => { if (e.some((x) => x.isIntersecting)) { setNear(true); io.disconnect(); } }, { rootMargin: "300px" });
    if (box.current) io.observe(box.current);
    return () => io.disconnect();
  }, []);
  const ratio = Math.min(1.8, Math.max(0.7, m.photo!.w / m.photo!.h));
  return (
    <button ref={box} onClick={onOpen} aria-label={`Photo from ${m.isMe ? "you" : m.name.split(" ")[0]}`} data-testid={`chat-photo-${m.id}`}
      style={{ width: "min(68%, 250px)", aspectRatio: String(ratio), padding: 0, borderRadius: 18, overflow: "hidden", border: "none", background: t.bgElevated, color: t.textMuted, fontSize: 13, cursor: "pointer", display: "grid", placeItems: "center" }}>
      {data ? <img src={data.image} alt="" draggable={false} style={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }} /> : isError ? "Couldn't load photo" : null}
    </button>
  );
}
function PhotoViewer({ m, onClose, onMenu }: { m: Msg; onClose: () => void; onMenu: () => void }) {
  const { data } = usePhoto(m.id);
  const b: React.CSSProperties = { width: 48, height: 48, padding: 0, background: "transparent", border: "none", color: "#fff", fontSize: 30, lineHeight: 1, cursor: "pointer" };
  return (
    <div data-testid="photo-viewer" data-no-pull className="flx-story" style={{ position: "fixed", inset: 0, zIndex: 95, background: "#000", color: "#fff", display: "flex", flexDirection: "column", padding: "max(env(safe-area-inset-top), 8px) 0 max(env(safe-area-inset-bottom), 14px)" }}>
      <div style={{ display: "flex", alignItems: "center", padding: "0 6px 6px 16px" }}>
        <span style={{ flex: 1, fontWeight: 700, fontSize: 15 }}>{m.isMe ? "You" : m.name.split(" ")[0]}</span>
        <button aria-label="Photo options" data-testid="photo-menu" onClick={onMenu} style={{ ...b, fontSize: 22 }}>···</button>
        <button aria-label="Close photo" onClick={onClose} style={b}>×</button>
      </div>
      <div onClick={onClose} style={{ flex: 1, minHeight: 0, display: "grid", placeItems: "center" }}>
        {data && <img src={data.image} alt="" style={{ width: "100%", height: "100%", objectFit: "contain", minHeight: 0 }} />}
      </div>
      {m.body && <div style={{ padding: "12px 18px 0", fontSize: 15, lineHeight: 1.4, maxHeight: "25vh", overflowY: "auto", overflowWrap: "anywhere" }}>{m.body}</div>}
    </div>
  );
}
const imageSize = (src: string) => new Promise<{ w: number; h: number }>((ok, no) => { const i = new Image(); i.onload = () => ok({ w: i.naturalWidth, h: i.naturalHeight }); i.onerror = no; i.src = src; });

export function SquadFeed({ groupId, posts, members, initialReply, toast, onPostMenu, onBlocked }: {
  groupId: number; posts: Post[]; members: Member[]; initialReply?: Post | null; toast: (m: string) => void;
  onPostMenu: (p: Post) => void; onBlocked: () => void;
}) {
  const t = useTheme();
  const { data, refetch } = useQuery<{ messages: Msg[] }>({
    queryKey: ["v2-chat", groupId],
    queryFn: () => api.get(`/api/squad/messages?groupId=${groupId}`),
    refetchInterval: 5000,
    refetchOnMount: "always",
  });
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [menu, setMenu] = useState<Msg | null>(null);
  const [reporting, setReporting] = useState(false);
  const [replyTo, setReplyTo] = useState<Post | null>(initialReply || null);
  const inputRef = useRef<HTMLInputElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const [photo, setPhoto] = useState<{ image: string; width: number; height: number } | null>(null);
  const [viewing, setViewing] = useState<Msg | null>(null);
  // Came here from a "Reply" on Home: go straight to typing.
  useEffect(() => { if (initialReply) inputRef.current?.focus(); }, []);
  const msgs = data?.messages || [];
  const rows: Row[] = [
    ...posts.map((post) => ({ at: new Date(post.createdAt).getTime(), key: `p${post.id}`, post })),
    ...msgs.map((msg) => ({ at: new Date(msg.createdAt).getTime(), key: `m${msg.id}`, msg })),
  ].sort((a, b) => b.at - a.at);
  // The feed is part of the page, so one swipe scrolls everything. Older items
  // sit behind a button, which keeps the PR challenge a short scroll away.
  const [limit, setLimit] = useState(FEED_START);
  const listRef = useRef<HTMLDivElement>(null);
  // Newest is at the top. If someone has scrolled past it, hold what they are
  // reading in place when new items arrive instead of pushing it down.
  const held = useRef<null | { el: Element; top: number; lastKey?: string }>(null);
  const keep = held.current ? rows.findIndex((r) => r.key === held.current!.lastKey) + 1 : 0;
  const shown = rows.slice(0, Math.max(limit, keep));
  const lastKey = shown[shown.length - 1]?.key;
  const note = () => {
    const list = listRef.current;
    if (!list || list.getBoundingClientRect().top > 0) { held.current = null; return; }
    const el = Array.from(list.children).find((c) => c.getBoundingClientRect().bottom > 70) || list.nextElementSibling;
    held.current = el ? { el, top: el.getBoundingClientRect().top, lastKey } : null;
  };
  const noteRef = useRef(note);
  noteRef.current = note;
  useEffect(() => {
    const on = () => noteRef.current();
    window.addEventListener("scroll", on, { passive: true });
    return () => window.removeEventListener("scroll", on);
  }, []);
  const firstKey = rows[0]?.key;
  useLayoutEffect(() => {
    const h = held.current;
    if (h?.el.isConnected) {
      const by = h.el.getBoundingClientRect().top - h.top;
      if (Math.abs(by) > 1) window.scrollBy({ top: by, behavior: "instant" as ScrollBehavior });
    }
    note();
  }, [firstKey, rows.length]);

  async function pickPhoto(f?: File) {
    if (!f) return;
    try {
      // Saved as a fresh, smaller copy, which also drops location data from the original.
      const image = await compressImage(f, 1280, 0.78);
      const { w, h } = await imageSize(image);
      setPhoto({ image, width: w, height: h });
    } catch (e: any) { toast(e?.message || "Couldn't open that photo"); }
  }
  const canSend = !!draft.trim() || !!photo;
  const submit = () => { if (canSend) send({ body: draft.trim(), ...(photo || {}) }); };

  async function send(payload: { body?: string; icon?: string; image?: string; width?: number; height?: number }) {
    if (sending) return;
    setSending(true);
    try {
      await api.post("/api/squad/messages", { groupId, ...payload, ...(replyTo ? { replyToActivityId: replyTo.id } : {}) });
      if (payload.body) setDraft("");
      if (payload.image) setPhoto(null);
      setReplyTo(null);
      held.current = null;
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
      toast(m.photo ? "Thanks. We'll review it. The photo is now hidden." : "Thanks. We'll review it. The message is hidden for you.");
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

  const menuBtn: React.CSSProperties = { width: "100%", textAlign: "left", padding: "13px 14px", marginBottom: 8, borderRadius: 12, background: t.bgInput, border: "none", color: t.text, cursor: "pointer", fontWeight: 700, fontSize: 15 };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 10, minWidth: 0, width: "100%" }}>
      {replyTo && (
        <div data-testid="replying" style={{ display: "flex", alignItems: "center", gap: 8, borderLeft: `3px solid ${t.accent}`, background: t.accentSoft, borderRadius: 8, padding: "7px 6px 7px 10px" }}>
          <div style={{ flex: 1, minWidth: 0, fontSize: 13, color: t.textMuted, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>Replying to: <span style={{ color: t.text, fontWeight: 700 }}>{replyTo.text}</span></div>
          <button aria-label="Cancel reply" onClick={() => setReplyTo(null)} style={{ background: "transparent", border: "none", color: t.textMuted, fontSize: 20, lineHeight: 1, cursor: "pointer", padding: "2px 6px" }}>×</button>
        </div>
      )}
      {photo && (
        <div data-testid="photo-preview" style={{ display: "flex", alignItems: "center", gap: 12 }}>
          <img src={photo.image} alt="Photo to send" style={{ width: 72, height: 72, borderRadius: 12, objectFit: "cover" }} />
          <div style={{ flex: 1, fontSize: 13, color: t.textMuted, lineHeight: 1.4 }}>Everyone in this squad will see this photo.</div>
          <button aria-label="Remove photo" onClick={() => setPhoto(null)} disabled={sending} style={{ background: "transparent", border: "none", color: t.textMuted, fontSize: 24, lineHeight: 1, cursor: "pointer", width: 44, height: 44 }}>×</button>
        </div>
      )}
      <div style={{ display: "flex", gap: 8 }}>
        <input ref={fileRef} type="file" accept="image/*" data-testid="chat-file" style={{ display: "none" }} onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; pickPhoto(f); }} />
        <button aria-label="Add a photo" data-testid="chat-photo-add" onClick={() => fileRef.current?.click()} disabled={sending} style={{ flexShrink: 0, width: 44, height: 46, padding: 0, borderRadius: 23, border: "none", background: t.accentSoft, display: "grid", placeItems: "center", cursor: "pointer" }}><CameraIcon color={t.text} /></button>
        <input
          ref={inputRef}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter") submit(); }}
          placeholder={photo ? "Add a caption" : replyTo ? "Write a reply" : "Message your squad"}
          maxLength={500}
          data-testid="chat-input"
          style={{ flex: 1, padding: "12px 18px", scrollMarginTop: 120, borderRadius: 24, border: "none", background: t.bgElevated, color: t.text, fontSize: 16, outline: "none", minWidth: 0 }}
        />
        <button onClick={submit} disabled={sending || !canSend} data-testid="chat-send" style={{ padding: "0 18px", borderRadius: 24, border: "none", background: t.accent, color: t.accentText, fontWeight: 800, cursor: "pointer", opacity: canSend ? 1 : 0.5 }}>{sending && photo ? "Sending" : "Send"}</button>
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(8, minmax(0, 1fr))", gap: 5 }}>
        {CHAT_ICONS.map((ic) => (
          <button key={ic} onClick={() => send({ icon: ic })} disabled={sending} data-testid={`chat-icon-${ic}`} style={{ minWidth: 0, height: 40, padding: 0, borderRadius: 20, border: "none", background: "transparent", fontSize: 24, cursor: "pointer" }}>{ic}</button>
        ))}
      </div>
      <div style={{ fontSize: 12, color: t.textDim, textAlign: "center" }}>Only your squad sees this. Keep it respectful. Tap a message or photo to report it or block someone.</div>

      <div
        ref={listRef}
        style={{ margin: "0 -14px", borderTop: `1px solid ${t.border}`, padding: "4px 14px 14px", minHeight: 160, display: "flex", flexDirection: "column", gap: 12 }}
        data-testid="squad-feed"
      >
        {!rows.length && <div style={{ color: t.textMuted, fontSize: 14, lineHeight: 1.5, textAlign: "center", margin: "auto", padding: "0 10px" }}>Nothing here yet. Workouts, PRs and protein goals show up here, and you can all chat about them.</div>}
        {shown.map((row, i) => {
          if (row.post) {
            const a = row.post;
            return (
              <div key={row.key} style={{ flexShrink: 0, margin: "0 -14px", borderTop: i ? `1px solid ${t.border}` : "none" }}>
                <PostCard post={a} members={members} compact onMenu={() => onPostMenu(a)} onReply={() => { setReplyTo(a); inputRef.current?.focus({ preventScroll: false }); }} />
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
              {m.photo && <ChatPhoto m={m} onOpen={() => setViewing(m)} />}
              {(!m.photo || m.body || m.icon) && <button
                onClick={() => setMenu(m)}
                data-testid={`chat-msg-${m.id}`}
                style={{
                  marginTop: m.photo ? 4 : 0,
                  maxWidth: "80%", textAlign: "left", cursor: "pointer", font: "inherit", wordBreak: "break-word", whiteSpace: "pre-wrap",
                  padding: iconOnly ? "2px 6px" : "9px 13px", borderRadius: 20,
                  background: iconOnly ? "transparent" : m.isMe ? t.accent : t.bgElevated,
                  color: m.isMe && !iconOnly ? t.accentText : t.text,
                  border: "none",
                  fontSize: iconOnly ? 34 : 15, lineHeight: iconOnly ? 1.1 : 1.35,
                }}
              >
                {m.icon && m.body ? `${m.icon} ` : m.icon}{m.body}
              </button>}
              <div style={{ fontSize: 11, color: t.textDim, margin: "2px 6px 0" }}>{time(m.createdAt)}</div>
            </div>
          );
        })}
      </div>

      <div>
        {rows.length > shown.length && (
          <button data-testid="feed-more" onClick={() => setLimit(shown.length + 10)} style={{ width: "100%", padding: "12px 14px", borderRadius: 12, border: "none", background: t.bgElevated, color: t.text, fontWeight: 700, fontSize: 15, cursor: "pointer" }}>Show earlier activity</button>
        )}
      </div>

      {viewing && <PhotoViewer m={viewing} onClose={() => setViewing(null)} onMenu={() => { setMenu(viewing); setViewing(null); }} />}
      <Sheet open={!!menu} onClose={() => { setMenu(null); setReporting(false); }} title={menu?.isMe ? (menu.photo ? "Your photo" : "Your message") : menu ? `${menu.photo ? "Photo" : "Message"} from ${menu.name.split(" ")[0]}` : ""}>
        {menu && (menu.isMe ? (
          <button onClick={() => del(menu)} style={{ ...menuBtn, color: "#ff5a6a" }}>{menu.photo ? "Delete photo" : "Delete message"}</button>
        ) : reporting ? (
          <>
            <div style={{ fontSize: 14, color: t.textMuted, marginBottom: 10 }}>Why are you reporting this?</div>
            {["Harassment or bullying", "Hate speech", "Nudity or sexual content", "Spam", ...(menu.photo ? ["Shared without permission"] : []), "Something else"].map((r) => (
              <button key={r} onClick={() => report(menu, r)} style={menuBtn}>{r}</button>
            ))}
          </>
        ) : (
          <>
            <button onClick={() => setReporting(true)} data-testid="chat-report" style={menuBtn}>{menu.photo ? "Report photo" : "Report message"}</button>
            <button onClick={() => block(menu)} data-testid="chat-block" style={{ ...menuBtn, color: "#ff5a6a" }}>Block {menu.name.split(" ")[0]}</button>
          </>
        ))}
      </Sheet>
    </div>
  );
}
