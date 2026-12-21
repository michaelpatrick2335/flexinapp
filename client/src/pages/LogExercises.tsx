import React, { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTheme } from "@/lib/ThemeProvider";
import { api, localDate, prettyDate, type ExerciseDetail } from "@/lib/v2";
import { PrimaryButton, Sheet, inputStyle } from "@/components/AppNav";
import { queryClient } from "@/lib/queryClient";

type SetRow = { weight: string; reps: string };
type Ex = { name: string; sets: SetRow[] };

export interface LogExercisesProps {
  category: { key: string; name: string };
  /** When set, we edit this workout (add details to a quick log, or edit a past workout). Never creates a duplicate. */
  workoutId?: number | null;
  /** Day to log a NEW workout on (defaults to today). Used when backfilling a past day. */
  date?: string;
  onBack: () => void;
  onSaved: (msg: string) => void;
}

const CUSTOM_LS = "flexin_custom_exercise_names";

export function LogExercises({ category, workoutId, date, onBack, onSaved }: LogExercisesProps) {
  const t = useTheme();
  const [exercises, setExercises] = useState<Ex[]>([]);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [customName, setCustomName] = useState("");
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState("");
  const [loadedExisting, setLoadedExisting] = useState(!workoutId);

  const catalog = useQuery<{ exercises: { name: string }[] }>({
    queryKey: [`/api/exercises?category=${category.key}`],
    queryFn: () => api.get(`/api/exercises?category=${encodeURIComponent(category.key)}`),
    staleTime: 5 * 60_000,
  });
  const existing = useQuery<{ workout: { details: { exercises: ExerciseDetail[] } | null; date: string } }>({
    queryKey: ["v2-workout", workoutId],
    queryFn: () => api.get(`/api/workouts?id=${workoutId}`),
    enabled: !!workoutId,
  });
  useEffect(() => {
    if (!workoutId || loadedExisting || !existing.data) return;
    const ex = existing.data.workout.details?.exercises || [];
    setExercises(ex.map((e) => ({ name: e.name, sets: e.sets.map((s) => ({ weight: s.weight ? String(s.weight) : "", reps: s.reps ? String(s.reps) : "" })) })));
    setLoadedExisting(true);
  }, [existing.data, workoutId, loadedExisting]);

  const savedCustoms: string[] = (() => {
    try { return JSON.parse(localStorage.getItem(CUSTOM_LS) || "[]"); } catch { return []; }
  })();
  const options = Array.from(new Set([...(catalog.data?.exercises || []).map((e) => e.name), ...savedCustoms]));
  const chosen = new Set(exercises.map((e) => e.name.toLowerCase()));

  function addExercise(name: string) {
    const n = name.trim();
    if (!n || chosen.has(n.toLowerCase())) return;
    setExercises((prev) => [...prev, { name: n, sets: [{ weight: "", reps: "" }] }]);
  }
  function addCustom() {
    const n = customName.trim();
    if (!n) return;
    try {
      const list = Array.from(new Set([...savedCustoms, n])).slice(-60);
      localStorage.setItem(CUSTOM_LS, JSON.stringify(list));
    } catch {}
    addExercise(n);
    setCustomName("");
    setPickerOpen(false);
  }
  function updateSet(ei: number, si: number, field: keyof SetRow, v: string) {
    setExercises((prev) => prev.map((e, i) => (i !== ei ? e : { ...e, sets: e.sets.map((s, j) => (j === si ? { ...s, [field]: v.replace(/[^0-9.]/g, "") } : s)) })));
  }
  function addSet(ei: number) {
    setExercises((prev) => prev.map((e, i) => (i !== ei ? e : { ...e, sets: [...e.sets, { ...e.sets[e.sets.length - 1] }] })));
  }
  function removeSet(ei: number, si: number) {
    setExercises((prev) => prev.map((e, i) => (i !== ei ? e : { ...e, sets: e.sets.length > 1 ? e.sets.filter((_, j) => j !== si) : e.sets })));
  }
  function removeExercise(ei: number) {
    setExercises((prev) => prev.filter((_, i) => i !== ei));
  }

  async function save() {
    setErr("");
    const details = {
      exercises: exercises.map((e) => ({
        name: e.name,
        sets: e.sets.filter((s) => s.weight || s.reps).map((s) => ({ weight: Number(s.weight) || 0, reps: Number(s.reps) || 0 })),
      })),
    };
    if (!details.exercises.length) { setErr("Add at least one exercise."); return; }
    setSaving(true);
    try {
      let prs: { exercise: string; weight: number }[] = [];
      if (workoutId) {
        const r = await api.patch<{ prs: any[] }>(`/api/workouts?id=${workoutId}`, { details });
        prs = r.prs || [];
      } else {
        const r = await api.post<{ prs: any[] }>("/api/workout", {
          category: category.key, localDate: date || localDate(), mode: "detailed", details,
          exerciseNames: details.exercises.map((e) => e.name),
        });
        prs = r.prs || [];
      }
      queryClient.invalidateQueries({ predicate: (q) => String(q.queryKey[0]).startsWith("v2-") });
      onSaved(prs.length ? `New PR: ${prs[0].exercise} ${prs[0].weight} lbs` : workoutId ? "Workout updated" : `${category.name} logged`);
    } catch (e: any) {
      setErr(e?.message || "Couldn't save. Try again.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div style={{ maxWidth: 480, margin: "0 auto", padding: "max(env(safe-area-inset-top), 14px) 16px 120px", color: t.text, minHeight: "100vh" }}>
      <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 4 }}>
        <button onClick={onBack} aria-label="Back" data-testid="logex-back" style={{ background: "transparent", border: "none", color: t.text, fontSize: 28, cursor: "pointer", padding: "0 6px 0 0", lineHeight: 1 }}>‹</button>
        <div>
          <div style={{ fontSize: 24, fontWeight: 800 }}>{category.name}</div>
          <div style={{ fontSize: 13, color: t.textMuted }}>
            {workoutId ? (existing.data ? `Editing workout from ${prettyDate(existing.data.workout.date, { weekday: "short", month: "short", day: "numeric" })}` : "Loading…") : date && date !== localDate() ? `Logging for ${prettyDate(date, { weekday: "short", month: "short", day: "numeric" })}` : "Log your exercises, sets, reps and weight"}
          </div>
        </div>
      </div>

      <div style={{ display: "grid", gap: 12, marginTop: 14 }}>
        {exercises.map((e, ei) => (
          <ExerciseBlock key={e.name} ex={e} t={t}
            onSet={(si, f, v) => updateSet(ei, si, f, v)}
            onAddSet={() => addSet(ei)}
            onRemoveSet={(si) => removeSet(ei, si)}
            onRemove={() => removeExercise(ei)}
            excludeWorkoutId={workoutId || undefined}
          />
        ))}
        <button data-testid="logex-add" onClick={() => setPickerOpen(true)} style={{ padding: "14px", borderRadius: 14, border: `1.5px dashed ${t.accent}`, background: "transparent", color: t.accent, fontWeight: 700, fontSize: 16, cursor: "pointer" }}>
          + Add exercise
        </button>
      </div>

      {err && <div style={{ color: "#ff5a6a", fontSize: 14, marginTop: 12 }}>{err}</div>}
      <div style={{ position: "fixed", left: 0, right: 0, bottom: 0, padding: "12px 16px max(env(safe-area-inset-bottom), 14px)", background: t.bg, borderTop: `1px solid ${t.border}`, zIndex: 40 }}>
        <div style={{ maxWidth: 448, margin: "0 auto" }}>
          <PrimaryButton testId="logex-save" onClick={save} disabled={saving || !exercises.length}>
            {saving ? "Saving…" : workoutId ? "Save changes" : "Save workout"}
          </PrimaryButton>
        </div>
      </div>

      <Sheet open={pickerOpen} onClose={() => setPickerOpen(false)} title="Add exercise">
        <div style={{ display: "flex", gap: 8, marginBottom: 14 }}>
          <input value={customName} onChange={(e) => setCustomName(e.target.value)} onKeyDown={(e) => e.key === "Enter" && addCustom()} placeholder="Create an exercise…" maxLength={60} style={inputStyle(t)} data-testid="logex-custom-input" />
          <button onClick={addCustom} style={{ padding: "0 16px", borderRadius: 12, border: "none", background: t.accent, color: t.accentText, fontWeight: 800, cursor: "pointer" }}>Add</button>
        </div>
        {catalog.isLoading && <div style={{ color: t.textMuted }}>Loading…</div>}
        <div style={{ display: "grid", gap: 8 }}>
          {options.map((name) => {
            const on = chosen.has(name.toLowerCase());
            return (
              <button key={name} disabled={on} onClick={() => { addExercise(name); setPickerOpen(false); }}
                style={{ textAlign: "left", padding: "13px 14px", borderRadius: 12, border: `1px solid ${on ? t.accent : t.border}`, background: on ? t.accentSoft : t.bgInput, color: t.text, fontSize: 15, fontWeight: 600, cursor: on ? "default" : "pointer" }}>
                {name}{on ? "  ✓" : ""}
              </button>
            );
          })}
          {!catalog.isLoading && !options.length && <div style={{ color: t.textMuted, fontSize: 14 }}>Type a name above to create your first exercise.</div>}
        </div>
      </Sheet>
    </div>
  );
}

function ExerciseBlock({ ex, t, onSet, onAddSet, onRemoveSet, onRemove, excludeWorkoutId }: {
  ex: Ex; t: any; onSet: (si: number, f: keyof SetRow, v: string) => void; onAddSet: () => void; onRemoveSet: (si: number) => void; onRemove: () => void; excludeWorkoutId?: number;
}) {
  const hist = useQuery<{ sessions: { workoutId: number; date: string; sets: { weight: number; reps: number }[] }[]; best: number }>({
    queryKey: ["v2-exhist", ex.name.toLowerCase()],
    queryFn: () => api.get(`/api/exercise-history?name=${encodeURIComponent(ex.name)}`),
    staleTime: 60_000,
  });
  const prev = hist.data?.sessions.find((s) => s.workoutId !== excludeWorkoutId);
  const best = hist.data?.best || 0;
  const topNow = Math.max(0, ...ex.sets.map((s) => Number(s.weight) || 0));
  const isPR = topNow > 0 && topNow > best && !!hist.data;
  const cell: React.CSSProperties = { ...inputStyle(t), padding: "10px 8px", textAlign: "center", fontSize: 16 };
  return (
    <div style={{ background: t.bgElevated, border: `1px solid ${isPR ? t.accent : t.border}`, borderRadius: 16, padding: 14, boxShadow: isPR ? `0 0 16px ${t.accentGlow}` : "none" }}>
      <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 8 }}>
        <div>
          <div style={{ fontSize: 17, fontWeight: 800 }}>{ex.name} {isPR && <span style={{ fontSize: 12, color: t.accent, marginLeft: 6 }}>NEW PR</span>}</div>
          <div style={{ fontSize: 12, color: t.textMuted, marginTop: 3 }}>
            {prev ? `Last time (${prettyDate(prev.date)}): ${prev.sets.map((s) => `${s.weight || "BW"}×${s.reps}`).join(", ")}` : "No previous log"}
            {best > 0 ? ` · PR ${best} lbs` : ""}
          </div>
        </div>
        <button onClick={onRemove} aria-label={`Remove ${ex.name}`} style={{ background: "transparent", border: "none", color: t.textDim, fontSize: 20, cursor: "pointer" }}>×</button>
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "36px 1fr 1fr 28px", gap: 8, marginTop: 10, alignItems: "center", fontSize: 12, color: t.textMuted }}>
        <span>Set</span><span style={{ textAlign: "center" }}>Weight (lbs)</span><span style={{ textAlign: "center" }}>Reps</span><span />
        {ex.sets.map((s, si) => (
          <React.Fragment key={si}>
            <span style={{ fontWeight: 700, color: t.text, fontSize: 15 }}>{si + 1}</span>
            <input inputMode="decimal" value={s.weight} onChange={(e) => onSet(si, "weight", e.target.value)} placeholder="0" style={cell} />
            <input inputMode="numeric" value={s.reps} onChange={(e) => onSet(si, "reps", e.target.value)} placeholder="0" style={cell} />
            <button onClick={() => onRemoveSet(si)} aria-label="Remove set" style={{ background: "transparent", border: "none", color: t.textDim, fontSize: 18, cursor: "pointer", visibility: ex.sets.length > 1 ? "visible" : "hidden" }}>−</button>
          </React.Fragment>
        ))}
      </div>
      <button onClick={onAddSet} style={{ marginTop: 10, background: "transparent", border: "none", color: t.accent, fontWeight: 700, fontSize: 14, cursor: "pointer", padding: 0 }}>+ Add set</button>
    </div>
  );
}
