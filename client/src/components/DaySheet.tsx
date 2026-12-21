import React, { useState } from "react";
import { useTheme } from "@/lib/ThemeProvider";
import { api, prettyDate, typeName, WORKOUT_TYPES } from "@/lib/v2";
import { Sheet } from "@/components/AppNav";
import { queryClient } from "@/lib/queryClient";

// Tap any day in "Your Week" (this week or a previous one) to fix what you
// logged: change the workout type, edit exercises, remove it, or add a
// workout you forgot to log that day.

export interface DaySheetProps {
  day: { date: string; workouts: { id: number; category: string; mode: string }[] } | null;
  today: string;
  customs: { key: string; name: string }[];
  onClose: () => void;
  onEditExercises: (w: { id: number; key: string; name: string }) => void;
  onLogExercisesForDay: (w: { key: string; name: string }, date: string) => void;
  toast: (m: string) => void;
}

const refresh = () => queryClient.invalidateQueries({ predicate: (q) => String(q.queryKey[0]).startsWith("v2-") });

export function DaySheet({ day, today, customs, onClose, onEditExercises, onLogExercisesForDay, toast }: DaySheetProps) {
  const t = useTheme();
  // null = list, number = changing that workout's type, "add" = picking a type to add
  const [mode, setMode] = useState<null | number | "add">(null);
  const [addPick, setAddPick] = useState<null | { key: string; name: string }>(null);
  const [busy, setBusy] = useState(false);
  const [confirmDel, setConfirmDel] = useState<number | null>(null);

  const close = () => { setMode(null); setAddPick(null); setConfirmDel(null); onClose(); };
  if (!day) return null;
  const isFuture = day.date > today;
  const types = [...WORKOUT_TYPES, ...customs];
  const btn = (on = false): React.CSSProperties => ({ textAlign: "left", padding: "12px 12px", borderRadius: 12, background: on ? t.accentSoft : t.bgInput, border: `1.5px solid ${on ? t.accent : t.border}`, color: t.text, cursor: "pointer", fontWeight: 700, fontSize: 15 });
  const small: React.CSSProperties = { flex: 1, padding: "9px 6px", borderRadius: 10, border: `1px solid ${t.border}`, background: "transparent", color: t.text, fontWeight: 700, fontSize: 13, cursor: "pointer" };

  async function changeType(id: number, key: string, name: string) {
    setBusy(true);
    try {
      await api.patch(`/api/workouts?id=${id}`, { category: key });
      await refresh();
      toast(`Changed to ${name}`);
      close();
    } catch (e: any) { toast(e?.message || "Couldn't change it"); } finally { setBusy(false); }
  }
  async function remove(id: number) {
    setBusy(true);
    try {
      await api.del(`/api/workouts?id=${id}`);
      await refresh();
      toast("Workout removed");
      close();
    } catch (e: any) { toast(e?.message || "Couldn't remove it"); } finally { setBusy(false); }
  }
  async function quickAdd(w: { key: string; name: string }) {
    setBusy(true);
    try {
      await api.post("/api/workout", { category: w.key, mode: "quick", localDate: day!.date });
      await refresh();
      toast(`${w.name} logged for ${prettyDate(day!.date, { weekday: "short" })}`);
      close();
    } catch (e: any) { toast(e?.message || "Couldn't log it"); } finally { setBusy(false); }
  }

  const title = day.date === today ? "Today" : prettyDate(day.date, { weekday: "long", month: "short", day: "numeric" });

  return (
    <Sheet open onClose={close} title={title}>
      {isFuture ? (
        <div style={{ color: t.textMuted, fontSize: 14, paddingBottom: 12 }}>You can't log a workout for a future day yet.</div>
      ) : typeof mode === "number" ? (
        <>
          <div style={{ fontSize: 14, color: t.textMuted, marginBottom: 10 }}>What did you actually train?</div>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
            {types.map((w) => {
              const cur = day.workouts.find((x) => x.id === mode)?.category === w.key;
              return (
                <button key={w.key} disabled={busy || cur} data-testid={`day-type-${w.key}`} onClick={() => changeType(mode, w.key, w.name)} style={{ ...btn(cur), opacity: busy ? 0.6 : 1 }}>
                  {w.name}{cur ? " ✓" : ""}
                </button>
              );
            })}
          </div>
          <button onClick={() => setMode(null)} style={{ ...small, width: "100%", marginTop: 12, flex: "none" }}>Back</button>
        </>
      ) : mode === "add" ? (
        addPick ? (
          <>
            <div style={{ fontSize: 16, fontWeight: 800, marginBottom: 10 }}>{addPick.name}</div>
            <button disabled={busy} data-testid="day-add-complete" onClick={() => quickAdd(addPick)} style={{ ...btn(true), width: "100%", marginBottom: 8 }}>
              {busy ? "Logging…" : "Mark it done"}
              <div style={{ fontSize: 13, color: t.textMuted, fontWeight: 500 }}>No exercises needed</div>
            </button>
            <button onClick={() => { const p = addPick; close(); onLogExercisesForDay(p, day.date); }} style={{ ...btn(), width: "100%" }}>
              Log exercises
              <div style={{ fontSize: 13, color: t.textMuted, fontWeight: 500 }}>Sets, reps and weight</div>
            </button>
            <button onClick={() => setAddPick(null)} style={{ ...small, width: "100%", marginTop: 12, flex: "none" }}>Back</button>
          </>
        ) : (
          <>
            <div style={{ fontSize: 14, color: t.textMuted, marginBottom: 10 }}>What did you train?</div>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
              {types.map((w) => (
                <button key={w.key} onClick={() => setAddPick({ key: w.key, name: w.name })} style={btn()}>{w.name}</button>
              ))}
            </div>
            <button onClick={() => setMode(null)} style={{ ...small, width: "100%", marginTop: 12, flex: "none" }}>Back</button>
          </>
        )
      ) : (
        <>
          {!day.workouts.length && <div style={{ color: t.textMuted, fontSize: 14, marginBottom: 12 }}>Nothing logged this day.</div>}
          {day.workouts.map((w) => {
            const name = typeName(w.category, customs);
            return (
              <div key={w.id} style={{ padding: 12, borderRadius: 14, border: `1px solid ${t.border}`, background: t.bgInput, marginBottom: 10 }} data-testid={`day-workout-${w.id}`}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline" }}>
                  <div style={{ fontSize: 17, fontWeight: 800 }}>{name}</div>
                  <div style={{ fontSize: 12, color: t.textMuted }}>{w.mode === "detailed" ? "With exercises" : "Quick log"}</div>
                </div>
                {confirmDel === w.id ? (
                  <div style={{ marginTop: 10 }}>
                    <div style={{ fontSize: 13, color: t.textMuted, marginBottom: 8 }}>Remove this workout? This also removes its squad post.</div>
                    <div style={{ display: "flex", gap: 8 }}>
                      <button onClick={() => setConfirmDel(null)} style={small}>Keep it</button>
                      <button disabled={busy} onClick={() => remove(w.id)} style={{ ...small, borderColor: "#ff5a6a", color: "#ff5a6a" }}>{busy ? "Removing…" : "Remove"}</button>
                    </div>
                  </div>
                ) : (
                  <div style={{ display: "flex", gap: 8, marginTop: 10 }}>
                    <button data-testid={`day-change-${w.id}`} onClick={() => setMode(w.id)} style={{ ...small, borderColor: t.accent, color: t.accent }}>Change type</button>
                    <button onClick={() => { close(); onEditExercises({ id: w.id, key: w.category, name }); }} style={small}>Exercises</button>
                    <button onClick={() => setConfirmDel(w.id)} style={{ ...small, color: t.textMuted }}>Remove</button>
                  </div>
                )}
              </div>
            );
          })}
          <button data-testid="day-add" onClick={() => setMode("add")} style={{ ...btn(), width: "100%", border: `1.5px dashed ${t.accent}`, color: t.accent, background: "transparent", textAlign: "center" }}>
            + Add a workout for this day
          </button>
        </>
      )}
    </Sheet>
  );
}
