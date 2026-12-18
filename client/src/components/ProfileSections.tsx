import React, { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTheme } from "@/lib/ThemeProvider";
import { api, localDate, prettyDate, compressImage, typeName } from "@/lib/v2";
import { Card, Sheet, PrimaryButton } from "./AppNav";
import { queryClient } from "@/lib/queryClient";

const invalidate = () => queryClient.invalidateQueries({ predicate: (q) => String(q.queryKey[0]).startsWith("v2-") });

export function ProfileSections({ onUpdateWeight, onEditWorkout, toast }: {
  onUpdateWeight: () => void;
  onEditWorkout: (w: { id: number; category: string; name: string }) => void;
  toast: (m: string) => void;
}) {
  const t = useTheme();
  const weights = useQuery<{ entries: { id: number; lbs: number; date: string }[] }>({ queryKey: ["v2-weights"], queryFn: () => api.get("/api/weight") });
  const prs = useQuery<{ prs: { exercise: string; weight: number; reps: number; date: string }[] }>({ queryKey: ["v2-prs"], queryFn: () => api.get("/api/prs") });
  const workouts = useQuery<{ workouts: { id: number; category: string; rawCategory: string; mode: string; details: any; date: string }[] }>({ queryKey: ["v2-workouts"], queryFn: () => api.get("/api/workouts?limit=30") });
  const home = useQuery<any>({ queryKey: ["v2-home", localDate()], queryFn: () => api.get(`/api/home?date=${localDate()}`) });
  const customs = home.data?.customWorkouts || [];
  const [showAllW, setShowAllW] = useState(false);
  const [showAllWo, setShowAllWo] = useState(false);

  const entries = weights.data?.entries || [];
  const section: React.CSSProperties = { padding: "16px 18px 0" };
  const h: React.CSSProperties = { fontSize: 17, fontWeight: 800, color: t.text };

  return (
    <>
      {/* Weight history */}
      <div style={section}>
        <Card>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8 }}>
            <div style={h}>Weight history</div>
            <button onClick={onUpdateWeight} style={linkBtn(t)}>Update</button>
          </div>
          {!entries.length ? (
            <div style={{ fontSize: 14, color: t.textMuted }}>No weigh-ins yet.</div>
          ) : (
            <>
              <WeightChart t={t} pts={entries.slice(0, 26).reverse()} />
              {(showAllW ? entries : entries.slice(0, 5)).map((e, i) => {
                const prev = entries[i + 1];
                const d = prev ? Math.round((e.lbs - prev.lbs) * 10) / 10 : null;
                return (
                  <div key={e.id} style={{ display: "flex", justifyContent: "space-between", padding: "8px 0", borderTop: `1px solid ${t.border}`, fontSize: 14, color: t.text }}>
                    <span style={{ color: t.textMuted }}>{prettyDate(e.date, { month: "short", day: "numeric", year: "numeric" })}</span>
                    <span><b>{e.lbs} lbs</b>{d != null && d !== 0 && <span style={{ color: t.textMuted, marginLeft: 8 }}>{d > 0 ? "+" : ""}{d}</span>}</span>
                  </div>
                );
              })}
              {entries.length > 5 && <button onClick={() => setShowAllW(!showAllW)} style={{ ...linkBtn(t), marginTop: 6 }}>{showAllW ? "Show less" : `Show all ${entries.length}`}</button>}
            </>
          )}
        </Card>
      </div>

      {/* PRs */}
      <div style={section}>
        <Card>
          <div style={{ ...h, marginBottom: 8 }}>Personal records</div>
          {!prs.data?.prs.length ? (
            <div style={{ fontSize: 14, color: t.textMuted }}>Log exercises with weights to track your PRs.</div>
          ) : (
            prs.data.prs.slice(0, 20).map((p) => (
              <div key={p.exercise} style={{ display: "flex", justifyContent: "space-between", padding: "8px 0", borderTop: `1px solid ${t.border}`, fontSize: 14, color: t.text }}>
                <span style={{ fontWeight: 600 }}>{p.exercise}</span>
                <span><b style={{ color: t.accent }}>{p.weight} lbs</b> × {p.reps} <span style={{ color: t.textDim, marginLeft: 6 }}>{prettyDate(p.date)}</span></span>
              </div>
            ))
          )}
        </Card>
      </div>

      {/* Workout history (edit past workouts) */}
      <div style={section}>
        <Card>
          <div style={{ ...h, marginBottom: 8 }}>Workout history</div>
          {!workouts.data?.workouts.length ? (
            <div style={{ fontSize: 14, color: t.textMuted }}>No workouts yet.</div>
          ) : (
            (showAllWo ? workouts.data.workouts : workouts.data.workouts.slice(0, 6)).map((w) => {
              const name = typeName(w.category, customs) === "Workout" ? (w.rawCategory || "Workout") : typeName(w.category, customs);
              const n = w.details?.exercises?.length || 0;
              return (
                <button key={w.id} onClick={() => onEditWorkout({ id: w.id, category: w.category, name })} style={{ width: "100%", display: "flex", justifyContent: "space-between", alignItems: "center", padding: "10px 0", background: "transparent", border: "none", borderTop: `1px solid ${t.border}`, color: t.text, cursor: "pointer", textAlign: "left" }}>
                  <span>
                    <div style={{ fontWeight: 700, fontSize: 15 }}>{name}</div>
                    <div style={{ fontSize: 12, color: t.textMuted }}>{prettyDate(w.date, { weekday: "short", month: "short", day: "numeric" })} · {n ? `${n} exercise${n === 1 ? "" : "s"}` : "Quick log"}</div>
                  </span>
                  <span style={{ color: t.accent, fontSize: 13, fontWeight: 700 }}>{n ? "Edit" : "Add details"}</span>
                </button>
              );
            })
          )}
          {(workouts.data?.workouts.length || 0) > 6 && <button onClick={() => setShowAllWo(!showAllWo)} style={{ ...linkBtn(t), marginTop: 6 }}>{showAllWo ? "Show less" : "Show more"}</button>}
        </Card>
      </div>

      <TransformationSection toast={toast} />
      <RestDaysSection />
    </>
  );
}

function WeightChart({ t, pts }: { t: any; pts: { lbs: number; date: string }[] }) {
  if (pts.length < 2) return null;
  const W = 300, H = 90;
  const min = Math.min(...pts.map((p) => p.lbs)), max = Math.max(...pts.map((p) => p.lbs));
  const span = max - min || 1;
  const xy = pts.map((p, i) => [(i / (pts.length - 1)) * W, 8 + (1 - (p.lbs - min) / span) * (H - 16)]);
  const line = xy.map(([x, y], i) => `${i ? "L" : "M"}${x.toFixed(1)},${y.toFixed(1)}`).join(" ");
  return (
    <div style={{ margin: "4px 0 10px" }}>
      <svg width="100%" height={H} viewBox={`-6 0 ${W + 12} ${H}`} preserveAspectRatio="none">
        <path d={`${line} L${W},${H} L0,${H} Z`} fill={t.accent} opacity={0.12} />
        <path d={line} stroke={t.accent} strokeWidth={2} fill="none" vectorEffect="non-scaling-stroke" />
      </svg>
      <div style={{ display: "flex", justifyContent: "space-between", fontSize: 11, color: t.textDim }}>
        <span>{prettyDate(pts[0].date)}</span><span>{min}–{max} lbs</span><span>{prettyDate(pts[pts.length - 1].date)}</span>
      </div>
    </div>
  );
}

function linkBtn(t: any): React.CSSProperties {
  return { background: "transparent", border: "none", color: t.accent, fontWeight: 700, fontSize: 14, cursor: "pointer", padding: 0 };
}

// ── Transformation photos ──────────────────────────────────────────────────
const photoCache = new Map<number, string>();
function usePhoto(id: number | null) {
  const [src, setSrc] = useState<string | null>(id ? photoCache.get(id) || null : null);
  useEffect(() => {
    if (!id) { setSrc(null); return; }
    if (photoCache.has(id)) { setSrc(photoCache.get(id)!); return; }
    let live = true;
    api.get<{ image: string }>(`/api/transformation/photo?id=${id}`).then((r) => { photoCache.set(id, r.image); if (live) setSrc(r.image); }).catch(() => {});
    return () => { live = false; };
  }, [id]);
  return src;
}
function Photo({ id, style }: { id: number; style?: React.CSSProperties }) {
  const t = useTheme();
  const src = usePhoto(id);
  return src ? <img src={src} alt="" style={{ width: "100%", height: "100%", objectFit: "cover", display: "block", ...style }} /> : <div style={{ width: "100%", height: "100%", background: t.bgInput }} />;
}

function TransformationSection({ toast }: { toast: (m: string) => void }) {
  const t = useTheme();
  const { data } = useQuery<{ photos: { id: number; date: string; weightLbs: number | null }[] }>({ queryKey: ["v2-transformation"], queryFn: () => api.get("/api/transformation") });
  const photos = data?.photos || [];
  const ref = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [view, setView] = useState<number | null>(null);
  const [compare, setCompare] = useState<null | [number, number]>(null);
  const [picking, setPicking] = useState<number[] | null>(null);
  const viewing = photos.find((p) => p.id === view);

  async function del(id: number) {
    if (!window.confirm("Delete this photo? This can't be undone.")) return;
    await api.del(`/api/transformation?id=${id}`).catch(() => {});
    photoCache.delete(id);
    setView(null);
    invalidate();
    toast("Photo deleted");
  }
  const label = (p: { date: string; weightLbs: number | null }) => `${prettyDate(p.date, { month: "short", day: "numeric", year: "numeric" })}${p.weightLbs ? ` · ${p.weightLbs} lbs` : ""}`;

  return (
    <div style={{ padding: "16px 18px 0" }}>
      <Card>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <div style={{ fontSize: 17, fontWeight: 800, color: t.text }}>Transformation photos</div>
          <button onClick={() => ref.current?.click()} disabled={busy} style={linkBtn(t)} data-testid="photo-upload">{busy ? "Saving…" : "+ Add"}</button>
        </div>
        <div style={{ fontSize: 12, color: t.textMuted, marginTop: 2 }}>Private. Only you can see these.</div>
        <input ref={ref} type="file" accept="image/*" style={{ display: "none" }} onChange={async (e) => {
          const f = e.target.files?.[0]; e.target.value = "";
          if (!f) return;
          setBusy(true);
          try { await api.post("/api/transformation", { image: await compressImage(f, 1080, 0.8), localDate: localDate() }); invalidate(); toast("Photo saved"); }
          catch (err: any) { toast(err?.message || "Couldn't save photo"); } finally { setBusy(false); }
        }} />
        {!photos.length ? (
          <div style={{ fontSize: 14, color: t.textMuted, marginTop: 10 }}>Add a photo each week to see your progress over time.</div>
        ) : (
          <>
            {photos.length >= 2 && (
              <div style={{ display: "flex", gap: 8, marginTop: 12 }}>
                <button onClick={() => setCompare([photos[0].id, photos[photos.length - 1].id])} style={pill(t)}>First vs latest</button>
                <button onClick={() => setPicking([])} style={pill(t)}>Compare two</button>
              </div>
            )}
            {picking && <div style={{ fontSize: 13, color: t.accent, marginTop: 10 }}>Tap two photos to compare ({picking.length}/2) · <button onClick={() => setPicking(null)} style={{ ...linkBtn(t), fontSize: 13 }}>Cancel</button></div>}
            <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 6, marginTop: 12 }}>
              {[...photos].reverse().map((p) => {
                const sel = picking?.includes(p.id);
                return (
                  <button key={p.id} onClick={() => {
                    if (picking) {
                      const next = sel ? picking.filter((x) => x !== p.id) : [...picking, p.id];
                      if (next.length === 2) { const ordered = photos.filter((x) => next.includes(x.id)).map((x) => x.id) as [number, number]; setCompare(ordered); setPicking(null); }
                      else setPicking(next);
                    } else setView(p.id);
                  }} style={{ padding: 0, border: `2px solid ${sel ? t.accent : "transparent"}`, borderRadius: 10, overflow: "hidden", background: t.bgInput, cursor: "pointer", position: "relative", aspectRatio: "3 / 4" }}>
                    <Photo id={p.id} />
                    <span style={{ position: "absolute", left: 0, right: 0, bottom: 0, padding: "3px 4px", fontSize: 10, color: "#fff", background: "linear-gradient(transparent, rgba(0,0,0,0.75))", textAlign: "left" }}>{prettyDate(p.date)}{p.weightLbs ? ` · ${p.weightLbs}` : ""}</span>
                  </button>
                );
              })}
            </div>
          </>
        )}
      </Card>

      <Sheet open={!!viewing} onClose={() => setView(null)} title={viewing ? label(viewing) : ""}>
        {viewing && (
          <>
            <div style={{ borderRadius: 14, overflow: "hidden", maxHeight: "60vh" }}><Photo id={viewing.id} style={{ objectFit: "contain", maxHeight: "60vh" }} /></div>
            <button onClick={() => del(viewing.id)} style={{ width: "100%", marginTop: 12, padding: 12, background: "transparent", border: "none", color: "#ff5a6a", fontWeight: 700, cursor: "pointer" }}>Delete photo</button>
          </>
        )}
      </Sheet>
      <Sheet open={!!compare} onClose={() => setCompare(null)} title="Compare">
        {compare && (
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
            {compare.map((id) => {
              const p = photos.find((x) => x.id === id)!;
              return (
                <div key={id}>
                  <div style={{ borderRadius: 12, overflow: "hidden", aspectRatio: "3 / 4" }}><Photo id={id} /></div>
                  <div style={{ fontSize: 12, color: t.textMuted, marginTop: 6, textAlign: "center" }}>{p ? label(p) : ""}</div>
                </div>
              );
            })}
          </div>
        )}
      </Sheet>
    </div>
  );
}

function pill(t: any): React.CSSProperties {
  return { padding: "7px 12px", borderRadius: 14, border: `1px solid ${t.accent}`, background: t.accentSoft, color: t.text, fontWeight: 700, fontSize: 13, cursor: "pointer" };
}

// ── Rest days (squad reminders respect these) ────────────────────────────
function RestDaysSection() {
  const t = useTheme();
  const { data, refetch } = useQuery<{ days: string[] }>({ queryKey: ["v2-rest-days"], queryFn: () => api.get("/api/rest-days") });
  const days = data?.days || [];
  const all = [["mon", "M"], ["tue", "T"], ["wed", "W"], ["thu", "T"], ["fri", "F"], ["sat", "S"], ["sun", "S"]];
  async function toggle(d: string) {
    const next = days.includes(d) ? days.filter((x) => x !== d) : [...days, d];
    await api.patch("/api/rest-days", { days: next }).catch(() => {});
    refetch();
  }
  return (
    <div style={{ padding: "16px 18px 0" }}>
      <Card>
        <div style={{ fontSize: 17, fontWeight: 800, color: t.text }}>Rest days</div>
        <div style={{ fontSize: 12, color: t.textMuted, margin: "2px 0 10px" }}>Your squad won't get "check in" reminders about you on these days.</div>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(7,1fr)", gap: 6 }}>
          {all.map(([k, l]) => {
            const on = days.includes(k);
            return <button key={k} onClick={() => toggle(k)} aria-label={k} style={{ padding: "9px 0", borderRadius: 10, border: `1.5px solid ${on ? t.accent : t.border}`, background: on ? t.accentSoft : t.bgInput, color: on ? t.text : t.textMuted, fontWeight: 700, cursor: "pointer" }}>{l}</button>;
          })}
        </div>
      </Card>
    </div>
  );
}
