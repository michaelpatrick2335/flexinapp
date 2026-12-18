import React, { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTheme } from "@/lib/ThemeProvider";
import { api, localDate, addDays, prettyDate, compressImage, type Meal, type MealItem } from "@/lib/v2";
import { Card, CameraIcon, Sheet, PrimaryButton, GhostButton, inputStyle } from "@/components/AppNav";
import { queryClient } from "@/lib/queryClient";

interface MealsPayload { date: string; meals: Meal[]; totals: { protein: number; carbs: number; fat: number; calories: number }; proteinGoal: number }

export function Nutrition({ autoScan, onAutoScanHandled, toast }: { autoScan?: boolean; onAutoScanHandled?: () => void; toast: (m: string) => void }) {
  const t = useTheme();
  const [date, setDate] = useState(localDate());
  const isToday = date === localDate();
  const { data, isLoading } = useQuery<MealsPayload>({
    queryKey: ["v2-meals", date],
    queryFn: () => api.get(`/api/meals?date=${date}`),
  });
  const [editor, setEditor] = useState<null | { meal?: Meal; draft?: Draft }>(null);
  const [goalOpen, setGoalOpen] = useState(false);
  const scanner = useMealScanner((draft) => setEditor({ draft }), toast);

  useEffect(() => {
    if (autoScan) { scanner.open(); onAutoScanHandled?.(); }
  }, [autoScan]);

  const tot = data?.totals || { protein: 0, carbs: 0, fat: 0, calories: 0 };
  const goal = data?.proteinGoal || 150;
  const pct = Math.min(100, Math.round((tot.protein / goal) * 100));

  return (
    <div style={{ maxWidth: 480, margin: "0 auto", padding: "max(env(safe-area-inset-top), 14px) 14px 120px", color: t.text }}>
      {scanner.input}
      <div style={{ fontSize: 27, fontWeight: 800, marginTop: 6 }}>Nutrition</div>
      <div style={{ display: "flex", alignItems: "center", gap: 10, marginTop: 4, color: t.textMuted, fontSize: 15 }}>
        <button onClick={() => setDate(addDays(date, -1))} aria-label="Previous day" style={navBtn(t)}>‹</button>
        <span style={{ minWidth: 150, textAlign: "center" }}>{isToday ? "Today" : prettyDate(date, { weekday: "long", month: "short", day: "numeric" })}</span>
        <button onClick={() => !isToday && setDate(addDays(date, 1))} aria-label="Next day" style={{ ...navBtn(t), opacity: isToday ? 0.3 : 1 }}>›</button>
      </div>

      <Card style={{ marginTop: 14 }} glow>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <div style={{ fontSize: 16, fontWeight: 700 }}>Protein</div>
          <button onClick={() => setGoalOpen(true)} data-testid="nutrition-edit-goal" style={{ background: "transparent", border: "none", color: t.accent, fontWeight: 700, fontSize: 13, cursor: "pointer" }}>Goal: {goal}g · Edit</button>
        </div>
        <div style={{ display: "flex", alignItems: "baseline", gap: 6, marginTop: 4 }}>
          <span style={{ fontSize: 48, fontWeight: 800, lineHeight: 1 }} data-testid="nutrition-protein">{tot.protein}</span>
          <span style={{ fontSize: 26, color: t.textMuted }}>/ {goal}g</span>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 10, marginTop: 12 }}>
          <div style={{ flex: 1, height: 14, borderRadius: 7, background: t.bgInput, overflow: "hidden", border: `1px solid ${t.border}` }}>
            <div style={{ width: `${pct}%`, height: "100%", background: `linear-gradient(90deg, ${t.gradientFrom}, ${t.gradientTo})`, boxShadow: `0 0 10px ${t.accentGlow}` }} />
          </div>
          <span style={{ fontWeight: 700, color: t.textMuted }}>{pct}%</span>
        </div>
        <div style={{ fontSize: 13, color: t.textMuted, marginTop: 8 }}>
          {tot.protein >= goal ? "Protein goal hit. Nice work." : `${goal - tot.protein}g to go`}
        </div>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(3,1fr)", marginTop: 14, paddingTop: 12, borderTop: `1px solid ${t.border}`, textAlign: "center" }}>
          {[["Carbs", `${tot.carbs}g`], ["Fats", `${tot.fat}g`], ["Calories", tot.calories.toLocaleString()]].map(([l, v], i) => (
            <div key={l} style={{ borderLeft: i ? `1px solid ${t.border}` : "none" }}>
              <div style={{ fontSize: 12, color: t.textMuted }}>{l}</div>
              <div style={{ fontSize: 16, fontWeight: 700 }}>{v}</div>
            </div>
          ))}
        </div>
      </Card>

      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10, marginTop: 12 }}>
        <PrimaryButton testId="nutrition-scan" onClick={scanner.open} disabled={scanner.busy}>
          <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}><CameraIcon color={t.accentText} /> {scanner.busy ? "Scanning…" : "Scan Meal"}</span>
        </PrimaryButton>
        <GhostButton testId="nutrition-manual" onClick={() => setEditor({ draft: { name: "", items: [], source: "manual" } })}>Log manually</GhostButton>
      </div>

      <div style={{ fontSize: 17, fontWeight: 800, margin: "20px 2px 10px" }}>Meals</div>
      {isLoading ? (
        <div style={{ color: t.textMuted }}>Loading…</div>
      ) : !data?.meals.length ? (
        <Card><div style={{ color: t.textMuted, fontSize: 14 }}>No meals logged {isToday ? "yet today" : "this day"}. Scan a meal or log one manually.</div></Card>
      ) : (
        <div style={{ display: "grid", gap: 8 }}>
          {data.meals.map((m) => (
            <button key={m.id} onClick={() => setEditor({ meal: m })} style={{ textAlign: "left", background: t.bgElevated, border: `1px solid ${t.border}`, borderRadius: 14, padding: "12px 14px", color: t.text, cursor: "pointer", display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10 }}>
              <span style={{ minWidth: 0 }}>
                <div style={{ fontWeight: 700, fontSize: 15, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{m.name}</div>
                <div style={{ fontSize: 12, color: t.textMuted, marginTop: 2 }}>
                  {m.carbs}g carbs · {m.fat}g fat · {m.calories} cal{m.source === "ai" ? " · AI estimate" : ""}
                </div>
              </span>
              <span style={{ fontSize: 20, fontWeight: 800, color: t.accent, whiteSpace: "nowrap" }}>{m.protein}g</span>
            </button>
          ))}
        </div>
      )}
      <div style={{ fontSize: 12, color: t.textDim, marginTop: 16, lineHeight: 1.5 }}>
        AI nutrition values are estimates based on the photo and may not be exact. Review and adjust before saving. Flexin is not a medical or dietary service; talk to a professional for medical nutrition advice.
      </div>

      <MealEditor open={!!editor} date={date} meal={editor?.meal} draft={editor?.draft} onClose={() => setEditor(null)} toast={toast} />
      <GoalSheet open={goalOpen} goal={goal} onClose={() => setGoalOpen(false)} />
    </div>
  );
}

function navBtn(t: any): React.CSSProperties {
  return { background: "transparent", border: `1px solid ${t.border}`, color: t.text, width: 32, height: 32, borderRadius: 16, fontSize: 18, cursor: "pointer", lineHeight: 1 };
}

export interface Draft { name: string; items: MealItem[]; source: "ai" | "manual"; notFood?: boolean }

/** Hidden file input + scan call. Returns an `open()` trigger and the input element to render. */
export function useMealScanner(onResult: (d: Draft) => void, toast: (m: string) => void) {
  const ref = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const input = (
    <input
      ref={ref}
      type="file"
      accept="image/*"
      style={{ display: "none" }}
      data-testid="meal-scan-input"
      onChange={async (e) => {
        const f = e.target.files?.[0];
        e.target.value = "";
        if (!f) return;
        setBusy(true);
        try {
          const image = await compressImage(f, 1024, 0.75);
          const r = await api.post<{ mealName: string; items: MealItem[]; notFood?: boolean }>("/api/meal-scan", { image });
          if (r.notFood || !r.items.length) {
            toast("We couldn't spot food in that photo. You can enter it manually.");
            onResult({ name: "", items: [], source: "manual" });
          } else {
            onResult({ name: r.mealName, items: r.items, source: "ai" });
          }
        } catch (err: any) {
          toast(err?.message || "Scan failed. You can log the meal manually.");
          onResult({ name: "", items: [], source: "manual" });
        } finally {
          setBusy(false);
        }
      }}
    />
  );
  return { input, busy, open: () => ref.current?.click() };
}

export function MealEditor({ open, date, meal, draft, onClose, toast }: { open: boolean; date: string; meal?: Meal; draft?: Draft; onClose: () => void; toast: (m: string) => void }) {
  const t = useTheme();
  const [name, setName] = useState("");
  const [items, setItems] = useState<MealItem[]>([]);
  const [simple, setSimple] = useState({ protein: "", carbs: "", fat: "", calories: "" });
  const [saving, setSaving] = useState(false);
  const source = meal?.source === "ai" || draft?.source === "ai" ? "ai" : "manual";

  useEffect(() => {
    if (!open) return;
    const src = meal || draft;
    setName(src?.name || "");
    setItems((src?.items || []).map((i) => ({ ...i })));
    setSimple(meal && !meal.items.length ? { protein: String(meal.protein), carbs: String(meal.carbs), fat: String(meal.fat), calories: String(meal.calories) } : { protein: "", carbs: "", fat: "", calories: "" });
  }, [open, meal, draft]);

  const itemMode = items.length > 0;
  const sum = (k: keyof MealItem) => items.reduce((s, i) => s + (Number(i[k]) || 0), 0);

  async function save() {
    setSaving(true);
    try {
      const body: any = { localDate: date, name: name.trim() || "Meal", source };
      if (itemMode) body.items = items.map((i) => ({ ...i, protein: Number(i.protein) || 0, carbs: Number(i.carbs) || 0, fat: Number(i.fat) || 0, calories: Number(i.calories) || 0 }));
      else Object.assign(body, { protein: Number(simple.protein) || 0, carbs: Number(simple.carbs) || 0, fat: Number(simple.fat) || 0, calories: simple.calories === "" ? "" : Number(simple.calories) || 0 });
      if (meal) await api.patch(`/api/meals?id=${meal.id}`, body);
      else await api.post("/api/meals", body);
      queryClient.invalidateQueries({ predicate: (q) => String(q.queryKey[0]).startsWith("v2-") });
      toast(meal ? "Meal updated" : "Meal saved");
      onClose();
    } catch (e: any) {
      toast(e?.message || "Couldn't save meal");
    } finally {
      setSaving(false);
    }
  }
  async function remove() {
    if (!meal) return;
    await api.del(`/api/meals?id=${meal.id}`).catch(() => {});
    queryClient.invalidateQueries({ predicate: (q) => String(q.queryKey[0]).startsWith("v2-") });
    toast("Meal deleted");
    onClose();
  }

  const num: React.CSSProperties = { ...inputStyle(t), padding: "9px 6px", textAlign: "center" };
  return (
    <Sheet open={open} onClose={onClose} title={meal ? "Edit meal" : source === "ai" ? "Review your meal" : "Log a meal"}>
      {source === "ai" && (
        <div style={{ fontSize: 13, color: t.textMuted, background: t.accentSoft, border: `1px solid ${t.border}`, borderRadius: 12, padding: "10px 12px", marginBottom: 12 }}>
          These are AI estimates. Check the portions and numbers, then save.
        </div>
      )}
      <label style={lbl(t)}>Meal name</label>
      <input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Chicken and rice" maxLength={80} style={inputStyle(t)} data-testid="meal-name" />

      {itemMode ? (
        <div style={{ marginTop: 14, display: "grid", gap: 10 }}>
          {items.map((it, i) => (
            <div key={i} style={{ border: `1px solid ${t.border}`, borderRadius: 12, padding: 10 }}>
              <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                <input value={it.name} onChange={(e) => setItems(items.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))} style={{ ...inputStyle(t), padding: "9px 10px", fontWeight: 700 }} />
                <button onClick={() => setItems(items.filter((_, j) => j !== i))} aria-label="Remove item" style={{ background: "transparent", border: "none", color: t.textDim, fontSize: 20, cursor: "pointer" }}>×</button>
              </div>
              {it.portion && <div style={{ fontSize: 12, color: t.textMuted, margin: "6px 2px 0" }}>Portion: {it.portion}</div>}
              <div style={{ display: "grid", gridTemplateColumns: "repeat(4,1fr)", gap: 6, marginTop: 8 }}>
                {(["protein", "carbs", "fat", "calories"] as const).map((k) => (
                  <div key={k}>
                    <div style={{ fontSize: 11, color: t.textMuted, textAlign: "center", marginBottom: 3 }}>{k === "calories" ? "Cal" : k[0].toUpperCase() + k.slice(1) + " g"}</div>
                    <input inputMode="decimal" value={String(it[k])} onChange={(e) => setItems(items.map((x, j) => (j === i ? { ...x, [k]: e.target.value.replace(/[^0-9.]/g, "") as any } : x)))} style={num} />
                  </div>
                ))}
              </div>
            </div>
          ))}
          <button onClick={() => setItems([...items, { name: "Food", portion: "", protein: 0, carbs: 0, fat: 0, calories: 0 }])} style={{ background: "transparent", border: "none", color: t.accent, fontWeight: 700, cursor: "pointer", textAlign: "left", padding: 0 }}>+ Add item</button>
          <div style={{ fontSize: 14, fontWeight: 700, color: t.text }}>
            Total: <span style={{ color: t.accent }}>{Math.round(sum("protein"))}g protein</span> · {Math.round(sum("carbs"))}g carbs · {Math.round(sum("fat"))}g fat · {Math.round(sum("calories"))} cal
          </div>
        </div>
      ) : (
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10, marginTop: 14 }}>
          {(["protein", "carbs", "fat", "calories"] as const).map((k) => (
            <div key={k}>
              <label style={lbl(t)}>{k === "calories" ? "Calories (optional)" : `${k[0].toUpperCase() + k.slice(1)} (g)`}</label>
              <input inputMode="decimal" data-testid={`meal-${k}`} value={simple[k]} onChange={(e) => setSimple({ ...simple, [k]: e.target.value.replace(/[^0-9.]/g, "") })} placeholder={k === "calories" ? "Auto" : "0"} style={{ ...inputStyle(t), ...(k === "protein" ? { border: `1.5px solid ${t.accent}` } : {}) }} />
            </div>
          ))}
        </div>
      )}
      <PrimaryButton testId="meal-save" onClick={save} disabled={saving} style={{ marginTop: 18 }}>{saving ? "Saving…" : "Confirm & save"}</PrimaryButton>
      {meal && <button onClick={remove} style={{ width: "100%", marginTop: 10, padding: 12, background: "transparent", border: "none", color: "#ff5a6a", fontWeight: 700, cursor: "pointer" }}>Delete meal</button>}
    </Sheet>
  );
}

function GoalSheet({ open, goal, onClose }: { open: boolean; goal: number; onClose: () => void }) {
  const t = useTheme();
  const [v, setV] = useState(String(goal));
  const [err, setErr] = useState("");
  useEffect(() => { if (open) { setV(String(goal)); setErr(""); } }, [open, goal]);
  return (
    <Sheet open={open} onClose={onClose} title="Daily protein goal">
      <div style={{ fontSize: 13, color: t.textMuted, marginBottom: 10 }}>Your target is 1 g of protein per pound of body weight. It updates automatically when you update your weight.</div>
      <input inputMode="numeric" value={v} onChange={(e) => setV(e.target.value.replace(/[^0-9]/g, ""))} style={inputStyle(t)} data-testid="goal-input" />
      {err && <div style={{ color: "#ff5a6a", fontSize: 13, marginTop: 8 }}>{err}</div>}
      <PrimaryButton style={{ marginTop: 14 }} onClick={async () => {
        try {
          await api.patch("/api/nutrition-goal", { proteinGoalG: Number(v) });
          queryClient.invalidateQueries({ predicate: (q) => String(q.queryKey[0]).startsWith("v2-") });
          onClose();
        } catch (e: any) { setErr(e.message); }
      }}>Save goal</PrimaryButton>
      <GhostButton style={{ marginTop: 10 }} onClick={async () => {
        try {
          await api.patch("/api/nutrition-goal", { proteinGoalG: null });
          queryClient.invalidateQueries({ predicate: (q) => String(q.queryKey[0]).startsWith("v2-") });
          onClose();
        } catch (e: any) { setErr(e.message); }
      }}>Use my body weight</GhostButton>
    </Sheet>
  );
}

function lbl(t: any): React.CSSProperties {
  return { display: "block", fontSize: 13, color: t.textMuted, margin: "0 0 5px 2px", fontWeight: 600 };
}
