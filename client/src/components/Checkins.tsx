import React, { useEffect, useRef, useState } from "react";
import { useTheme } from "@/lib/ThemeProvider";
import { api, localDate, compressImage } from "@/lib/v2";
import { Sheet, PrimaryButton, GhostButton, inputStyle } from "./AppNav";
import { queryClient } from "@/lib/queryClient";

const invalidate = () => queryClient.invalidateQueries({ predicate: (q) => String(q.queryKey[0]).startsWith("v2-") });

export function WeightSheet({ open, current, onClose, toast, weekly }: { open: boolean; current: number | null; onClose: () => void; toast: (m: string) => void; weekly?: boolean }) {
  const t = useTheme();
  const [v, setV] = useState("");
  const [err, setErr] = useState("");
  const [saving, setSaving] = useState(false);
  useEffect(() => { if (open) { setV(current ? String(current) : ""); setErr(""); } }, [open, current]);
  async function save() {
    setSaving(true); setErr("");
    try {
      await api.post("/api/weight", { lbs: Number(v), localDate: localDate() });
      invalidate();
      toast("Weight saved");
      onClose();
    } catch (e: any) { setErr(e.message); } finally { setSaving(false); }
  }
  async function skip() {
    await api.post("/api/checkin/skip", { kind: "weight", localDate: localDate() }).catch(() => {});
    invalidate();
    onClose();
  }
  return (
    <Sheet open={open} onClose={weekly ? skip : onClose} title={weekly ? "Weekly weigh-in" : "Update weight"}>
      {weekly && <div style={{ fontSize: 14, color: t.textMuted, marginBottom: 12 }}>It's been a week. Log your weight to keep your progress on track.</div>}
      <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
        <input autoFocus inputMode="decimal" data-testid="weight-input" value={v} onChange={(e) => setV(e.target.value.replace(/[^0-9.]/g, ""))} placeholder="Weight" style={{ ...inputStyle(t), fontSize: 28, fontWeight: 800, textAlign: "center" }} />
        <span style={{ fontSize: 20, color: t.textMuted }}>lbs</span>
      </div>
      {err && <div style={{ color: "#ff5a6a", fontSize: 13, marginTop: 8 }}>{err}</div>}
      <PrimaryButton testId="weight-save" onClick={save} disabled={saving || !v} style={{ marginTop: 16 }}>{saving ? "Saving…" : "Save weight"}</PrimaryButton>
      {weekly && <button onClick={skip} data-testid="weight-skip" style={{ width: "100%", marginTop: 10, padding: 12, background: "transparent", border: "none", color: t.textMuted, fontWeight: 600, cursor: "pointer" }}>Skip this week</button>}
    </Sheet>
  );
}

export function PhotoCheckinSheet({ open, onClose, toast }: { open: boolean; onClose: () => void; toast: (m: string) => void }) {
  const t = useTheme();
  const ref = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  async function skip() {
    await api.post("/api/checkin/skip", { kind: "photo", localDate: localDate() }).catch(() => {});
    invalidate();
    onClose();
  }
  return (
    <Sheet open={open} onClose={skip} title="Weekly progress photo">
      <div style={{ fontSize: 14, color: t.textMuted, marginBottom: 14, lineHeight: 1.5 }}>
        Add this week's photo to your transformation timeline. Photos are private and only visible to you.
      </div>
      <input ref={ref} type="file" accept="image/*" style={{ display: "none" }} onChange={async (e) => {
        const f = e.target.files?.[0]; e.target.value = "";
        if (!f) return;
        setBusy(true);
        try {
          const image = await compressImage(f, 1080, 0.8);
          await api.post("/api/transformation", { image, localDate: localDate() });
          invalidate();
          toast("Progress photo saved");
          onClose();
        } catch (err: any) { toast(err?.message || "Couldn't save photo"); } finally { setBusy(false); }
      }} />
      <PrimaryButton testId="photo-add" onClick={() => ref.current?.click()} disabled={busy}>{busy ? "Saving…" : "Take or upload photo"}</PrimaryButton>
      <GhostButton onClick={skip} style={{ marginTop: 10, border: "none", color: t.textMuted }}>Skip this week</GhostButton>
    </Sheet>
  );
}
