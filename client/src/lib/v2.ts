// Shared helpers for the simplified Flexin app (v2).
import { API_BASE, getUserEmail } from "./queryClient";

/** User's LOCAL calendar date as YYYY-MM-DD (server runs in UTC). */
export function localDate(d: Date = new Date()): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}
export function addDays(iso: string, n: number): string {
  const [y, m, d] = iso.split("-").map(Number);
  return localDate(new Date(y, m - 1, d + n));
}
export function mondayOf(iso: string): string {
  const [y, m, d] = iso.split("-").map(Number);
  const dow = new Date(y, m - 1, d).getDay();
  return addDays(iso, dow === 0 ? -6 : 1 - dow);
}
export function daysAgoLabel(iso: string | null | undefined, today = localDate()): string {
  if (!iso) return "Not yet";
  const [y1, m1, d1] = iso.split("-").map(Number);
  const [y2, m2, d2] = today.split("-").map(Number);
  const diff = Math.round((new Date(y2, m2 - 1, d2).getTime() - new Date(y1, m1 - 1, d1).getTime()) / 86400000);
  if (diff <= 0) return "Today";
  if (diff === 1) return "Yesterday";
  return `${diff} days ago`;
}
export function prettyDate(iso: string, opts: Intl.DateTimeFormatOptions = { month: "short", day: "numeric" }): string {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString(undefined, opts);
}

async function call<T>(method: string, url: string, body?: unknown): Promise<T> {
  const headers: Record<string, string> = {};
  const email = getUserEmail();
  if (email) headers["x-user-email"] = email;
  if (body !== undefined) headers["Content-Type"] = "application/json";
  const res = await fetch(`${API_BASE}${url}`, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((json as any)?.error || `Something went wrong (${res.status})`);
  return json as T;
}
export const api = {
  get: <T>(url: string) => call<T>("GET", url),
  post: <T>(url: string, body?: unknown) => call<T>("POST", url, body ?? {}),
  patch: <T>(url: string, body?: unknown) => call<T>("PATCH", url, body ?? {}),
  del: <T>(url: string) => call<T>("DELETE", url),
};

/** Resize an image file to a JPEG data URL (keeps uploads small + fast). */
export function compressImage(file: File, maxSide = 1280, quality = 0.8): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("Could not read photo"));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error("Could not open photo"));
      img.onload = () => {
        const scale = Math.min(1, maxSide / Math.max(img.width, img.height));
        const canvas = document.createElement("canvas");
        canvas.width = Math.round(img.width * scale);
        canvas.height = Math.round(img.height * scale);
        const ctx = canvas.getContext("2d");
        if (!ctx) return reject(new Error("Could not process photo"));
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        resolve(canvas.toDataURL("image/jpeg", quality));
      };
      img.src = reader.result as string;
    };
    reader.readAsDataURL(file);
  });
}

/** Smaller JPEG copy of an image, with its final size. */
export function resizeImage(src: string, maxSide: number, quality: number): Promise<{ image: string; width: number; height: number }> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onerror = () => reject(new Error("Could not open photo"));
    img.onload = () => {
      const scale = Math.min(1, maxSide / Math.max(img.width, img.height));
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(img.width * scale));
      canvas.height = Math.max(1, Math.round(img.height * scale));
      const ctx = canvas.getContext("2d");
      if (!ctx) return reject(new Error("Could not process photo"));
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      resolve({ image: canvas.toDataURL("image/jpeg", quality), width: canvas.width, height: canvas.height });
    };
    img.src = src;
  });
}

// ── Workout types shown on Home ──
export const WORKOUT_TYPES: { key: string; name: string }[] = [
  { key: "chest", name: "Chest" },
  { key: "back", name: "Back" },
  { key: "legs", name: "Legs" },
  { key: "shoulders", name: "Shoulders" },
  { key: "arms", name: "Arms" },
  { key: "fullbody", name: "Full Body" },
  { key: "cardio", name: "Cardio" },
];
export function typeName(key: string, customs: { key: string; name: string }[] = []): string {
  return WORKOUT_TYPES.find((w) => w.key === key)?.name || customs.find((c) => c.key === key)?.name || "Workout";
}

// ── Payload types ──
export interface DayInfo {
  date: string;
  workouts: { id: number; category: string; mode: string }[];
  /** Workouts set for today or later that aren't done yet. */
  planned?: { id: number; category: string }[];
}
export interface CalendarPayload {
  workouts: { id: number; category: string; mode: string; date: string }[];
  planned: { id: number; category: string; date: string }[];
}
export interface WeekPayload {
  weekStart: string;
  weekEnd: string;
  days: DayInfo[];
  count: number;
  daysTrained: number;
}
export type WeightGoal = "gain" | "lose";
export const WEIGHT_GOALS: { key: WeightGoal; label: string }[] = [{ key: "gain", label: "Add weight" }, { key: "lose", label: "Lose weight" }];
export const goalLabel = (g?: string | null) => WEIGHT_GOALS.find((x) => x.key === g)?.label;

export interface HomePayload {
  user: { name: string; profilePic: string | null; sex: string | null; weightGoal?: WeightGoal | null };
  weight: { current: number | null; previous: number | null; change: number | null; history: { lbs: number; date: string }[]; lastWeighIn: string | null };
  week: WeekPayload;
  lastTrained: Record<string, string>;
  customWorkouts: { key: string; name: string }[];
  nutrition: { protein: number; carbs: number; fat: number; calories: number; mealCount: number; proteinGoal: number };
  checkin: { weightDue: boolean; photoDue: boolean; lastPhoto: string | null };
  today: string;
}
export interface MealItem { name: string; portion: string; protein: number; carbs: number; fat: number; calories: number }
export interface Meal { id: number; name: string; items: MealItem[]; protein: number; carbs: number; fat: number; calories: number; source: string; thumb?: string | null }
export interface ExerciseDetail { name: string; sets: { weight: number; reps: number }[] }

export const homeKey = () => ["v2-home", localDate()];
