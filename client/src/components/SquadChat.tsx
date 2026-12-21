import React, { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTheme } from "@/lib/ThemeProvider";
import { api } from "@/lib/v2";
import { Sheet } from "@/components/AppNav";

// Squad chat: only members of this squad can read or send. Quick icons stay
// one tap away. Every message from someone else can be reported, and members
// can be blocked (App Store guideline 1.2 for user-generated content).

export const CHAT_ICONS = ["💪", "🔥", "👏", "🏆", "⚡", "🙌", "😤", "❤️"];

interface Msg { id: number; userId: number; name: string; body: string; icon: string | null; avatarUrl: string | null; createdAt: string; isMe: boolean }

function time(iso: string) {
  const d = new Date(iso);
  const today = new Date();
  const same = d.toDateString() === today.toDateString();
  return same ? d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) : d.toLocaleDateString([], { month: "short", day: "numeric" }) + " " + d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

export function SquadChat({ groupId, toast, onBlocked }: { groupId: number; toast: (m: string) => void; onBlocked: () => void }) {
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
  // Scroll only the chat box to the newest message (never the whole page).
  const listRef = useRef<HTMLDivElement>(null);
  const count = data?.messages.length || 0;
  useEffect(() => { const el = listRef.current; if (el) el.scrollTop = el.scrollHeight; }, [count]);

  async function send(payload: { body?: string; icon?: string }) {
    if (sending) return;
    setSending(true);
    try {
      await api.post("/api/squad/messages", { groupId, ...payload });
      if (payload.body) setDraft("");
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

  const msgs = data?.messages || [];
  const menuBtn: React.CSSProperties = { width: "100%", textAlign: "left", padding: "13px 14px", marginBottom: 8, borderRadius: 12, background: t.bgInput, border: `1px solid ${t.border}`, color: t.text, cursor: "pointer", fontWeight: 700, fontSize: 15 };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 10, minWidth: 0, width: "100%" }}>
      <div ref={listRef} style={{ background: t.bgElevated, border: `1px solid ${t.border}`, borderRadius: 18, padding: 12, minHeight: 140, maxHeight: 300, overflowY: "auto", display: "flex", flexDirection: "column", gap: 10 }} data-testid="chat-list">
        {!msgs.length && <div style={{ color: t.textMuted, fontSize: 14, textAlign: "center", margin: "auto" }}>No messages yet. Say hi or send a 💪</div>}
        {msgs.map((m, i) => {
          const showName = !m.isMe && (i === 0 || msgs[i - 1].userId !== m.userId);
          const iconOnly = !!m.icon && !m.body;
          return (
            <div key={m.id} style={{ display: "flex", flexDirection: "column", alignItems: m.isMe ? "flex-end" : "flex-start" }}>
              {showName && <div style={{ fontSize: 12, color: t.textMuted, margin: "0 0 3px 6px", fontWeight: 700 }}>{m.name.split(" ")[0]}</div>}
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
              <div style={{ fontSize: 10, color: t.textDim, margin: "2px 6px 0" }}>{time(m.createdAt)}</div>
            </div>
          );
        })}
      </div>

      <div style={{ display: "grid", gridTemplateColumns: "repeat(8, minmax(0, 1fr))", gap: 5 }}>
        {CHAT_ICONS.map((ic) => (
          <button key={ic} onClick={() => send({ icon: ic })} disabled={sending} data-testid={`chat-icon-${ic}`} style={{ minWidth: 0, height: 40, padding: 0, borderRadius: 12, border: `1px solid ${t.border}`, background: t.bgInput, fontSize: 20, cursor: "pointer" }}>{ic}</button>
        ))}
      </div>
      <div style={{ display: "flex", gap: 8 }}>
        <input
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter" && draft.trim()) send({ body: draft.trim() }); }}
          placeholder="Message your squad"
          maxLength={500}
          data-testid="chat-input"
          style={{ flex: 1, padding: "12px 14px", borderRadius: 12, border: `1px solid ${t.border}`, background: t.bgInput, color: t.text, fontSize: 16, outline: "none", minWidth: 0 }}
        />
        <button onClick={() => draft.trim() && send({ body: draft.trim() })} disabled={sending || !draft.trim()} data-testid="chat-send" style={{ padding: "0 18px", borderRadius: 12, border: "none", background: t.accent, color: t.accentText, fontWeight: 800, cursor: "pointer", opacity: draft.trim() ? 1 : 0.5 }}>Send</button>
      </div>

      <div style={{ fontSize: 12, color: t.textDim, textAlign: "center" }}>Only your squad sees this chat. Keep it respectful. Tap a message to report it or block someone.</div>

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
