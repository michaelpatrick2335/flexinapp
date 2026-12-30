import React, { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTheme } from "@/lib/ThemeProvider";
import { api, localDate, addDays, prettyDate, compressImage, resizeImage, type Meal, type MealItem } from "@/lib/v2";
import { Card, CameraIcon, Sheet, PrimaryButton, GhostButton, inputStyle } from "@/components/AppNav";
import { queryClient } from "@/lib/queryClient";
import { FOODS, POPULAR_FOODS, portionLabel, searchFoods, type Food } from "@/lib/foods";

interface MealsPayload { date: string; meals: Meal[]; totals: { protein: number; carbs: number; fat: number; calories: number }; proteinGoal: number; shareFood?: boolean }

export function Nutrition({ onScan, scanning, toast }: { onScan: (date: string) => void; scanning: boolean; toast: (m: string) => void }) {
  const t = useTheme();
  const [date, setDate] = useState(localDate());
  const isToday = date === localDate();
  const { data, isLoading } = useQuery<MealsPayload>({
    queryKey: ["v2-meals", date],
    queryFn: () => api.get(`/api/meals?date=${date}`),
  });
  const [editor, setEditor] = useState<null | { meal?: Meal; draft?: Draft }>(null);
  const [goalOpen, setGoalOpen] = useState(false);
  const [neverPost, setNeverPost] = useState<boolean | null>(null); // while a change is saving
  const never = neverPost ?? data?.shareFood === false;
  async function saveNever(v: boolean) {
    setNeverPost(v);
    try {
      await api.patch("/api/squad/sharing", { shareFood: !v });
      await queryClient.invalidateQueries({ queryKey: ["v2-meals"] });
    } catch (e: any) { toast(e?.message || "Couldn't save that"); } finally { setNeverPost(null); }
  }

  const tot = data?.totals || { protein: 0, carbs: 0, fat: 0, calories: 0 };
  const goal = data?.proteinGoal || 150;
  const pct = Math.min(100, Math.round((tot.protein / goal) * 100));

  return (
    <div style={{ maxWidth: 480, margin: "0 auto", padding: "max(env(safe-area-inset-top), 14px) 14px 120px", color: t.text }}>
      <div style={{ fontSize: 27, fontWeight: 800, marginTop: 6 }}>Nutrition</div>
      <div style={{ display: "flex", alignItems: "center", gap: 10, marginTop: 4, color: t.textMuted, fontSize: 15 }}>
        <button onClick={() => setDate(addDays(date, -1))} aria-label="Previous day" style={navBtn(t)}>‹</button>
        <span style={{ minWidth: 150, textAlign: "center" }}>{isToday ? "Today" : prettyDate(date, { weekday: "long", month: "short", day: "numeric" })}</span>
        <button onClick={() => !isToday && setDate(addDays(date, 1))} aria-label="Next day" style={{ ...navBtn(t), opacity: isToday ? 0.3 : 1 }}>›</button>
      </div>

      <Card style={{ marginTop: 14 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <div style={{ fontSize: 16, fontWeight: 700 }}>Protein</div>
          <button onClick={() => setGoalOpen(true)} data-testid="nutrition-edit-goal" style={{ background: "transparent", border: "none", color: t.accentInk, fontWeight: 700, fontSize: 13, cursor: "pointer" }}>Goal: {goal}g · Edit</button>
        </div>
        <div style={{ display: "flex", alignItems: "baseline", gap: 6, marginTop: 4 }}>
          <span style={{ fontSize: 48, fontWeight: 800, lineHeight: 1 }} data-testid="nutrition-protein">{tot.protein}</span>
          <span style={{ fontSize: 26, color: t.textMuted }}>/ {goal}g</span>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 10, marginTop: 12 }}>
          <div style={{ flex: 1, height: 14, borderRadius: 7, background: t.bgInput, overflow: "hidden" }}>
            <div style={{ width: `${pct}%`, height: "100%", background: `linear-gradient(90deg, ${t.gradientFrom}, ${t.gradientTo})` }} />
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
        <PrimaryButton testId="nutrition-scan" onClick={() => onScan(date)} disabled={scanning}>
          <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}><CameraIcon color={t.accentText} /> {scanning ? "Scanning…" : "Scan Meal"}</span>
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
            <button key={m.id} onClick={() => setEditor({ meal: m })} style={{ textAlign: "left", background: t.bgElevated, border: "none", borderRadius: 14, padding: "12px 14px", color: t.text, cursor: "pointer", display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10 }}>
              {m.thumb && <img src={m.thumb} alt="" data-testid="meal-thumb" style={{ width: 48, height: 48, borderRadius: 10, objectFit: "cover", flexShrink: 0 }} />}
              <span style={{ minWidth: 0, flex: 1 }}>
                <div style={{ fontWeight: 700, fontSize: 15, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{m.name}</div>
                <div style={{ fontSize: 12, color: t.textMuted, marginTop: 2 }}>
                  {m.carbs}g carbs · {m.fat}g fat · {m.calories} cal{m.source === "ai" ? " · AI estimate" : ""}
                </div>
              </span>
              <span style={{ fontSize: 20, fontWeight: 800, color: t.accentInk, whiteSpace: "nowrap" }}>{m.protein}g</span>
            </button>
          ))}
        </div>
      )}
      <Card style={{ marginTop: 20 }}>
        <label style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, cursor: "pointer" }}>
          <span>
            <div style={{ fontWeight: 700, fontSize: 15 }}>Never post food to squad</div>
            <div style={{ fontSize: 12, color: t.textMuted, marginTop: 2 }}>{never ? "Food photos stay private, and we won't ask." : "We ask each time you scan a meal. Nothing posts unless you say yes."}</div>
          </span>
          <input type="checkbox" data-testid="never-post-food" checked={never} disabled={!data || neverPost !== null} onChange={(e) => saveNever(e.target.checked)} style={{ width: 22, height: 22, flexShrink: 0, accentColor: t.accent as any }} />
        </label>
      </Card>
      <div style={{ fontSize: 12, color: t.textDim, marginTop: 16, lineHeight: 1.5 }}>
        AI nutrition values are estimates based on the photo and may not be exact. Tap a meal to check or change it. Flexin is not a medical or dietary service; talk to a professional for medical nutrition advice.
      </div>

      <MealEditor open={!!editor} date={date} meal={editor?.meal} draft={editor?.draft} onClose={() => setEditor(null)} toast={toast} />
      <GoalSheet open={goalOpen} goal={goal} onClose={() => setGoalOpen(false)} />
    </div>
  );
}

function navBtn(t: any): React.CSSProperties {
  return { background: t.bgElevated, border: "none", color: t.text, width: 32, height: 32, borderRadius: 16, fontSize: 18, cursor: "pointer", lineHeight: 1 };
}

export interface Draft { name: string; items: MealItem[]; source: "ai" | "manual"; thumb?: string }
export interface SavedMeal { id: number; name: string; protein: number }
interface SaveResult { goalHit?: boolean; meal?: SavedMeal; squads?: { id: number; name: string }[] }

function ScanningOverlay() {
  const t = useTheme();
  return (
    <div role="status" data-testid="scan-overlay" style={{ position: "fixed", inset: 0, zIndex: 80, background: t.bg, color: t.text, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 16 }}>
      <style>{"@keyframes flxSpin{to{transform:rotate(360deg)}}"}</style>
      <span style={{ width: 34, height: 34, borderRadius: 17, border: `3px solid ${t.border}`, borderTopColor: t.accent, animation: "flxSpin 0.8s linear infinite" }} />
      <span style={{ fontSize: 17, fontWeight: 700 }}>Scanning…</span>
    </div>
  );
}

interface Photo { image: string; width: number; height: number }
interface Scanned { meal: Meal; photo: Photo; squads: { id: number; name: string }[]; goalHit: boolean }

/**
 * Scan a meal: take the photo, log it right away, then ask about posting it to
 * the squad. If the photo can't be read, the meal form opens instead.
 * Render `ui` once; call `open(date)` to start.
 */
export function useMealScan(toast: (m: string) => void) {
  const ref = useRef<HTMLInputElement>(null);
  const day = useRef(localDate());
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState<null | { draft: Draft; photo?: Photo }>(null);
  const [scanned, setScanned] = useState<Scanned | null>(null);
  const [editing, setEditing] = useState(false);

  function logged(r: SaveResult, photo: Photo, meal: Omit<Meal, "id" | "name" | "protein">) {
    queryClient.invalidateQueries({ predicate: (q) => String(q.queryKey[0]).startsWith("v2-") });
    if (!r.meal) return;
    if (r.squads?.length) setScanned({ meal: { ...meal, ...r.meal }, photo, squads: r.squads, goalHit: !!r.goalHit });
    else toast(r.goalHit ? "Meal logged. Protein goal hit." : `Logged ${r.meal.name} · ${r.meal.protein}g protein`);
  }

  async function onFile(f?: File) {
    if (!f) return;
    const localDay = day.current;
    setBusy(true);
    let photo: Photo | undefined;
    let draft: Draft = { name: "", items: [], source: "manual" };
    try {
      const image = await compressImage(f, 1024, 0.75);
      const [full, small] = await Promise.all([resizeImage(image, 1024, 0.5), resizeImage(image, 200, 0.7)]);
      photo = { image, width: full.width, height: full.height };
      draft.thumb = small.image;
      const r = await api.post<{ mealName: string; items: MealItem[]; notFood?: boolean }>("/api/meal-scan", { image });
      if (r.notFood || !r.items.length) {
        toast("We couldn't spot food in that photo. You can enter it manually.");
        setForm({ draft: { name: "", items: [], source: "manual" } });
        return;
      }
      draft = { name: r.mealName, items: r.items, source: "ai", thumb: small.image };
      const saved = await api.post<SaveResult>("/api/meals", { localDate: localDay, clientToday: localDate(), ...draft });
      logged(saved, photo, { items: r.items, carbs: 0, fat: 0, calories: 0, source: "ai" });
    } catch (err: any) {
      toast(err?.message || "Scan failed. You can log the meal manually.");
      setForm({ draft, photo });
    } finally {
      setBusy(false);
    }
  }

  const ui = (
    <>
      {busy && <ScanningOverlay />}
      <input ref={ref} type="file" accept="image/*" style={{ display: "none" }} data-testid="meal-scan-input"
        onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; onFile(f); }} />
      <ShareMealSheet scanned={scanned} onEdit={() => setEditing(true)} onClose={() => setScanned(null)} toast={toast} />
      <MealEditor open={!!form} date={day.current} draft={form?.draft} toast={toast} onClose={() => setForm(null)}
        onSaved={(r) => { if (form?.photo && r.squads?.length) logged(r, form.photo, { items: [], carbs: 0, fat: 0, calories: 0, source: form.draft.source }); }} />
      {/* After the question so it opens on top of it. */}
      <MealEditor open={editing} date={day.current} meal={scanned?.meal} toast={toast} onClose={() => setEditing(false)}
        onSaved={() => queryClient.fetchQuery<MealsPayload>({ queryKey: ["v2-meals", day.current], queryFn: () => api.get(`/api/meals?date=${day.current}`), staleTime: 0 })
          .then((d) => { const m = d.meals.find((x) => x.id === scanned?.meal.id); if (m) setScanned((s) => (s ? { ...s, meal: m } : s)); }).catch(() => setScanned(null))}
        onDeleted={() => setScanned(null)} />
    </>
  );
  return { ui, busy, open: (date = localDate()) => { day.current = date; ref.current?.click(); } };
}

/** "Would you like to post this one to the squad?" Nothing is posted unless they tap Post. */
function ShareMealSheet({ scanned, onEdit, onClose, toast }: { scanned: Scanned | null; onEdit: () => void; onClose: () => void; toast: (m: string) => void }) {
  const t = useTheme();
  const [picked, setPicked] = useState<number[]>([]);
  const [busy, setBusy] = useState(false);
  const id = scanned?.meal.id;
  useEffect(() => { setPicked(scanned?.squads.map((s) => s.id) || []); }, [id]);
  if (!scanned) return null;
  const { meal, photo, squads, goalHit } = scanned;
  const caption = `${meal.name} · ${meal.protein}g protein`;
  const close = () => { if (!busy) onClose(); };

  async function post() {
    setBusy(true);
    let left = picked;
    try {
      for (const groupId of picked) {
        await api.post("/api/squad/messages", { groupId, body: caption, ...photo });
        left = left.filter((x) => x !== groupId);
      }
      toast(picked.length > 1 ? "Posted to your squads" : "Posted to your squad");
      onClose();
    } catch (e: any) {
      setPicked(left); // trying again won't post twice
      toast(e?.message || "Couldn't post that. Try again.");
    } finally {
      setBusy(false);
      queryClient.invalidateQueries({ predicate: (q) => ["v2-chat", "v2-squad"].includes(String(q.queryKey[0])) });
    }
  }
  async function never() {
    setBusy(true);
    try {
      await api.patch("/api/squad/sharing", { shareFood: false });
      queryClient.invalidateQueries({ queryKey: ["v2-meals"] });
      toast("Got it. You can change this at the bottom of Nutrition.");
      onClose();
    } catch (e: any) { toast(e?.message || "Couldn't save that"); } finally { setBusy(false); }
  }

  return (
    <Sheet open onClose={close} title={goalHit ? "Meal logged. Goal hit." : "Meal logged"}>
      <div data-testid="share-meal" style={{ display: "flex", alignItems: "center", gap: 12 }}>
        <img src={photo.image} alt="Your meal" style={{ width: 84, height: 84, borderRadius: 14, objectFit: "cover", flexShrink: 0 }} />
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontSize: 16, fontWeight: 700, lineHeight: 1.25, overflowWrap: "anywhere" }}>{meal.name}</div>
          <div style={{ fontSize: 14, color: t.textMuted, marginTop: 3 }}>{meal.protein}g protein{meal.source === "ai" ? " · AI estimate" : ""}</div>
        </div>
        <button data-testid="share-meal-edit" onClick={onEdit} disabled={busy} style={{ background: "transparent", border: "none", color: t.accentInk, fontWeight: 700, fontSize: 15, cursor: "pointer", padding: "12px 4px" }}>Edit</button>
      </div>
      <div style={{ fontSize: 18, fontWeight: 800, lineHeight: 1.3, margin: "20px 0 4px" }}>Would you like to post this one to the squad?</div>
      <div style={{ fontSize: 13, color: t.textMuted, lineHeight: 1.4 }}>
        {squads.length > 1 ? "Your photo, the meal name and protein will show in:" : `Your photo, the meal name and protein will show in ${squads[0].name}.`}
      </div>
      {squads.length > 1 && (
        <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginTop: 10 }}>
          {squads.map((s) => {
            const on = picked.includes(s.id);
            return <button key={s.id} aria-pressed={on} disabled={busy} data-testid={`share-squad-${s.id}`} onClick={() => setPicked(on ? picked.filter((x) => x !== s.id) : [...picked, s.id])}
              style={{ maxWidth: "100%", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", padding: "10px 14px", borderRadius: 20, border: "none", background: on ? t.accent : t.bgInput, color: on ? t.accentText : t.text, fontWeight: 700, fontSize: 14, cursor: "pointer" }}>{on ? "✓ " : ""}{s.name}</button>;
          })}
        </div>
      )}
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10, marginTop: 16 }}>
        <GhostButton testId="share-meal-no" onClick={close}>Not now</GhostButton>
        <PrimaryButton testId="share-meal-yes" onClick={post} disabled={busy || !picked.length}>{busy ? "One moment" : "Post"}</PrimaryButton>
      </div>
      <button data-testid="share-meal-never" onClick={never} disabled={busy} style={{ width: "100%", marginTop: 8, padding: 13, background: "transparent", border: "none", color: t.textMuted, fontWeight: 700, fontSize: 14, cursor: "pointer" }}>Never post food to squad</button>
    </Sheet>
  );
}

/** A meal item; `food` is set when it came from the lookup, so it can be stepped by portion. */
type EditItem = MealItem & { food?: Food; qty?: number };

const r1 = (n: number) => Math.round(n * 10) / 10;
function itemFor(food: Food, qty: number): EditItem {
  return { name: food.name, portion: portionLabel(food, qty), protein: r1(food.protein * qty), carbs: r1(food.carbs * qty), fat: r1(food.fat * qty), calories: Math.round(food.calories * qty), food, qty };
}

/** Reopening a saved meal: give looked-up foods their −/+ portion buttons back. */
function rehydrate(i: MealItem): EditItem {
  const food = FOODS.find((f) => f.name === i.name);
  if (food) for (let q = food.step; q <= 99; q += food.step) {
    if (portionLabel(food, q) === i.portion) return itemFor(food, q);
  }
  return { ...i };
}

export function MealEditor({ open, date, meal, draft, onClose, onSaved, onDeleted, toast }: { open: boolean; date: string; meal?: Meal; draft?: Draft; onClose: () => void; onSaved?: (r: SaveResult) => void; onDeleted?: () => void; toast: (m: string) => void }) {
  const t = useTheme();
  const [name, setName] = useState("");
  const [items, setItems] = useState<EditItem[]>([]);
  const [byHand, setByHand] = useState(false);
  const [simple, setSimple] = useState({ protein: "", carbs: "", fat: "", calories: "" });
  const [saving, setSaving] = useState(false);
  const source = meal?.source === "ai" || draft?.source === "ai" ? "ai" : "manual";

  useEffect(() => {
    if (!open) return;
    const src = meal || draft;
    setName(src?.name || "");
    setItems((src?.items || []).map(rehydrate));
    setSimple(meal && !meal.items.length ? { protein: String(meal.protein), carbs: String(meal.carbs), fat: String(meal.fat), calories: String(meal.calories) } : { protein: "", carbs: "", fat: "", calories: "" });
    setByHand(!!meal && !meal.items.length);
  }, [open, meal, draft]);

  const itemMode = items.length > 0;
  const sum = (k: keyof MealItem) => items.reduce((s, i) => s + (Number(i[k]) || 0), 0);

  function addFood(food: Food) {
    if (items.length >= 20) { toast("That's the most foods one meal can hold"); return; }
    const at = items.findIndex((i) => i.food?.name === food.name);
    if (at >= 0) { setQty(at, (items[at].qty || 0) + food.qty); return; }
    const next = [...items];
    // Keep numbers already typed by hand instead of dropping them.
    if (!items.length && (Number(simple.protein) || Number(simple.carbs) || Number(simple.fat) || Number(simple.calories))) {
      const [p, c, f] = [Number(simple.protein) || 0, Number(simple.carbs) || 0, Number(simple.fat) || 0];
      next.push({ name: name.trim() || "Other food", portion: "", protein: p, carbs: c, fat: f, calories: simple.calories === "" ? Math.round(p * 4 + c * 4 + f * 9) : Number(simple.calories) || 0 });
    }
    setItems([...next, itemFor(food, food.qty)]);
  }
  function setQty(at: number, qty: number) {
    setItems((all) => all.map((x, j) => (j === at && x.food ? itemFor(x.food, Math.min(99, Math.max(x.food.step, qty))) : x)));
  }

  async function save() {
    if (!itemMode && !Object.values(simple).some((v) => Number(v) > 0)) { toast("Add a food or enter your protein first"); return; }
    setSaving(true);
    try {
      const auto = items.map((i) => i.name.split(",")[0].trim()).filter(Boolean);
      const autoName = auto.length > 3 ? `${auto.slice(0, 3).join(", ")} +${auto.length - 3}` : auto.join(", ");
      const body: any = { localDate: date, clientToday: localDate(), name: name.trim() || autoName || "Meal", source };
      if (itemMode) body.items = items.map((i) => ({ name: i.name, portion: i.portion, protein: Number(i.protein) || 0, carbs: Number(i.carbs) || 0, fat: Number(i.fat) || 0, calories: Number(i.calories) || 0 }));
      else Object.assign(body, { protein: Number(simple.protein) || 0, carbs: Number(simple.carbs) || 0, fat: Number(simple.fat) || 0, calories: simple.calories === "" ? "" : Number(simple.calories) || 0 });
      const saved = meal ? await api.patch<SaveResult>(`/api/meals?id=${meal.id}`, body) : await api.post<SaveResult>("/api/meals", { ...body, ...(draft?.thumb ? { thumb: draft.thumb } : {}) });
      queryClient.invalidateQueries({ predicate: (q) => String(q.queryKey[0]).startsWith("v2-") });
      toast(saved?.goalHit ? "Protein goal hit. Nice work." : meal ? "Meal updated" : "Meal saved");
      onClose();
      onSaved?.(saved);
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
    onDeleted?.();
  }

  const num: React.CSSProperties = { ...inputStyle(t), padding: "9px 6px", textAlign: "center" };
  return (
    <Sheet open={open} onClose={onClose} title={meal ? "Edit meal" : source === "ai" ? "Review your meal" : "Log a meal"}>
      {source === "ai" && (
        <div style={{ fontSize: 13, color: t.textMuted, background: t.accentSoft, borderRadius: 12, padding: "10px 12px", marginBottom: 12 }}>
          These are AI estimates. Check the portions and numbers, then save.
        </div>
      )}
      <FoodSearch onAdd={addFood} suggest={!itemMode && !byHand} />

      {itemMode ? (
        <div style={{ marginTop: 14, display: "grid", gap: 10 }}>
          {items.map((it, i) => it.food ? (
            <div key={i} data-testid="food-row" style={{ background: t.bgInput, borderRadius: 12, padding: "10px 6px 10px 12px", display: "flex", alignItems: "center", gap: 8 }}>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontWeight: 700, fontSize: 15, lineHeight: 1.25 }}>{it.name}</div>
                <div style={{ fontSize: 13, color: t.textMuted, marginTop: 2 }}>{it.portion} · <span style={{ color: t.accentInk, fontWeight: 700 }}>{gm(it.protein)}g protein</span></div>
              </div>
              <button aria-label={`Less ${it.name}`} disabled={(it.qty || 0) <= it.food.step} onClick={() => setQty(i, (it.qty || 0) - it.food!.step)} style={{ ...stepBtn(t), opacity: (it.qty || 0) <= it.food.step ? 0.35 : 1 }}>−</button>
              <button aria-label={`More ${it.name}`} onClick={() => setQty(i, (it.qty || 0) + it.food!.step)} style={stepBtn(t)}>+</button>
              <button onClick={() => setItems(items.filter((_, j) => j !== i))} aria-label={`Remove ${it.name}`} style={{ background: "transparent", border: "none", color: t.textDim, fontSize: 20, cursor: "pointer", padding: "6px 8px" }}>×</button>
            </div>
          ) : (
            <div key={i} style={{ boxShadow: `inset 0 1px 0 ${t.border}`, padding: "12px 0" }}>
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
          <button onClick={() => setItems([...items, { name: "Food", portion: "", protein: 0, carbs: 0, fat: 0, calories: 0 }])} style={{ background: "transparent", border: "none", color: t.accentInk, fontWeight: 700, cursor: "pointer", textAlign: "left", padding: 0 }}>+ Add a food by hand</button>
          <div style={{ fontSize: 14, fontWeight: 700, color: t.text }}>
            Total: <span style={{ color: t.accentInk }}>{Math.round(sum("protein"))}g protein</span> · {Math.round(sum("carbs"))}g carbs · {Math.round(sum("fat"))}g fat · {Math.round(sum("calories"))} cal
          </div>
        </div>
      ) : !byHand ? (
        <button data-testid="meal-by-hand" onClick={() => setByHand(true)} style={{ background: "transparent", border: "none", color: t.accentInk, fontWeight: 700, fontSize: 15, cursor: "pointer", padding: "14px 2px 4px" }}>Enter numbers myself</button>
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
      {(itemMode || byHand) && (
        <div style={{ marginTop: 14 }}>
          <label style={lbl(t)}>Meal name (optional)</label>
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder={itemMode ? "Named from your foods" : "e.g. Chicken and rice"} maxLength={80} style={inputStyle(t)} data-testid="meal-name" />
        </div>
      )}
      <PrimaryButton testId="meal-save" onClick={save} disabled={saving} style={{ marginTop: 18 }}>{saving ? "Saving…" : "Confirm & save"}</PrimaryButton>
      {meal && <button onClick={remove} style={{ width: "100%", marginTop: 10, padding: 12, background: "transparent", border: "none", color: "#ff5a6a", fontWeight: 700, cursor: "pointer" }}>Delete meal</button>}
    </Sheet>
  );
}

const gm = (n: any) => { const v = Number(n) || 0; return v < 10 ? r1(v) : Math.round(v); };
function stepBtn(t: any): React.CSSProperties {
  return { width: 36, height: 36, flexShrink: 0, borderRadius: 10, border: "none", background: t.bgElevated, color: t.text, fontSize: 20, fontWeight: 600, lineHeight: 1, cursor: "pointer" };
}

function FoodSearch({ onAdd, suggest }: { onAdd: (f: Food) => void; suggest: boolean }) {
  const t = useTheme();
  const [q, setQ] = useState("");
  const typed = q.trim().length > 0;
  const results = typed ? searchFoods(q) : suggest ? POPULAR_FOODS : [];
  return (
    <div>
      <label style={lbl(t)} htmlFor="food-search">Look up protein</label>
      <input id="food-search" data-testid="food-search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search egg, chicken breast…" autoComplete="off" autoCorrect="off" style={inputStyle(t)} />
      {typed && !results.length ? (
        <div style={{ fontSize: 14, color: t.textMuted, padding: "12px 2px 0", lineHeight: 1.45 }}>No match for "{q.trim()}". Try a simpler word, or enter the numbers from the label.</div>
      ) : results.length > 0 && (
        <div data-testid="food-results" style={{ marginTop: 8, maxHeight: 236, overflowY: "auto", WebkitOverflowScrolling: "touch", background: t.bgInput, borderRadius: 12 }}>
          {results.map((f, i) => (
            <button key={f.name} onClick={() => { onAdd(f); setQ(""); }} style={{ width: "100%", display: "flex", alignItems: "center", gap: 10, padding: "10px 12px", background: "transparent", border: "none", borderTop: i ? `1px solid ${t.border}` : "none", color: t.text, textAlign: "left", cursor: "pointer" }}>
              <span style={{ flex: 1, minWidth: 0 }}>
                <span style={{ display: "block", fontSize: 15, fontWeight: 700 }}>{f.name}</span>
                <span style={{ display: "block", fontSize: 12, color: t.textMuted, marginTop: 1 }}>{portionLabel(f, f.qty)}</span>
              </span>
              <span style={{ fontSize: 15, fontWeight: 800, whiteSpace: "nowrap" }}>{gm(f.protein * f.qty)}g</span>
              <span aria-hidden style={{ color: t.accentInk, fontSize: 22, fontWeight: 600, lineHeight: 1 }}>+</span>
            </button>
          ))}
        </div>
      )}
      <div style={{ fontSize: 12, color: t.textDim, margin: "6px 2px 0" }}>Averages from USDA FoodData Central. Meats are cooked weight.</div>
    </div>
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
