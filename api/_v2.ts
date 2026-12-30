// ─────────────────────────────────────────────────────────────────────────────
// Flexin v2 — "Simple by default. Detailed by choice."
//
// New endpoints for the simplified app:
//   GET    /api/home                 Home screen payload (weight, week, last-trained, nutrition, check-ins)
//   GET    /api/week?weekStart=      One Mon–Sun week of workouts (for browsing previous weeks)
//   GET    /api/weight               Weight history
//   POST   /api/weight               { lbs, localDate }  record a weigh-in
//   POST   /api/checkin/skip         { kind: "weight" | "photo" } snooze the 7-day prompt
//   GET    /api/workouts?limit=      Recent workouts (for editing)
//   PATCH  /api/workouts?id=         Add/replace exercise details on an existing workout (no duplicates)
//   DELETE /api/workouts?id=
//   GET    /api/exercise-history?name=  Previous performance for one exercise
//   GET    /api/prs                  Personal records (best weight per exercise)
//   GET    /api/meals?date=          Meals + totals for one local day
//   POST   /api/meals                Save a meal (AI-confirmed or manual)
//   PATCH  /api/meals?id=            Edit a meal
//   DELETE /api/meals?id=
//   POST   /api/meal-scan            { image }  AI estimate (not saved until the user confirms)
//   PATCH  /api/nutrition-goal       { proteinGoalG }
//   GET    /api/transformation       Transformation photo timeline (metadata only)
//   GET    /api/transformation/photo?id=  One photo's image data
//   POST   /api/transformation       { image, localDate }
//   DELETE /api/transformation?id=
//   GET    /api/squad                Real squad payload built from groups/group_activity
//
// Workout creation itself stays on POST /api/workout (handler.ts) which now
// also accepts { mode, localDate, details } and emits squad activity.
//
// Nothing here deletes or rewrites legacy data (XP, ranks, scans, avatars).
// Those columns/tables stay intact; the new UI simply stops showing them.
// ─────────────────────────────────────────────────────────────────────────────
import type { VercelRequest, VercelResponse } from "@vercel/node";
import type { Pool } from "pg";
import { createHash } from "crypto";

// Gets an in-app notification when squad content is reported.
const OWNER_EMAIL = "michaelpatrick2335@gmail.com";

type Ctx = {
  pool: Pool;
  req: VercelRequest;
  res: VercelResponse;
  path: string;
  method: string;
  email: string | null;
  getOrCreate: (pool: Pool, email: string | null) => Promise<any>;
};

const MEAL_SCANS_PER_DAY = 20;
// Gemini 2.5 Flash list pricing (USD per 1M tokens) — used for per-user cost tracking.
const GEMINI_INPUT_PER_M = 0.3;
const GEMINI_OUTPUT_PER_M = 2.5;

let v2Ready = false;
export async function ensureV2Tables(pool: Pool) {
  if (v2Ready) return;
  await pool.query(`
    ALTER TABLE users ADD COLUMN IF NOT EXISTS protein_goal_g INTEGER;
    ALTER TABLE users ADD COLUMN IF NOT EXISTS height_in INTEGER;
    ALTER TABLE users ADD COLUMN IF NOT EXISTS weight_goal TEXT;
    ALTER TABLE users ADD COLUMN IF NOT EXISTS weight_prompt_snoozed_until TEXT;
    ALTER TABLE users ADD COLUMN IF NOT EXISTS photo_prompt_snoozed_until TEXT;
    ALTER TABLE users ADD COLUMN IF NOT EXISTS rest_days JSONB NOT NULL DEFAULT '[]'::jsonb;

    ALTER TABLE workouts ADD COLUMN IF NOT EXISTS local_date TEXT;
    ALTER TABLE workouts ADD COLUMN IF NOT EXISTS mode TEXT NOT NULL DEFAULT 'quick';
    ALTER TABLE workouts ADD COLUMN IF NOT EXISTS details JSONB;
    ALTER TABLE workouts ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ;
    CREATE INDEX IF NOT EXISTS idx_workouts_user_local_date ON workouts (user_id, local_date);

    ALTER TABLE progress_scans ADD COLUMN IF NOT EXISTS weight_lbs REAL;
    ALTER TABLE progress_scans ADD COLUMN IF NOT EXISTS local_date TEXT;

    CREATE TABLE IF NOT EXISTS weight_entries (
      id SERIAL PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      lbs REAL NOT NULL,
      local_date TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS idx_weight_entries_user_time ON weight_entries (user_id, created_at DESC);

    CREATE TABLE IF NOT EXISTS meals (
      id SERIAL PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      local_date TEXT NOT NULL,
      name TEXT NOT NULL,
      items JSONB NOT NULL DEFAULT '[]'::jsonb,
      protein_g REAL NOT NULL DEFAULT 0,
      carbs_g REAL NOT NULL DEFAULT 0,
      fat_g REAL NOT NULL DEFAULT 0,
      calories REAL NOT NULL DEFAULT 0,
      source TEXT NOT NULL DEFAULT 'manual',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS idx_meals_user_date ON meals (user_id, local_date);

    CREATE TABLE IF NOT EXISTS ai_usage (
      id SERIAL PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      kind TEXT NOT NULL,
      input_hash TEXT,
      input_tokens INTEGER NOT NULL DEFAULT 0,
      output_tokens INTEGER NOT NULL DEFAULT 0,
      cost_usd REAL NOT NULL DEFAULT 0,
      result JSONB,
      ok BOOLEAN NOT NULL DEFAULT TRUE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS idx_ai_usage_user_time ON ai_usage (user_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_ai_usage_hash ON ai_usage (user_id, kind, input_hash);

    ALTER TABLE users ADD COLUMN IF NOT EXISTS share_weight_loss BOOLEAN NOT NULL DEFAULT TRUE;
    ALTER TABLE users ADD COLUMN IF NOT EXISTS share_protein_goal BOOLEAN NOT NULL DEFAULT TRUE;

    -- Off means the app never asks to post a scanned meal to a squad.
    ALTER TABLE users ADD COLUMN IF NOT EXISTS share_food BOOLEAN NOT NULL DEFAULT TRUE;
    -- Small private thumbnail of a scanned meal, shown in the user's own meal list.
    ALTER TABLE meals ADD COLUMN IF NOT EXISTS thumb TEXT;

    -- Squad chat (members only). Messages are soft-deleted (deleted_at), never hard-deleted.
    CREATE TABLE IF NOT EXISTS squad_messages (
      id SERIAL PRIMARY KEY,
      group_id INTEGER NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      body TEXT NOT NULL DEFAULT '',
      icon TEXT,
      hidden BOOLEAN NOT NULL DEFAULT FALSE,
      deleted_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    -- Set when a message replies to a feed post. The reply survives if the post goes away.
    ALTER TABLE squad_messages ADD COLUMN IF NOT EXISTS reply_to_activity_id INTEGER REFERENCES group_activity(id) ON DELETE SET NULL;
    -- Photo attached to a chat message. Kept apart so loading the chat stays fast.
    CREATE TABLE IF NOT EXISTS squad_message_photos (
      message_id INTEGER PRIMARY KEY REFERENCES squad_messages(id) ON DELETE CASCADE,
      image TEXT NOT NULL,
      width INTEGER NOT NULL,
      height INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_squad_messages_group_time ON squad_messages (group_id, created_at DESC);

    -- Safety tools required by App Store guideline 1.2 (user-generated content).
    CREATE TABLE IF NOT EXISTS content_reports (
      id SERIAL PRIMARY KEY,
      reporter_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      message_id INTEGER REFERENCES squad_messages(id) ON DELETE CASCADE,
      reported_user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
      reason TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'open',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE TABLE IF NOT EXISTS user_blocks (
      blocker_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      blocked_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      PRIMARY KEY (blocker_id, blocked_id)
    );

    -- Squad PR challenges: members vote on the lift, then compete for a set window.
    CREATE TABLE IF NOT EXISTS squad_challenges (
      id SERIAL PRIMARY KEY,
      group_id INTEGER NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
      created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
      options JSONB NOT NULL DEFAULT '[]'::jsonb,
      exercise TEXT,
      duration_days INTEGER NOT NULL DEFAULT 7,
      status TEXT NOT NULL DEFAULT 'voting',
      start_date TEXT,
      end_date TEXT,
      winner_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      winner_weight REAL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS idx_squad_challenges_group ON squad_challenges (group_id, created_at DESC);
    CREATE TABLE IF NOT EXISTS challenge_votes (
      challenge_id INTEGER NOT NULL REFERENCES squad_challenges(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      option TEXT NOT NULL,
      PRIMARY KEY (challenge_id, user_id)
    );

    -- Workouts set ahead of time. Private to the user: never posted to squads.
    CREATE TABLE IF NOT EXISTS planned_workouts (
      id SERIAL PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      local_date TEXT NOT NULL,
      category TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE (user_id, local_date, category)
    );
  `);
  v2Ready = true;
}

// ── date helpers (all dates are the user's LOCAL calendar day, YYYY-MM-DD) ──
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
function cleanDate(v: any): string | null {
  return typeof v === "string" && DATE_RE.test(v) ? v : null;
}
function addDays(d: string, n: number): string {
  const dt = new Date(d + "T12:00:00Z");
  dt.setUTCDate(dt.getUTCDate() + n);
  return dt.toISOString().slice(0, 10);
}
function daysBetween(a: string, b: string): number {
  return Math.round((new Date(b + "T12:00:00Z").getTime() - new Date(a + "T12:00:00Z").getTime()) / 86400000);
}
function mondayOf(d: string): string {
  const dow = new Date(d + "T12:00:00Z").getUTCDay(); // 0=Sun
  return addDays(d, dow === 0 ? -6 : 1 - dow);
}
// Workouts created before v2 have no local_date; fall back to the UTC date.
const WORKOUT_DATE_SQL = "COALESCE(local_date, to_char(completed_at AT TIME ZONE 'UTC', 'YYYY-MM-DD'))";

const num = (v: any, max = 100000) => {
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? Math.min(n, max) : 0;
};

// Canonical workout types shown on Home. Legacy categories map onto them so
// "last trained" works for history logged in the old app.
export const WORKOUT_TYPES = ["chest", "back", "legs", "shoulders", "arms", "fullbody", "cardio"] as const;
export function normalizeCategory(raw: string): string {
  const c = (raw || "").toLowerCase().replace(/[^a-z]/g, "");
  if (["chest", "push", "pushday", "chestday"].includes(c)) return "chest";
  if (["back", "pull", "pullday", "backday"].includes(c)) return "back";
  if (["legs", "leg", "legday", "lowerbody", "glutes"].includes(c)) return "legs";
  if (["shoulders", "shoulder", "delts"].includes(c)) return "shoulders";
  if (["arms", "arm", "armday", "biceps", "triceps"].includes(c)) return "arms";
  if (["fullbody", "full", "total", "totalbody", "upperbody", "upper"].includes(c)) return "fullbody";
  if (["cardio", "run", "running", "hiit", "conditioning"].includes(c)) return "cardio";
  return c.startsWith("custom") ? raw : (raw || "custom");
}

function sanitizeDetails(raw: any) {
  // details = { exercises: [{ name, sets: [{ weight, reps }] }] }
  if (!raw || !Array.isArray(raw.exercises)) return null;
  const exercises = raw.exercises
    .slice(0, 40)
    .map((e: any) => ({
      name: String(e?.name || "").trim().slice(0, 80),
      sets: Array.isArray(e?.sets)
        ? e.sets.slice(0, 30).map((s: any) => ({ weight: num(s?.weight, 5000), reps: Math.round(num(s?.reps, 1000)) }))
        : [],
    }))
    .filter((e: any) => e.name);
  return { exercises };
}

async function userId(c: Ctx): Promise<number | null> {
  if (!c.email) {
    c.res.status(401).json({ error: "Sign in required" });
    return null;
  }
  const row = await c.getOrCreate(c.pool, c.email);
  return row.id as number;
}

// Done workouts plus open plans in a date range. A plan drops out once that
// workout is logged for its day, or once the day has passed.
async function calendarPayload(pool: Pool, uid: number, from: string, to: string, today: string) {
  const w = await pool.query(
    `SELECT id, category, mode, ${WORKOUT_DATE_SQL} AS d
       FROM workouts WHERE user_id = $1 AND ${WORKOUT_DATE_SQL} BETWEEN $2 AND $3
      ORDER BY completed_at ASC`,
    [uid, from, to],
  );
  const workouts = w.rows.map((r: any) => ({ id: r.id, category: normalizeCategory(r.category), mode: r.mode, date: r.d }));
  const p = await pool.query(
    `SELECT id, category, local_date FROM planned_workouts
      WHERE user_id = $1 AND local_date BETWEEN $2 AND $3 AND local_date >= $4 ORDER BY local_date, id`,
    [uid, from, to, today],
  );
  const planned = p.rows
    .map((r: any) => ({ id: r.id, category: r.category, date: r.local_date }))
    .filter((r: any) => !workouts.some((x: any) => x.date === r.date && x.category === r.category));
  return { workouts, planned };
}

async function weekPayload(pool: Pool, uid: number, weekStart: string, today: string) {
  const end = addDays(weekStart, 6);
  const { workouts, planned } = await calendarPayload(pool, uid, weekStart, end, today);
  const days = Array.from({ length: 7 }, (_, i) => {
    const date = addDays(weekStart, i);
    return { date, workouts: workouts.filter((w: any) => w.date === date), planned: planned.filter((w: any) => w.date === date) };
  });
  return { weekStart, weekEnd: end, days, count: workouts.length, daysTrained: days.filter((d) => d.workouts.length).length };
}

async function nutritionTotals(pool: Pool, uid: number, date: string) {
  const r = await pool.query(
    `SELECT COALESCE(SUM(protein_g),0) p, COALESCE(SUM(carbs_g),0) c, COALESCE(SUM(fat_g),0) f, COALESCE(SUM(calories),0) k, COUNT(*)::int n
       FROM meals WHERE user_id = $1 AND local_date = $2`,
    [uid, date],
  );
  const x = r.rows[0];
  return { protein: Math.round(x.p), carbs: Math.round(x.c), fat: Math.round(x.f), calories: Math.round(x.k), mealCount: x.n };
}

/** One weigh-in per day: weighing again the same day replaces it. */
export async function saveWeighIn(pool: Pool, uid: number, lbs: number, date: string) {
  await pool.query("DELETE FROM weight_entries WHERE user_id = $1 AND local_date = $2", [uid, date]);
  await pool.query("INSERT INTO weight_entries (user_id, lbs, local_date) VALUES ($1,$2,$3)", [uid, Math.round(lbs * 10) / 10, date]);
}

function proteinGoalFor(row: any, currentLbs: number | null): number {
  if (row.protein_goal_g) return row.protein_goal_g;
  // Default: 1 g of protein per lb of current body weight (follows weight
  // updates automatically); 150 g if weight unknown.
  if (currentLbs && currentLbs > 60) return Math.round(currentLbs);
  return 150;
}

// ── Gemini meal scan ─────────────────────────────────────────────────────────
async function scanMeal(imageDataUrl: string) {
  const apiKey = process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY;
  const m = imageDataUrl.match(/^data:(image\/[a-z+]+);base64,(.+)$/i);
  if (!m) throw Object.assign(new Error("Invalid image"), { status: 400 });
  if (process.env.OPENAI_API_KEY && (!apiKey || process.env.MEAL_SCAN_PROVIDER === "openai")) return scanMealOpenAI(imageDataUrl);
  if (!apiKey) throw Object.assign(new Error("Meal scanning isn't set up yet. You can still log the meal manually."), { status: 503 });
  const prompt =
    "You are a nutrition assistant. Identify each visible food in this meal photo, estimate its portion size, " +
    "and estimate protein, carbohydrates, fat (grams) and calories for each item using typical USDA values. " +
    "Be realistic, not optimistic. If the image is not food, return an empty items array and set notFood true.";
  const body = {
    contents: [{ role: "user", parts: [{ text: prompt }, { inline_data: { mime_type: m[1], data: m[2] } }] }],
    generationConfig: {
      temperature: 0.2,
      responseMimeType: "application/json",
      responseSchema: {
        type: "OBJECT",
        properties: {
          mealName: { type: "STRING" },
          notFood: { type: "BOOLEAN" },
          items: {
            type: "ARRAY",
            items: {
              type: "OBJECT",
              properties: {
                name: { type: "STRING" },
                portion: { type: "STRING" },
                protein: { type: "NUMBER" },
                carbs: { type: "NUMBER" },
                fat: { type: "NUMBER" },
                calories: { type: "NUMBER" },
              },
              required: ["name", "portion", "protein", "carbs", "fat", "calories"],
            },
          },
        },
        required: ["mealName", "items"],
      },
    },
  };
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${process.env.GEMINI_MODEL || "gemini-3.5-flash-lite"}:generateContent`;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 40000);
  let resp: Response;
  try {
    resp = await fetch(endpoint, { method: "POST", headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey }, body: JSON.stringify(body), signal: ctrl.signal });
  } finally {
    clearTimeout(timer);
  }
  const json: any = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    console.error("[meal-scan] gemini error", resp.status, JSON.stringify(json).slice(0, 400));
    throw Object.assign(new Error("The meal scanner is busy. Try again or log it manually."), { status: 502 });
  }
  const textOut = json?.candidates?.[0]?.content?.parts?.map((p: any) => p.text || "").join("") || "{}";
  let parsed: any = {};
  try { parsed = JSON.parse(textOut); } catch { parsed = { mealName: "Meal", items: [] }; }
  const items = (Array.isArray(parsed.items) ? parsed.items : []).slice(0, 15).map((i: any) => ({
    name: String(i.name || "Food").slice(0, 60),
    portion: String(i.portion || "").slice(0, 40),
    protein: Math.round(num(i.protein, 500)),
    carbs: Math.round(num(i.carbs, 1000)),
    fat: Math.round(num(i.fat, 500)),
    calories: Math.round(num(i.calories, 6000)),
  }));
  const usage = json?.usageMetadata || {};
  const inTok = Number(usage.promptTokenCount || 0);
  const outTok = Number(usage.candidatesTokenCount || 0) + Number(usage.thoughtsTokenCount || 0);
  return {
    result: { mealName: String(parsed.mealName || "Meal").slice(0, 80), notFood: !!parsed.notFood, items, isEstimate: true },
    inTok,
    outTok,
    cost: (inTok * GEMINI_INPUT_PER_M + outTok * GEMINI_OUTPUT_PER_M) / 1_000_000,
  };
}

// OpenAI meal scan (default gpt-6-luna; falls back to gpt-4o-mini if the
// configured model is rejected). Used when OPENAI_API_KEY is set and no
// Gemini key is configured.
async function scanMealOpenAI(imageDataUrl: string) {
  const call = (model: string) => fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${process.env.OPENAI_API_KEY}` },
    body: JSON.stringify({
      model,
      ...(model.startsWith("gpt-4") ? { temperature: 0.2 } : {}),
      response_format: { type: "json_object" },
      messages: [
        { role: "system", content: 'Return JSON only: {"mealName": string, "notFood": boolean, "items": [{"name": string, "portion": string, "protein": number, "carbs": number, "fat": number, "calories": number}]}. Estimate each visible food with typical USDA values. Be realistic. If the image is not food, return items [] and notFood true.' },
        { role: "user", content: [{ type: "text", text: "Estimate the nutrition of this meal." }, { type: "image_url", image_url: { url: imageDataUrl, detail: "low" } }] },
      ],
    }),
  });
  const primary = process.env.OPENAI_MODEL || "gpt-6-luna";
  let resp = await call(primary);
  if (!resp.ok && (resp.status === 400 || resp.status === 404) && primary !== "gpt-4o-mini") {
    console.error("[meal-scan] openai model rejected, falling back", primary, resp.status);
    resp = await call("gpt-4o-mini");
  }
  const json: any = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    console.error("[meal-scan] openai error", resp.status, JSON.stringify(json).slice(0, 400));
    throw Object.assign(new Error("The meal scanner is busy. Try again or log it manually."), { status: 502 });
  }
  let parsed: any = {};
  try { parsed = JSON.parse(json?.choices?.[0]?.message?.content || "{}"); } catch { parsed = {}; }
  const items = (Array.isArray(parsed.items) ? parsed.items : []).slice(0, 15).map((i: any) => ({
    name: String(i.name || "Food").slice(0, 60), portion: String(i.portion || "").slice(0, 40),
    protein: Math.round(num(i.protein, 500)), carbs: Math.round(num(i.carbs, 1000)), fat: Math.round(num(i.fat, 500)), calories: Math.round(num(i.calories, 6000)),
  }));
  const inTok = Number(json?.usage?.prompt_tokens || 0), outTok = Number(json?.usage?.completion_tokens || 0);
  return {
    result: { mealName: String(parsed.mealName || "Meal").slice(0, 80), notFood: !!parsed.notFood, items, isEstimate: true },
    inTok, outTok, cost: (inTok * 0.15 + outTok * 0.6) / 1_000_000, // conservative upper estimate
  };
}

// ── Squad (real groups) ─────────────────────────────────────────────────────
// Workout posts read "Squat, Leg Press · Dec 29". Quick logs have no exercises,
// so they use the muscle group: "Legs · Dec 29".
const MUSCLE: Record<string, string> = { chest: "Chest", back: "Back", legs: "Legs", shoulders: "Shoulders", arms: "Arms", fullbody: "Full Body", cardio: "Cardio" };
/** Exercise names saved on the workout behind a squad post (alias a = group_activity). */
const ACTIVITY_NAMES_SQL = "(SELECT w.exercise_names FROM workouts w WHERE w.user_id = a.user_id AND w.id::text = a.payload->>'workoutId')";
function workoutTitle(payload: any, names?: unknown): string {
  const list = (Array.isArray(names) ? names : []).filter((n): n is string => typeof n === "string" && !!n.trim());
  if (!list.length) return MUSCLE[payload?.category] || (payload?.label && payload.label !== "a workout" ? payload.label : "Workout");
  // Keep it to one short line so the date always fits.
  let out = list[0], used = 1;
  while (used < list.length && `${out}, ${list[used]}`.length <= 22) out += `, ${list[used++]}`;
  return used < list.length ? `${out} +${list.length - used}` : out;
}
function postDate(d: any): string {
  const day = typeof d === "string" && /^\d{4}-\d{2}-\d{2}$/.test(d) ? new Date(d + "T12:00:00Z") : new Date(d || Date.now());
  return day.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
}
function activityText(type: string, payload: any, name: string, createdAt?: any, names?: unknown): string {
  const first = (name || "Someone").split(" ")[0];
  switch (type) {
    case "workout_complete":
      return `${first} ${workoutTitle(payload, names)} · ${postDate(payload?.localDate || createdAt)}`;
    case "weight_loss":
      return `${first} is down ${payload?.lost} lbs since their last check-in`;
    case "protein_goal":
      return `${first} hit their protein goal`;
    case "challenge_started":
      return `${payload?.exercise} PR challenge started. Ends ${payload?.endLabel || "soon"}.`;
    case "challenge_won":
      return `${first} won the ${payload?.exercise} PR challenge with ${payload?.weight} lbs`;
    case "pr":
      return `${first} hit a ${payload?.weight} lb ${payload?.exercise} PR`;
    case "week_milestone":
      return `${first} completed ${payload?.count} workouts this week`;
    case "encouragement":
      return `${first} sent ${payload?.toName ? payload.toName.split(" ")[0] : "the squad"} some encouragement`;
    default:
      return "";
  }
}
const VISIBLE_ACTIVITY = ["workout_complete", "pr", "week_milestone", "encouragement", "weight_loss", "protein_goal", "challenge_started", "challenge_won"];

async function squadPayload(c: Ctx, uid: number, today: string) {
  const { pool } = c;
  const me = (await pool.query("SELECT id, name, active_group_id, rest_days, share_weight_loss, share_protein_goal FROM users WHERE id = $1", [uid])).rows[0];
  const groups = (
    await pool.query(
      `SELECT g.id, g.name, g.join_code, (SELECT COUNT(*)::int FROM group_members x WHERE x.group_id = g.id) AS member_count
         FROM groups g JOIN group_members gm ON gm.group_id = g.id WHERE gm.user_id = $1 ORDER BY g.created_at ASC`,
      [uid],
    )
  ).rows;
  let activeId: number | null = me.active_group_id;
  if (!groups.find((g: any) => g.id === activeId)) activeId = groups[0]?.id ?? null;
  const weekStart = mondayOf(today);
  if (!activeId) {
    return { groups: [], active: null, members: [], activity: [], reminders: [], people: [], stories: [], latestMessages: [], weekStart };
  }
  const membersRes = await pool.query(
    `SELECT u.id, u.name, u.profile_pic, u.rest_days,
            (SELECT COUNT(*)::int FROM workouts w WHERE w.user_id = u.id AND ${WORKOUT_DATE_SQL.replace(/local_date|completed_at/g, (m) => "w." + m)} BETWEEN $2 AND $3) AS week_count,
            (SELECT MAX(${WORKOUT_DATE_SQL.replace(/local_date|completed_at/g, (m) => "w." + m)}) FROM workouts w WHERE w.user_id = u.id) AS last_date
       FROM group_members gm JOIN users u ON u.id = gm.user_id
      WHERE gm.group_id = $1 ORDER BY u.name ASC`,
    [activeId, weekStart, addDays(weekStart, 6)],
  );
  const dowName = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"][new Date(today + "T12:00:00Z").getUTCDay()];
  const members = membersRes.rows.map((m: any) => {
    const daysSince = m.last_date ? daysBetween(m.last_date, today) : null;
    const restToday = Array.isArray(m.rest_days) && m.rest_days.includes(dowName);
    return {
      id: m.id,
      name: m.name || "Member",
      avatarUrl: m.profile_pic && String(m.profile_pic).length < 400_000 ? m.profile_pic : null,
      weekCount: m.week_count,
      lastWorkoutDate: m.last_date,
      daysSinceWorkout: daysSince,
      restToday,
      isMe: m.id === uid,
    };
  });
  const actRes = await pool.query(
    `SELECT a.id, a.group_id, a.user_id, a.activity_type, a.payload, a.created_at, u.name, ${ACTIVITY_NAMES_SQL} AS names,
            COALESCE((SELECT json_agg(json_build_object('icon', r.icon, 'userId', r.user_id)) FROM activity_reactions r WHERE r.activity_id = a.id), '[]') AS reactions
       FROM group_activity a JOIN users u ON u.id = a.user_id
      WHERE a.group_id = $1 AND a.activity_type = ANY($2)
        AND a.user_id NOT IN (SELECT blocked_id FROM user_blocks WHERE blocker_id = $3)
      ORDER BY a.created_at DESC LIMIT 40`,
    [activeId, VISIBLE_ACTIVITY, uid],
  );
  const toPost = (a: any) => ({
      id: a.id,
      groupId: a.group_id,
      userId: a.user_id,
      name: a.name || "Member",
      type: a.activity_type,
      text: activityText(a.activity_type, a.payload, a.name, a.created_at, a.names),
      createdAt: a.created_at,
      reactions: a.reactions,
  });
  const activity = actRes.rows.map(toPost).filter((a: any) => a.text);

  // Home circles cover every squad you're in, not only the one you have open.
  const groupIds = groups.map((g: any) => g.id);
  const people = (
    await pool.query(
      `SELECT DISTINCT ON (u.id) u.id, u.name, u.profile_pic, gm.group_id
         FROM group_members gm JOIN users u ON u.id = gm.user_id
        WHERE gm.group_id = ANY($1) AND NOT (u.id = ANY($2))
          AND u.id NOT IN (SELECT blocked_id FROM user_blocks WHERE blocker_id = $3)
        ORDER BY u.id, gm.group_id`,
      [groupIds, members.map((m: any) => m.id), uid],
    )
  ).rows.map((m: any) => ({
    id: m.id,
    name: m.name || "Member",
    avatarUrl: m.profile_pic && String(m.profile_pic).length < 400_000 ? m.profile_pic : null,
    groupId: m.group_id,
  }));
  const storyRows = (
    await pool.query(
      `SELECT a.id, a.group_id, a.user_id, a.activity_type, a.payload, a.created_at, u.name, ${ACTIVITY_NAMES_SQL} AS names,
              COALESCE((SELECT json_agg(json_build_object('icon', r.icon, 'userId', r.user_id)) FROM activity_reactions r WHERE r.activity_id = a.id), '[]') AS reactions
         FROM group_activity a JOIN users u ON u.id = a.user_id
        WHERE a.group_id = ANY($1) AND a.activity_type = ANY($2) AND a.created_at > NOW() - INTERVAL '24 hours'
          AND a.user_id NOT IN (SELECT blocked_id FROM user_blocks WHERE blocker_id = $3)
        ORDER BY (a.group_id = $4) DESC, a.id DESC LIMIT 200`,
      [groupIds, VISIBLE_ACTIVITY, uid, activeId],
    )
  ).rows;
  // A workout is posted once per squad. Show it once, from the open squad when
  // possible. storyId stays the same whichever squad is open, so "seen" sticks.
  const byKey = new Map<string, any>();
  for (const a of storyRows) {
    const shared = ["workout_complete", "pr", "week_milestone", "weight_loss", "protein_goal"].includes(a.activity_type);
    const key = shared ? `${a.user_id}|${a.activity_type}|${JSON.stringify(a.payload)}` : String(a.id);
    const had = byKey.get(key);
    if (had) had.storyId = Math.min(had.storyId, a.id);
    else byKey.set(key, { ...toPost(a), storyId: a.id });
  }
  const stories = Array.from(byKey.values()).filter((a: any) => a.text);

  // Last few chat messages, for the activity card on Home.
  const latestMessages = (
    await pool.query(
      `SELECT m.id, m.user_id, u.name, m.body, m.icon, m.created_at, EXISTS (SELECT 1 FROM squad_message_photos p WHERE p.message_id = m.id) AS photo
         FROM squad_messages m JOIN users u ON u.id = m.user_id
        WHERE m.group_id = $1 AND m.deleted_at IS NULL AND NOT m.hidden
          AND m.user_id NOT IN (SELECT blocked_id FROM user_blocks WHERE blocker_id = $2)
          AND m.id NOT IN (SELECT message_id FROM content_reports WHERE reporter_id = $2 AND message_id IS NOT NULL)
        ORDER BY m.created_at DESC LIMIT 3`,
      [activeId, uid],
    )
  ).rows.map((m: any) => ({ id: m.id, userId: m.user_id, name: m.name || "Member", body: m.body, icon: m.icon, photo: m.photo, createdAt: m.created_at }));
  // Accountability reminders: members 4+ days without a workout, unless today is a scheduled rest day.
  const reminders = members
    .filter((m: any) => !m.isMe && !m.restToday && (m.daysSinceWorkout === null || m.daysSinceWorkout >= 4))
    .map((m: any) => ({
      memberId: m.id,
      name: m.name,
      text:
        m.daysSinceWorkout === null
          ? `${m.name.split(" ")[0]} hasn't logged a workout yet. Send some encouragement.`
          : `${m.name.split(" ")[0]} hasn't logged a workout in ${m.daysSinceWorkout} days.`,
    }));
  const active = groups.find((g: any) => g.id === activeId);
  // Newest message from someone else, for the "new" dot on the Squad tab.
  const lastMessageAt = (
    await pool.query(
      `SELECT MAX(created_at) AS at FROM squad_messages WHERE group_id = $1 AND user_id <> $2 AND deleted_at IS NULL AND NOT hidden
          AND user_id NOT IN (SELECT blocked_id FROM user_blocks WHERE blocker_id = $2)`,
      [activeId, uid],
    )
  ).rows[0]?.at || null;
  return {
    lastMessageAt,
    groups: groups.map((g: any) => ({ id: g.id, name: g.name, joinCode: g.join_code, memberCount: g.member_count })),
    active: { id: active.id, name: active.name, joinCode: active.join_code, memberCount: active.member_count },
    members,
    activity,
    people,
    stories,
    latestMessages,
    reminders,
    weekStart,
    squadWeekTotal: members.reduce((s: number, m: any) => s + m.weekCount, 0),
    shareWeightLoss: me.share_weight_loss !== false,
    shareProteinGoal: me.share_protein_goal !== false,
    blocked: (await pool.query("SELECT blocked_id FROM user_blocks WHERE blocker_id = $1", [uid])).rows.map((r: any) => r.blocked_id),
  };
}

// Keeps the "hit their protein goal" squad post in step with that day's meals:
// one post per day, added when the goal is reached and removed if edits drop
// the total back under it. The grams and the goal itself are never shared.
// Returns true only when this change is what reached the goal.
async function syncProteinGoalPost(pool: Pool, uid: number, date: string, clientToday: unknown, before: number): Promise<boolean> {
  try {
    const u = (await pool.query("SELECT protein_goal_g, weight_lbs, share_protein_goal FROM users WHERE id = $1", [uid])).rows[0];
    const goal = proteinGoalFor(u, u.weight_lbs ? Number(u.weight_lbs) : null);
    const total = (await nutritionTotals(pool, uid, date)).protein;
    const hit = total >= goal;
    const utcToday = new Date().toISOString().slice(0, 10);
    // Filling in an earlier day shouldn't announce anything to the squad.
    const isCurrent = typeof clientToday === "string" ? clientToday === date : date >= addDays(utcToday, -1);
    if (!hit || u.share_protein_goal === false) {
      await pool.query("DELETE FROM group_activity WHERE user_id = $1 AND activity_type = 'protein_goal' AND payload->>'localDate' = $2", [uid, date]);
    } else if (isCurrent) {
      const existing = await pool.query("SELECT 1 FROM group_activity WHERE user_id = $1 AND activity_type = 'protein_goal' AND payload->>'localDate' = $2 LIMIT 1", [uid, date]);
      if (!existing.rows.length) await emitToSquads(pool, uid, "protein_goal", { localDate: date });
    }
    return hit && isCurrent && before < goal;
  } catch (e) {
    console.error("[protein squad post]", e);
    return false;
  }
}

export async function emitToSquads(pool: Pool, uid: number, type: string, payload: any) {
  const ms = await pool.query("SELECT group_id FROM group_members WHERE user_id = $1", [uid]);
  for (const m of ms.rows) {
    await pool.query(
      "INSERT INTO group_activity (group_id, user_id, activity_type, payload, bananas_earned) VALUES ($1,$2,$3,$4::jsonb,0)",
      [m.group_id, uid, type, JSON.stringify(payload)],
    );
  }
}

// Compute new PRs in a workout's details vs. the user's history (excluding this workout).
export async function detectPRs(pool: Pool, uid: number, workoutId: number, details: any) {
  const prs: { exercise: string; weight: number }[] = [];
  if (!details?.exercises) return prs;
  for (const ex of details.exercises) {
    const best = Math.max(0, ...ex.sets.map((s: any) => Number(s.weight) || 0));
    if (!best) continue;
    const r = await pool.query(
      `SELECT COALESCE(MAX((s->>'weight')::float), 0) AS prev
         FROM workouts w, jsonb_array_elements(COALESCE(w.details->'exercises','[]'::jsonb)) e, jsonb_array_elements(e->'sets') s
        WHERE w.user_id = $1 AND w.id <> $2 AND lower(e->>'name') = lower($3)`,
      [uid, workoutId, ex.name],
    );
    const prev = Number(r.rows[0]?.prev || 0);
    if (best > prev) prs.push({ exercise: ex.name, weight: best });
  }
  return prs;
}

export const CATEGORY_LABEL: Record<string, string> = {
  chest: "Chest Day", back: "Back Day", legs: "Leg Day", shoulders: "Shoulder Day",
  arms: "Arm Day", fullbody: "a Full Body workout", cardio: "Cardio",
};


// ── Squad chat / challenge helpers ──────────────────────────────────────────
export const CHAT_ICONS = ["💪", "🔥", "👏", "🏆", "⚡", "🙌", "😤", "❤️"];

async function isMember(pool: Pool, gid: number, uid: number): Promise<boolean> {
  if (!gid) return false;
  const r = await pool.query("SELECT 1 FROM group_members WHERE group_id = $1 AND user_id = $2", [gid, uid]);
  return r.rows.length > 0;
}

// Basic objectionable-language filter (App Store guideline 1.2). Masks the word, keeps the message.
const BLOCKED_WORDS = [
  "fuck", "fucking", "shit", "bitch", "cunt", "dick", "pussy", "asshole", "bastard", "slut", "whore",
  "nigger", "nigga", "faggot", "fag", "retard", "chink", "spic", "kike", "tranny",
];
const BLOCKED_RE = new RegExp(`\\b(${BLOCKED_WORDS.join("|")})\\b`, "gi");
export function cleanText(v: string): string {
  return v.replace(/[\u0000-\u0008\u000B-\u001F\u007F]/g, "").replace(BLOCKED_RE, (w) => w[0] + "*".repeat(w.length - 1)).trim();
}

function shortDate(d: string): string {
  return new Date(d + "T12:00:00Z").toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
}

async function startChallenge(pool: Pool, cid: number, today: string) {
  const ch = (await pool.query("SELECT * FROM squad_challenges WHERE id = $1", [cid])).rows[0];
  if (!ch || ch.status !== "voting") return;
  const votes = (await pool.query("SELECT option, COUNT(*)::int n FROM challenge_votes WHERE challenge_id = $1 GROUP BY option", [cid])).rows;
  // Most votes wins; ties go to the earlier option in the list.
  const opts: string[] = ch.options;
  const pick = opts.slice().sort((a, b) => (votes.find((v: any) => v.option === b)?.n || 0) - (votes.find((v: any) => v.option === a)?.n || 0) || opts.indexOf(a) - opts.indexOf(b))[0];
  const end = addDays(today, ch.duration_days - 1);
  await pool.query("UPDATE squad_challenges SET status = 'active', exercise = $1, start_date = $2, end_date = $3 WHERE id = $4", [pick, today, end, cid]);
  await pool.query(
    "INSERT INTO group_activity (group_id, user_id, activity_type, payload, bananas_earned) VALUES ($1,$2,'challenge_started',$3::jsonb,0)",
    [ch.group_id, ch.created_by, JSON.stringify({ challengeId: cid, exercise: pick, endLabel: shortDate(end) })],
  ).catch(() => {});
}

async function challengeBoard(pool: Pool, ch: any) {
  const r = await pool.query(
    `SELECT u.id, u.name, u.profile_pic,
       (SELECT MAX((s->>'weight')::float) FROM workouts w, jsonb_array_elements(COALESCE(w.details->'exercises','[]'::jsonb)) e, jsonb_array_elements(e->'sets') s
         WHERE w.user_id = u.id AND lower(e->>'name') = lower($2) AND ${WORKOUT_DATE_SQL.replace(/local_date|completed_at/g, (m) => "w." + m)} BETWEEN $3 AND $4) AS best,
       (SELECT MAX((s->>'weight')::float) FROM workouts w, jsonb_array_elements(COALESCE(w.details->'exercises','[]'::jsonb)) e, jsonb_array_elements(e->'sets') s
         WHERE w.user_id = u.id AND lower(e->>'name') = lower($2) AND ${WORKOUT_DATE_SQL.replace(/local_date|completed_at/g, (m) => "w." + m)} < $3) AS before
       FROM group_members gm JOIN users u ON u.id = gm.user_id WHERE gm.group_id = $1`,
    [ch.group_id, ch.exercise, ch.start_date, ch.end_date],
  );
  return r.rows
    .map((m: any) => ({
      userId: m.id, name: m.name || "Member",
      avatarUrl: m.profile_pic && String(m.profile_pic).length < 400_000 ? m.profile_pic : null,
      best: m.best ? Number(m.best) : null,
      previousBest: m.before ? Number(m.before) : null,
      improvement: m.best && m.before ? Math.round((Number(m.best) - Number(m.before)) * 10) / 10 : null,
    }))
    .sort((a: any, b: any) => (b.best || 0) - (a.best || 0) || a.name.localeCompare(b.name));
}

async function challengePayload(pool: Pool, gid: number, uid: number, today: string) {
  // Finish any challenge whose window has passed and post the winner.
  const due = (await pool.query("SELECT * FROM squad_challenges WHERE group_id = $1 AND status = 'active' AND end_date < $2", [gid, today])).rows;
  for (const ch of due) {
    const board = await challengeBoard(pool, ch);
    const top = board.find((b: any) => b.best);
    const upd = await pool.query("UPDATE squad_challenges SET status = 'done', winner_user_id = $1, winner_weight = $2 WHERE id = $3 AND status = 'active' RETURNING id",
      [top?.userId || null, top?.best || null, ch.id]);
    if (upd.rows.length && top) {
      await pool.query("INSERT INTO group_activity (group_id, user_id, activity_type, payload, bananas_earned) VALUES ($1,$2,'challenge_won',$3::jsonb,0)",
        [gid, top.userId, JSON.stringify({ challengeId: ch.id, exercise: ch.exercise, weight: top.best })]).catch(() => {});
    }
  }
  const cur = (await pool.query("SELECT * FROM squad_challenges WHERE group_id = $1 AND status IN ('voting','active') ORDER BY created_at DESC LIMIT 1", [gid])).rows[0];
  const last = (await pool.query(
    `SELECT c.*, u.name AS winner_name FROM squad_challenges c LEFT JOIN users u ON u.id = c.winner_user_id
      WHERE c.group_id = $1 AND c.status = 'done' ORDER BY c.end_date DESC LIMIT 1`, [gid])).rows[0];
  let current: any = null;
  if (cur) {
    const creator = (await pool.query("SELECT name FROM users WHERE id = $1", [cur.created_by])).rows[0];
    current = {
      id: cur.id, status: cur.status, options: cur.options, exercise: cur.exercise, durationDays: cur.duration_days,
      startDate: cur.start_date, endDate: cur.end_date, createdByMe: cur.created_by === uid, createdByName: creator?.name || "A member",
      daysLeft: cur.end_date ? Math.max(0, daysBetween(today, cur.end_date) + 1) : null,
    };
    if (cur.status === "voting") {
      const v = (await pool.query("SELECT user_id, option FROM challenge_votes WHERE challenge_id = $1", [cur.id])).rows;
      const members = (await pool.query("SELECT COUNT(*)::int n FROM group_members WHERE group_id = $1", [gid])).rows[0].n;
      current.votes = cur.options.map((o: string) => ({ option: o, count: v.filter((x: any) => x.option === o).length }));
      current.myVote = v.find((x: any) => x.user_id === uid)?.option || null;
      current.votesIn = v.length;
      current.memberCount = members;
    } else {
      current.leaderboard = await challengeBoard(pool, cur);
    }
  }
  return {
    current,
    last: last ? { exercise: last.exercise, winnerName: last.winner_name, winnerWeight: last.winner_weight, endDate: last.end_date } : null,
  };
}

// ── Router ──────────────────────────────────────────────────────────────────
export async function handleV2(c: Ctx): Promise<boolean> {
  const { pool, req, res, path, method } = c;
  const q = (req.query || {}) as Record<string, any>;
  const body = (req.body || {}) as Record<string, any>;
  const today = cleanDate(q.date) || cleanDate(body.localDate) || new Date().toISOString().slice(0, 10);

  const routes = [
    "/home", "/week", "/calendar", "/plans", "/weight", "/checkin/skip", "/workouts", "/exercise-history", "/prs",
    "/meals", "/meal-scan", "/nutrition-goal", "/transformation", "/transformation/photo", "/squad",
    "/squad/encourage", "/rest-days", "/squad/messages", "/squad/photo", "/squad/report", "/squad/block",
    "/squad/challenge", "/squad/challenge/vote", "/squad/challenge/start", "/squad/challenge/cancel", "/squad/sharing",
  ];
  if (!routes.includes(path)) return false;
  await ensureV2Tables(pool);
  const uid = await userId(c);
  if (uid === null) return true;

  // ── GET /home ──
  if (path === "/home" && method === "GET") {
    const row = (await pool.query("SELECT * FROM users WHERE id = $1", [uid])).rows[0];
    const wRes = await pool.query(
      "SELECT lbs, local_date FROM weight_entries WHERE user_id = $1 ORDER BY local_date DESC, created_at DESC LIMIT 12",
      [uid],
    );
    const history = wRes.rows.map((w: any) => ({ lbs: Number(w.lbs), date: w.local_date })).reverse();
    const current = history.length ? history[history.length - 1].lbs : row.weight_lbs ? Number(row.weight_lbs) : null;
    const previous = history.length > 1 ? history[history.length - 2].lbs : null;
    const lastWeighIn = history.length ? history[history.length - 1].date : null;

    const ltRes = await pool.query(
      `SELECT category, MAX(${WORKOUT_DATE_SQL}) AS d FROM workouts WHERE user_id = $1 GROUP BY category`,
      [uid],
    );
    const lastTrained: Record<string, string> = {};
    for (const r of ltRes.rows) {
      const k = normalizeCategory(r.category);
      if (!lastTrained[k] || r.d > lastTrained[k]) lastTrained[k] = r.d;
    }
    const customs = (
      await pool.query("SELECT key, name FROM custom_workout_days WHERE user_id = $1 ORDER BY created_at ASC", [uid])
    ).rows;

    const lastPhoto = (
      await pool.query(
        `SELECT COALESCE(local_date, to_char(created_at AT TIME ZONE 'UTC','YYYY-MM-DD')) d FROM progress_scans WHERE user_id = $1 ORDER BY created_at DESC LIMIT 1`,
        [uid],
      )
    ).rows[0]?.d || null;
    const weightDue = (!lastWeighIn || daysBetween(lastWeighIn, today) >= 7) && !(row.weight_prompt_snoozed_until && row.weight_prompt_snoozed_until > today);
    const photoDue = (!lastPhoto || daysBetween(lastPhoto, today) >= 7) && !(row.photo_prompt_snoozed_until && row.photo_prompt_snoozed_until > today);

    const nutrition = await nutritionTotals(pool, uid, today);
    return res.json({
      user: {
        name: row.name || "",
        profilePic: row.profile_pic || null,
        sex: row.sex || null,
        weightGoal: row.weight_goal || null,
      },
      weight: { current, previous, change: current != null && previous != null ? Math.round((current - previous) * 10) / 10 : null, history, lastWeighIn },
      week: await weekPayload(pool, uid, mondayOf(today), today),
      lastTrained,
      customWorkouts: customs,
      nutrition: { ...nutrition, proteinGoal: proteinGoalFor(row, current) },
      checkin: { weightDue, photoDue, lastPhoto },
      today,
    }), true;
  }

  // ── GET /week ──
  if (path === "/week" && method === "GET") {
    const ws = cleanDate(q.weekStart) || mondayOf(today);
    return res.json(await weekPayload(pool, uid, mondayOf(ws), today)), true;
  }

  // ── GET /calendar ── one month (or any range up to ~2 months)
  if (path === "/calendar" && method === "GET") {
    const from = cleanDate(q.from), to = cleanDate(q.to);
    if (!from || !to || to < from || daysBetween(from, to) > 62) return res.status(400).json({ error: "Invalid date range" }), true;
    return res.json(await calendarPayload(pool, uid, from, to, today)), true;
  }

  // ── /plans ── set or remove a future workout
  if (path === "/plans") {
    if (method === "POST") {
      const date = cleanDate(body.planDate);
      if (!date || date < today || daysBetween(today, date) > 366) return res.status(400).json({ error: "Pick a day from today up to a year ahead" }), true;
      const category = String(body.category || "").slice(0, 80);
      const known = (WORKOUT_TYPES as readonly string[]).includes(category)
        || (await pool.query("SELECT 1 FROM custom_workout_days WHERE user_id = $1 AND key = $2", [uid, category])).rows.length > 0;
      if (!known) return res.status(400).json({ error: "Pick a workout type" }), true;
      await pool.query(
        "INSERT INTO planned_workouts (user_id, local_date, category) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING",
        [uid, date, category],
      );
      return res.json({ ok: true }), true;
    }
    if (method === "DELETE") {
      await pool.query("DELETE FROM planned_workouts WHERE user_id = $1 AND id = $2", [uid, Number(q.id) || 0]);
      return res.json({ ok: true }), true;
    }
    return res.status(405).json({ error: "Method not allowed" }), true;
  }

  // ── /weight ──
  if (path === "/weight") {
    if (method === "GET") {
      const r = await pool.query(
        "SELECT id, lbs, local_date FROM weight_entries WHERE user_id = $1 ORDER BY local_date DESC, created_at DESC LIMIT 200",
        [uid],
      );
      return res.json({ entries: r.rows.map((w: any) => ({ id: w.id, lbs: Number(w.lbs), date: w.local_date })) }), true;
    }
    if (method === "POST") {
      const lbs = Number(body.lbs);
      if (!Number.isFinite(lbs) || lbs < 50 || lbs > 1000) return res.status(400).json({ error: "Enter a weight between 50 and 1000 lbs" }), true;
      await saveWeighIn(pool, uid, lbs, today);
      await pool.query("UPDATE users SET weight_lbs = $1, weight_prompt_snoozed_until = NULL WHERE id = $2", [lbs, uid]);
      // Squad post when they're down vs. their previous check-in. Only the
      // amount lost is shared — never their actual body weight.
      try {
        const prev = (await pool.query(
          "SELECT lbs FROM weight_entries WHERE user_id = $1 AND local_date < $2 ORDER BY local_date DESC, created_at DESC LIMIT 1",
          [uid, today],
        )).rows[0];
        const me = (await pool.query("SELECT share_weight_loss, weight_goal FROM users WHERE id = $1", [uid])).rows[0];
        // Being down isn't good news for someone trying to add weight.
        const share = me?.share_weight_loss !== false && me?.weight_goal !== "gain";
        const lost = prev ? Math.round((Number(prev.lbs) - lbs) * 10) / 10 : 0;
        // Re-weighing the same day updates today's post instead of adding another.
        const existing = await pool.query(
          "SELECT id FROM group_activity WHERE user_id = $1 AND activity_type = 'weight_loss' AND payload->>'localDate' = $2",
          [uid, today],
        );
        if (share && lost >= 0.5) {
          if (existing.rows.length) {
            await pool.query("UPDATE group_activity SET payload = $1::jsonb WHERE user_id = $2 AND activity_type = 'weight_loss' AND payload->>'localDate' = $3", [JSON.stringify({ lost, localDate: today }), uid, today]);
          } else {
            await emitToSquads(pool, uid, "weight_loss", { lost, localDate: today });
          }
        } else if (existing.rows.length) {
          await pool.query("DELETE FROM group_activity WHERE user_id = $1 AND activity_type = 'weight_loss' AND payload->>'localDate' = $2", [uid, today]);
        }
      } catch (e) { console.error("[weight squad post]", e); }
      return res.json({ ok: true }), true;
    }
    if (method === "DELETE") {
      await pool.query("DELETE FROM weight_entries WHERE user_id = $1 AND id = $2", [uid, Number(q.id)]);
      return res.json({ ok: true }), true;
    }
  }

  // ── POST /checkin/skip ──
  if (path === "/checkin/skip" && method === "POST") {
    const until = addDays(today, 7);
    if (body.kind === "weight") await pool.query("UPDATE users SET weight_prompt_snoozed_until = $1 WHERE id = $2", [until, uid]);
    else if (body.kind === "photo") await pool.query("UPDATE users SET photo_prompt_snoozed_until = $1 WHERE id = $2", [until, uid]);
    else return res.status(400).json({ error: "kind must be weight or photo" }), true;
    return res.json({ ok: true, snoozedUntil: until }), true;
  }

  // ── /rest-days ──
  if (path === "/rest-days") {
    if (method === "PATCH" || method === "POST") {
      const valid = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];
      const days = (Array.isArray(body.days) ? body.days : []).filter((d: any) => valid.includes(d));
      await pool.query("UPDATE users SET rest_days = $1::jsonb WHERE id = $2", [JSON.stringify(days), uid]);
      return res.json({ ok: true, days }), true;
    }
    const r = await pool.query("SELECT rest_days FROM users WHERE id = $1", [uid]);
    return res.json({ days: r.rows[0]?.rest_days || [] }), true;
  }

  // ── /workouts ──
  if (path === "/workouts") {
    if (method === "GET") {
      if (q.id) {
        const r = await pool.query(
          `SELECT id, category, mode, details, ${WORKOUT_DATE_SQL} AS d, completed_at FROM workouts WHERE user_id = $1 AND id = $2`,
          [uid, Number(q.id)],
        );
        if (!r.rows.length) return res.status(404).json({ error: "Workout not found" }), true;
        const w = r.rows[0];
        return res.json({ workout: { id: w.id, category: normalizeCategory(w.category), rawCategory: w.category, mode: w.mode, details: w.details, date: w.d, completedAt: w.completed_at } }), true;
      }
      const limit = Math.min(100, Math.max(1, Number(q.limit) || 30));
      const r = await pool.query(
        `SELECT id, category, mode, details, ${WORKOUT_DATE_SQL} AS d, completed_at FROM workouts WHERE user_id = $1 ORDER BY completed_at DESC LIMIT $2`,
        [uid, limit],
      );
      return res.json({
        workouts: r.rows.map((w: any) => ({ id: w.id, category: normalizeCategory(w.category), rawCategory: w.category, mode: w.mode, details: w.details, date: w.d, completedAt: w.completed_at })),
      }), true;
    }
    if (method === "PATCH") {
      // Edit a logged workout from any day: change its type and/or its exercises.
      const id = Number(q.id || body.id);
      const cur = (await pool.query("SELECT id, category FROM workouts WHERE user_id = $1 AND id = $2", [uid, id])).rows[0];
      if (!cur) return res.status(404).json({ error: "Workout not found" }), true;
      const newCat = typeof body.category === "string" && body.category.trim() ? body.category.trim().slice(0, 80) : null;
      const details = body.details !== undefined ? sanitizeDetails(body.details) : null;
      if (!newCat && !details) return res.status(400).json({ error: "Nothing to update" }), true;
      if (newCat) {
        await pool.query("UPDATE workouts SET category = $1, updated_at = NOW() WHERE user_id = $2 AND id = $3", [newCat, uid, id]);
        // Keep the squad post in sync with the new type.
        const norm = normalizeCategory(newCat);
        let label = CATEGORY_LABEL[norm];
        if (!label) {
          const cw = (await pool.query("SELECT name FROM custom_workout_days WHERE user_id = $1 AND key = $2", [uid, newCat]).catch(() => ({ rows: [] as any[] }))).rows[0];
          label = cw?.name || "a workout";
        }
        await pool.query(
          `UPDATE group_activity SET payload = payload || $1::jsonb
            WHERE user_id = $2 AND activity_type = 'workout_complete' AND payload->>'workoutId' = $3`,
          [JSON.stringify({ category: norm, label }), uid, String(id)],
        );
      }
      let prs: { exercise: string; weight: number }[] = [];
      if (details) {
        await pool.query(
          `UPDATE workouts SET details = $1::jsonb, mode = 'detailed', updated_at = NOW(), exercise_names = $2::jsonb
            WHERE user_id = $3 AND id = $4`,
          [JSON.stringify(details), JSON.stringify(details.exercises.map((e: any) => e.name)), uid, id],
        );
        prs = await detectPRs(pool, uid, id, details);
        for (const p of prs) {
          // Don't re-post the same PR if they edit the workout again.
          const dup = await pool.query(
            "SELECT 1 FROM group_activity WHERE user_id = $1 AND activity_type = 'pr' AND lower(payload->>'exercise') = lower($2) AND (payload->>'weight')::float >= $3 LIMIT 1",
            [uid, p.exercise, p.weight],
          );
          if (!dup.rows.length) await emitToSquads(pool, uid, "pr", p).catch(() => {});
        }
      }
      return res.json({ ok: true, id, prs }), true;
    }
    if (method === "DELETE") {
      // User removing their own workout: also take down its squad post.
      await pool.query("DELETE FROM workouts WHERE user_id = $1 AND id = $2", [uid, Number(q.id)]);
      await pool.query("DELETE FROM group_activity WHERE user_id = $1 AND activity_type = 'workout_complete' AND payload->>'workoutId' = $2", [uid, String(Number(q.id))]).catch(() => {});
      return res.json({ ok: true }), true;
    }
  }

  // ── GET /exercise-history ──
  if (path === "/exercise-history" && method === "GET") {
    const name = String(q.name || "").trim();
    if (!name) return res.json({ sessions: [] }), true;
    const r = await pool.query(
      `SELECT w.id, ${WORKOUT_DATE_SQL.replace(/local_date|completed_at/g, (m) => "w." + m)} AS d, e->'sets' AS sets
         FROM workouts w, jsonb_array_elements(COALESCE(w.details->'exercises','[]'::jsonb)) e
        WHERE w.user_id = $1 AND lower(e->>'name') = lower($2)
        ORDER BY w.completed_at DESC LIMIT 5`,
      [uid, name],
    );
    const best = Math.max(0, ...r.rows.flatMap((x: any) => (x.sets || []).map((s: any) => Number(s.weight) || 0)));
    return res.json({ sessions: r.rows.map((x: any) => ({ workoutId: x.id, date: x.d, sets: x.sets })), best }), true;
  }

  // ── GET /prs ──
  if (path === "/prs" && method === "GET") {
    const r = await pool.query(
      `SELECT DISTINCT ON (lower(e->>'name')) e->>'name' AS name, (s->>'weight')::float AS weight, (s->>'reps')::int AS reps,
              ${WORKOUT_DATE_SQL.replace(/local_date|completed_at/g, (m) => "w." + m)} AS d
         FROM workouts w, jsonb_array_elements(COALESCE(w.details->'exercises','[]'::jsonb)) e, jsonb_array_elements(e->'sets') s
        WHERE w.user_id = $1 AND (s->>'weight')::float > 0
        ORDER BY lower(e->>'name'), (s->>'weight')::float DESC, (s->>'reps')::int DESC`,
      [uid],
    );
    return res.json({ prs: r.rows.map((p: any) => ({ exercise: p.name, weight: p.weight, reps: p.reps, date: p.d })) }), true;
  }

  // ── /meals ──
  if (path === "/meals") {
    if (method === "GET") {
      const r = await pool.query(
        "SELECT id, name, items, protein_g, carbs_g, fat_g, calories, source, thumb, created_at FROM meals WHERE user_id = $1 AND local_date = $2 ORDER BY created_at ASC",
        [uid, today],
      );
      const row = (await pool.query("SELECT protein_goal_g, weight_lbs, share_food FROM users WHERE id = $1", [uid])).rows[0];
      return res.json({
        date: today,
        meals: r.rows.map((m: any) => ({ id: m.id, name: m.name, items: m.items, protein: Math.round(m.protein_g), carbs: Math.round(m.carbs_g), fat: Math.round(m.fat_g), calories: Math.round(m.calories), source: m.source, thumb: m.thumb || null, createdAt: m.created_at })),
        totals: await nutritionTotals(pool, uid, today),
        proteinGoal: proteinGoalFor(row, row.weight_lbs ? Number(row.weight_lbs) : null),
        shareFood: row.share_food !== false,
      }), true;
    }
    if (method === "POST" || method === "PATCH") {
      const name = String(body.name || "Meal").trim().slice(0, 80) || "Meal";
      const items = (Array.isArray(body.items) ? body.items : []).slice(0, 20).map((i: any) => ({
        name: String(i?.name || "").slice(0, 60), portion: String(i?.portion || "").slice(0, 40),
        protein: num(i?.protein, 500), carbs: num(i?.carbs, 1000), fat: num(i?.fat, 500), calories: num(i?.calories, 6000),
      }));
      const sum = (k: string) => items.reduce((s: number, i: any) => s + i[k], 0);
      const p = items.length ? sum("protein") : num(body.protein, 500);
      const cb = items.length ? sum("carbs") : num(body.carbs, 1000);
      const f = items.length ? sum("fat") : num(body.fat, 500);
      const k = items.length ? sum("calories") : body.calories != null && body.calories !== "" ? num(body.calories, 6000) : Math.round(p * 4 + cb * 4 + f * 9);
      const source = body.source === "ai" ? "ai" : "manual";
      if (method === "PATCH") {
        const day = (await pool.query("SELECT local_date FROM meals WHERE user_id = $1 AND id = $2", [uid, Number(q.id || body.id)])).rows[0]?.local_date;
        const before = day ? (await nutritionTotals(pool, uid, day)).protein : 0;
        const r = await pool.query(
          "UPDATE meals SET name=$1, items=$2::jsonb, protein_g=$3, carbs_g=$4, fat_g=$5, calories=$6 WHERE user_id=$7 AND id=$8 RETURNING id",
          [name, JSON.stringify(items), p, cb, f, k, uid, Number(q.id || body.id)],
        );
        if (!r.rows.length) return res.status(404).json({ error: "Meal not found" }), true;
        return res.json({ ok: true, meal: { id: r.rows[0].id, name, protein: Math.round(p) }, goalHit: await syncProteinGoalPost(pool, uid, day, body.clientToday, before) }), true;
      }
      const thumb = typeof body.thumb === "string" && body.thumb.length < 80_000 && /^data:image\/jpeg;base64,\/9j\/[A-Za-z0-9+/]+={0,2}$/.test(body.thumb) ? body.thumb : null;
      const before = (await nutritionTotals(pool, uid, today)).protein;
      const r = await pool.query(
        "INSERT INTO meals (user_id, local_date, name, items, protein_g, carbs_g, fat_g, calories, source, thumb) VALUES ($1,$2,$3,$4::jsonb,$5,$6,$7,$8,$9,$10) RETURNING id",
        [uid, today, name, JSON.stringify(items), p, cb, f, k, source, thumb],
      );
      const goalHit = await syncProteinGoalPost(pool, uid, today, body.clientToday, before);
      // Squads the app may offer to post this meal to. Empty when the user said never.
      const squads = (await pool.query(
        "SELECT g.id, g.name FROM groups g JOIN group_members gm ON gm.group_id = g.id JOIN users u ON u.id = gm.user_id WHERE gm.user_id = $1 AND u.share_food ORDER BY g.created_at ASC", [uid])).rows;
      return res.json({ ok: true, id: r.rows[0].id, meal: { id: r.rows[0].id, name, protein: Math.round(p) }, squads, totals: await nutritionTotals(pool, uid, today), goalHit }), true;
    }
    if (method === "DELETE") {
      const gone = await pool.query("DELETE FROM meals WHERE user_id = $1 AND id = $2 RETURNING local_date", [uid, Number(q.id)]);
      // A deletion can only take a post away, never create one.
      if (gone.rows.length) await syncProteinGoalPost(pool, uid, gone.rows[0].local_date, "", Infinity);
      return res.json({ ok: true }), true;
    }
  }

  // ── POST /meal-scan ──
  if (path === "/meal-scan" && method === "POST") {
    const image = String(body.image || "");
    if (!image.startsWith("data:image/")) return res.status(400).json({ error: "Invalid image" }), true;
    if (image.length > 4_000_000) return res.status(413).json({ error: "Photo too large" }), true;
    const hash = createHash("sha256").update(image).digest("hex");
    // Same photo already scanned? Return the cached result instead of paying again.
    const cached = await pool.query(
      "SELECT result FROM ai_usage WHERE user_id = $1 AND kind = 'meal_scan' AND input_hash = $2 AND ok = TRUE AND result IS NOT NULL ORDER BY created_at DESC LIMIT 1",
      [uid, hash],
    );
    if (cached.rows.length) return res.json({ ...cached.rows[0].result, cached: true }), true;
    const used = await pool.query(
      "SELECT COUNT(*)::int n FROM ai_usage WHERE user_id = $1 AND kind = 'meal_scan' AND ok = TRUE AND created_at > NOW() - INTERVAL '24 hours'",
      [uid],
    );
    if (used.rows[0].n >= MEAL_SCANS_PER_DAY) {
      return res.status(429).json({ error: `You've hit today's limit of ${MEAL_SCANS_PER_DAY} meal scans. You can still log meals manually.` }), true;
    }
    try {
      const out = await scanMeal(image);
      await pool.query(
        "INSERT INTO ai_usage (user_id, kind, input_hash, input_tokens, output_tokens, cost_usd, result, ok) VALUES ($1,'meal_scan',$2,$3,$4,$5,$6::jsonb,TRUE)",
        [uid, hash, out.inTok, out.outTok, out.cost, JSON.stringify(out.result)],
      );
      return res.json(out.result), true;
    } catch (e: any) {
      await pool.query("INSERT INTO ai_usage (user_id, kind, input_hash, ok) VALUES ($1,'meal_scan',$2,FALSE)", [uid, hash]).catch(() => {});
      return res.status(e?.status || 500).json({ error: e?.message || "Scan failed" }), true;
    }
  }

  // ── PATCH /nutrition-goal ──
  if (path === "/nutrition-goal" && (method === "PATCH" || method === "POST")) {
    if (body.proteinGoalG === null || body.proteinGoalG === "auto") {
      await pool.query("UPDATE users SET protein_goal_g = NULL WHERE id = $1", [uid]);
      return res.json({ ok: true, proteinGoal: null }), true;
    }
    const g = Math.round(Number(body.proteinGoalG));
    if (!Number.isFinite(g) || g < 20 || g > 500) return res.status(400).json({ error: "Protein goal must be 20–500 g" }), true;
    await pool.query("UPDATE users SET protein_goal_g = $1 WHERE id = $2", [g, uid]);
    return res.json({ ok: true, proteinGoal: g }), true;
  }

  // ── /transformation ── (reuses progress_scans; photos are private to the owner)
  if (path === "/transformation/photo" && method === "GET") {
    const r = await pool.query("SELECT photo FROM progress_scans WHERE user_id = $1 AND id = $2", [uid, Number(q.id)]);
    if (!r.rows.length) return res.status(404).json({ error: "Photo not found" }), true;
    res.setHeader("Cache-Control", "private, max-age=86400");
    return res.json({ id: Number(q.id), image: r.rows[0].photo }), true;
  }
  if (path === "/transformation") {
    if (method === "GET") {
      const r = await pool.query(
        `SELECT p.id, COALESCE(p.local_date, to_char(p.created_at AT TIME ZONE 'UTC','YYYY-MM-DD')) AS d, p.weight_lbs, p.created_at
           FROM progress_scans p WHERE p.user_id = $1 ORDER BY p.created_at ASC`,
        [uid],
      );
      // Attach the weigh-in closest to each photo date when the photo itself has none.
      const ws = (await pool.query("SELECT lbs, local_date FROM weight_entries WHERE user_id = $1", [uid])).rows;
      const photos = r.rows.map((p: any) => {
        let w = p.weight_lbs ? Number(p.weight_lbs) : null;
        if (w == null && ws.length) {
          const near = ws.map((x: any) => ({ lbs: Number(x.lbs), gap: Math.abs(daysBetween(x.local_date, p.d)) })).sort((a: any, b: any) => a.gap - b.gap)[0];
          if (near.gap <= 3) w = near.lbs;
        }
        return { id: p.id, date: p.d, weightLbs: w };
      });
      return res.json({ photos }), true;
    }
    if (method === "POST") {
      const image = String(body.image || "");
      if (!image.startsWith("data:image/")) return res.status(400).json({ error: "Invalid image" }), true;
      if (image.length > 3_000_000) return res.status(413).json({ error: "Photo too large" }), true;
      const w = (await pool.query("SELECT lbs FROM weight_entries WHERE user_id = $1 AND local_date = $2 LIMIT 1", [uid, today])).rows[0];
      const r = await pool.query(
        "INSERT INTO progress_scans (user_id, photo, status, local_date, weight_lbs) VALUES ($1,$2,'saved',$3,$4) RETURNING id",
        [uid, image, today, w ? Number(w.lbs) : null],
      );
      await pool.query("UPDATE users SET photo_prompt_snoozed_until = NULL WHERE id = $1", [uid]);
      return res.json({ ok: true, id: r.rows[0].id }), true;
    }
    if (method === "DELETE") {
      // Deleting a transformation photo is an explicit user action on their own photo.
      await pool.query("DELETE FROM progress_scans WHERE user_id = $1 AND id = $2", [uid, Number(q.id)]);
      return res.json({ ok: true }), true;
    }
  }

  // ── GET /squad ── real squad built from groups
  if (path === "/squad" && method === "GET") {
    return res.json(await squadPayload(c, uid, today)), true;
  }

  // ── POST /squad/encourage ──
  if (path === "/squad/encourage" && method === "POST") {
    const toId = Number(body.memberId);
    const shared = await pool.query(
      `SELECT a.group_id FROM group_members a JOIN group_members b ON a.group_id = b.group_id WHERE a.user_id = $1 AND b.user_id = $2 LIMIT 1`,
      [uid, toId],
    );
    if (!shared.rows.length) return res.status(403).json({ error: "Not in your squad" }), true;
    const to = (await pool.query("SELECT name FROM users WHERE id = $1", [toId])).rows[0];
    await pool.query(
      "INSERT INTO notifications (recipient_user_id, sender_user_id, type, payload) VALUES ($1,$2,'encouragement',$3::jsonb)",
      [toId, uid, JSON.stringify({ message: String(body.message || "Let's go! Get a workout in today.").slice(0, 140) })],
    );
    await pool.query(
      "INSERT INTO group_activity (group_id, user_id, activity_type, payload, bananas_earned) VALUES ($1,$2,'encouragement',$3::jsonb,0)",
      [shared.rows[0].group_id, uid, JSON.stringify({ toName: to?.name || "" })],
    );
    return res.json({ ok: true }), true;
  }


  // ── Squad chat (members only) ──
  if (path === "/squad/messages") {
    const gid = Number(q.groupId || body.groupId);
    if (!(await isMember(pool, gid, uid))) return res.status(403).json({ error: "You're not in this squad" }), true;
    if (method === "GET") {
      const r = await pool.query(
        `SELECT m.id, m.user_id, m.body, m.icon, m.created_at, u.name, u.profile_pic, p.width AS p_w, p.height AS p_h,
                a.id AS a_id, a.activity_type AS a_type, a.payload AS a_payload, a.created_at AS a_created, au.name AS a_name, ${ACTIVITY_NAMES_SQL} AS a_names
           FROM squad_messages m JOIN users u ON u.id = m.user_id
           LEFT JOIN squad_message_photos p ON p.message_id = m.id
           LEFT JOIN group_activity a ON a.id = m.reply_to_activity_id AND a.user_id NOT IN (SELECT blocked_id FROM user_blocks WHERE blocker_id = $2)
           LEFT JOIN users au ON au.id = a.user_id
          WHERE m.group_id = $1 AND m.deleted_at IS NULL AND m.hidden = FALSE
            AND m.user_id NOT IN (SELECT blocked_id FROM user_blocks WHERE blocker_id = $2)
            AND m.id NOT IN (SELECT message_id FROM content_reports WHERE reporter_id = $2 AND message_id IS NOT NULL)
          ORDER BY m.created_at DESC LIMIT 100`,
        [gid, uid],
      );
      return res.json({
        messages: r.rows.reverse().map((m: any) => ({
          id: m.id, userId: m.user_id, name: m.name || "Member", body: m.body, icon: m.icon,
          avatarUrl: m.profile_pic && String(m.profile_pic).length < 400_000 ? m.profile_pic : null,
          createdAt: m.created_at, isMe: m.user_id === uid,
          photo: m.p_w ? { w: m.p_w, h: m.p_h } : null,
          replyTo: m.a_id ? activityText(m.a_type, m.a_payload, m.a_name, m.a_created, m.a_names) || null : null,
        })),
      }), true;
    }
    if (method === "POST") {
      const icon = typeof body.icon === "string" && CHAT_ICONS.includes(body.icon) ? body.icon : null;
      const text = cleanText(String(body.body || "")).slice(0, 500);
      const image = body.image ? String(body.image) : null;
      if (!text && !icon && !image) return res.status(400).json({ error: "Type a message or pick an icon" }), true;
      if (image) {
        if (image.length > 2_000_000) return res.status(413).json({ error: "That photo is too large" }), true;
        if (!/^data:image\/jpeg;base64,\/9j\/[A-Za-z0-9+/]+={0,2}$/.test(image)) return res.status(400).json({ error: "That photo couldn't be read" }), true;
        const day = await pool.query("SELECT COUNT(*)::int n FROM squad_messages m JOIN squad_message_photos p ON p.message_id = m.id WHERE m.user_id = $1 AND m.created_at > NOW() - INTERVAL '24 hours'", [uid]);
        if (day.rows[0].n >= 30) return res.status(429).json({ error: "You've hit today's photo limit. Try again tomorrow." }), true;
      }
      const recent = await pool.query("SELECT COUNT(*)::int n FROM squad_messages WHERE user_id = $1 AND created_at > NOW() - INTERVAL '1 minute'", [uid]);
      if (recent.rows[0].n >= 20) return res.status(429).json({ error: "Slow down a little. Try again in a minute." }), true;
      // Replies can only point at a post in this same squad.
      const replyId = Number(body.replyToActivityId) || null;
      const target = replyId ? (await pool.query("SELECT id FROM group_activity WHERE id = $1 AND group_id = $2", [replyId, gid])).rows[0]?.id ?? null : null;
      const side = (v: any) => Math.min(4000, Math.max(1, Math.round(Number(v)) || 1000));
      // One statement, so a message never lands without its photo.
      const r = image
        ? await pool.query(
            `WITH m AS (INSERT INTO squad_messages (group_id, user_id, body, icon, reply_to_activity_id) VALUES ($1,$2,$3,$4,$5) RETURNING id)
             INSERT INTO squad_message_photos (message_id, image, width, height) SELECT id, $6, $7, $8 FROM m RETURNING message_id AS id`,
            [gid, uid, text, icon, target, image, side(body.width), side(body.height)])
        : await pool.query("INSERT INTO squad_messages (group_id, user_id, body, icon, reply_to_activity_id) VALUES ($1,$2,$3,$4,$5) RETURNING id", [gid, uid, text, icon, target]);
      return res.json({ ok: true, id: r.rows[0].id }), true;
    }
    if (method === "DELETE") {
      // Soft delete, own messages only.
      const gone = await pool.query("UPDATE squad_messages SET deleted_at = NOW() WHERE id = $1 AND user_id = $2 AND group_id = $3 RETURNING id", [Number(q.id), uid, gid]);
      // Deleting your own photo really removes it, unless it was reported and still needs review.
      if (gone.rows.length) await pool.query("DELETE FROM squad_message_photos WHERE message_id = $1 AND NOT EXISTS (SELECT 1 FROM content_reports WHERE message_id = $1)", [gone.rows[0].id]);
      return res.json({ ok: true }), true;
    }
  }

  // ── One chat photo. Same rules as reading the message itself. ──
  if (path === "/squad/photo" && method === "GET") {
    const r = await pool.query(
      `SELECT p.image FROM squad_message_photos p JOIN squad_messages m ON m.id = p.message_id
        WHERE m.id = $1 AND m.deleted_at IS NULL AND m.hidden = FALSE
          AND EXISTS (SELECT 1 FROM group_members g WHERE g.group_id = m.group_id AND g.user_id = $2)
          AND m.user_id NOT IN (SELECT blocked_id FROM user_blocks WHERE blocker_id = $2)
          AND NOT EXISTS (SELECT 1 FROM content_reports c WHERE c.message_id = m.id AND c.reporter_id = $2)`,
      [Number(q.id) || 0, uid],
    );
    if (!r.rows.length) return res.status(404).json({ error: "Photo not found" }), true;
    res.setHeader("Cache-Control", "private, no-store");
    return res.json({ image: r.rows[0].image }), true;
  }

  // ── Report a message or member ──
  if (path === "/squad/report" && method === "POST") {
    const messageId = body.messageId ? Number(body.messageId) : null;
    let reportedUserId = body.userId ? Number(body.userId) : null;
    let isPhoto = false;
    if (messageId) {
      const m = (await pool.query("SELECT user_id, group_id FROM squad_messages WHERE id = $1", [messageId])).rows[0];
      if (!m || !(await isMember(pool, m.group_id, uid))) return res.status(404).json({ error: "Message not found" }), true;
      reportedUserId = m.user_id;
      isPhoto = (await pool.query("SELECT 1 FROM squad_message_photos WHERE message_id = $1", [messageId])).rows.length > 0;
    }
    if (!reportedUserId || reportedUserId === uid) return res.status(400).json({ error: "Nothing to report" }), true;
    await pool.query("INSERT INTO content_reports (reporter_id, message_id, reported_user_id, reason) VALUES ($1,$2,$3,$4)",
      [uid, messageId, reportedUserId, String(body.reason || "").slice(0, 300)]);
    // Two separate reports hide a message for everyone pending review. A photo is hidden on the first report.
    if (messageId) {
      const n = (await pool.query("SELECT COUNT(DISTINCT reporter_id)::int n FROM content_reports WHERE message_id = $1", [messageId])).rows[0].n;
      if (n >= 2 || isPhoto) await pool.query("UPDATE squad_messages SET hidden = TRUE WHERE id = $1", [messageId]);
    }
    // Tell the app owner in their in-app notifications (no email). The message
    // text and the reporter's name are left out on purpose; both stay in content_reports.
    try {
      const who = (await pool.query("SELECT name FROM users WHERE id = $1", [reportedUserId])).rows[0]?.name || "a member";
      const squad = messageId
        ? (await pool.query("SELECT g.name FROM squad_messages m JOIN groups g ON g.id = m.group_id WHERE m.id = $1", [messageId])).rows[0]?.name
        : null;
      const message = messageId ? `Report: a ${isPhoto ? "photo" : "message"} from ${who}${squad ? ` in ${squad}` : ""} was reported.` : `Report: ${who} was reported by a squad member.`;
      await pool.query(
        "INSERT INTO notifications (recipient_user_id, sender_user_id, type, payload) SELECT id, NULL, 'content_report', $2::jsonb FROM users WHERE lower(email) = $1",
        [OWNER_EMAIL, JSON.stringify({ message })],
      );
    } catch (e) { console.error("[report alert]", e); }
    return res.json({ ok: true }), true;
  }

  // ── Block / unblock a member (hides their messages and posts for you) ──
  if (path === "/squad/block") {
    const other = Number(body.userId || q.userId);
    if (!other || other === uid) return res.status(400).json({ error: "Invalid member" }), true;
    if (method === "POST") {
      await pool.query("INSERT INTO user_blocks (blocker_id, blocked_id) VALUES ($1,$2) ON CONFLICT DO NOTHING", [uid, other]);
      return res.json({ ok: true }), true;
    }
    if (method === "DELETE") {
      await pool.query("DELETE FROM user_blocks WHERE blocker_id = $1 AND blocked_id = $2", [uid, other]);
      return res.json({ ok: true }), true;
    }
  }

  // ── What gets shared with squads (all on by default; food is always asked first) ──
  if (path === "/squad/sharing" && (method === "PATCH" || method === "POST")) {
    if (typeof body.shareWeightLoss === "boolean") await pool.query("UPDATE users SET share_weight_loss = $1 WHERE id = $2", [body.shareWeightLoss, uid]);
    if (typeof body.shareProteinGoal === "boolean") await pool.query("UPDATE users SET share_protein_goal = $1 WHERE id = $2", [body.shareProteinGoal, uid]);
    if (typeof body.shareFood === "boolean") await pool.query("UPDATE users SET share_food = $1 WHERE id = $2", [body.shareFood, uid]);
    return res.json({ ok: true }), true;
  }

  // ── PR challenges ──
  if (path === "/squad/challenge") {
    const gid = Number(q.groupId || body.groupId);
    if (!(await isMember(pool, gid, uid))) return res.status(403).json({ error: "You're not in this squad" }), true;
    if (method === "GET") return res.json(await challengePayload(pool, gid, uid, today)), true;
    if (method === "POST") {
      const open = await pool.query("SELECT 1 FROM squad_challenges WHERE group_id = $1 AND status IN ('voting','active')", [gid]);
      if (open.rows.length) return res.status(409).json({ error: "This squad already has a challenge going" }), true;
      const options = Array.from(new Set<string>((Array.isArray(body.options) ? body.options : [])
        .map((o: any) => cleanText(String(o || "")).trim().slice(0, 60)).filter(Boolean))).slice(0, 4);
      if (options.length < 1) return res.status(400).json({ error: "Pick at least one lift" }), true;
      const dur = [7, 14, 30].includes(Number(body.durationDays)) ? Number(body.durationDays) : 7;
      const r = await pool.query("INSERT INTO squad_challenges (group_id, created_by, options, duration_days) VALUES ($1,$2,$3::jsonb,$4) RETURNING id",
        [gid, uid, JSON.stringify(options), dur]);
      // One option = nothing to vote on, start right away.
      if (options.length === 1) await startChallenge(pool, r.rows[0].id, today);
      return res.json({ ok: true, id: r.rows[0].id }), true;
    }
  }
  if (path === "/squad/challenge/vote" && method === "POST") {
    const ch = (await pool.query("SELECT * FROM squad_challenges WHERE id = $1", [Number(body.challengeId)])).rows[0];
    if (!ch || !(await isMember(pool, ch.group_id, uid))) return res.status(404).json({ error: "Challenge not found" }), true;
    if (ch.status !== "voting") return res.status(409).json({ error: "Voting is closed" }), true;
    const option = String(body.option || "");
    if (!ch.options.includes(option)) return res.status(400).json({ error: "Not an option" }), true;
    await pool.query(`INSERT INTO challenge_votes (challenge_id, user_id, option) VALUES ($1,$2,$3)
      ON CONFLICT (challenge_id, user_id) DO UPDATE SET option = EXCLUDED.option`, [ch.id, uid, option]);
    // Everyone has voted → start automatically.
    const counts = (await pool.query(
      "SELECT (SELECT COUNT(*)::int FROM group_members WHERE group_id = $1) members, (SELECT COUNT(*)::int FROM challenge_votes WHERE challenge_id = $2) votes",
      [ch.group_id, ch.id],
    )).rows[0];
    if (counts.votes >= counts.members) await startChallenge(pool, ch.id, today);
    return res.json({ ok: true }), true;
  }
  if ((path === "/squad/challenge/start" || path === "/squad/challenge/cancel") && method === "POST") {
    const ch = (await pool.query("SELECT * FROM squad_challenges WHERE id = $1", [Number(body.challengeId)])).rows[0];
    if (!ch || !(await isMember(pool, ch.group_id, uid))) return res.status(404).json({ error: "Challenge not found" }), true;
    if (ch.created_by !== uid) return res.status(403).json({ error: "Only the person who set up the challenge can do that" }), true;
    if (path.endsWith("/start")) {
      if (ch.status !== "voting") return res.status(409).json({ error: "Already started" }), true;
      await startChallenge(pool, ch.id, today);
    } else {
      if (!["voting", "active"].includes(ch.status)) return res.status(409).json({ error: "Challenge is over" }), true;
      await pool.query("UPDATE squad_challenges SET status = 'cancelled' WHERE id = $1", [ch.id]);
    }
    return res.json({ ok: true }), true;
  }

  return false;
}
