// Single API router for all Flexin endpoints
// Consolidates everything into one Vercel function to stay within the 12-function limit

import type { VercelRequest, VercelResponse } from "@vercel/node";
import { Pool } from "pg";
import { handleV2, ensureV2Tables, saveWeighIn, emitToSquads, detectPRs, normalizeCategory, CATEGORY_LABEL } from "./_v2.js";

// Muscle activation model (inlined to ensure Vercel bundles it).
// Source data: client/src/data/muscleContribution.json + MUSCLE_MODEL.md.
const MUSCLE_MAP: Record<string, Record<string, number>> = {
  bench_press: { chest: 55, shoulders: 20, triceps: 22, core_abs: 3 },
  incline_bench_press: { chest: 45, shoulders: 28, triceps: 22, core_abs: 5 },
  push_up: { chest: 50, shoulders: 18, triceps: 22, core_abs: 10 },
  overhead_press: { shoulders: 55, triceps: 25, chest: 8, back: 7, core_abs: 5 },
  dumbbell_shoulder_press: { shoulders: 58, triceps: 22, chest: 8, core_abs: 7, back: 5 },
  lateral_raise: { shoulders: 85, back: 10, triceps: 5 },
  pull_up: { back: 55, biceps: 25, shoulders: 10, core_abs: 7, forearms: 3 },
  lat_pulldown: { back: 55, biceps: 22, shoulders: 12, core_abs: 6, forearms: 5 },
  barbell_row: { back: 60, biceps: 20, shoulders: 10, core_abs: 7, forearms: 3 },
  dumbbell_row: { back: 58, biceps: 22, shoulders: 10, core_abs: 7, forearms: 3 },
  face_pull: { shoulders: 55, back: 35, biceps: 8, forearms: 2 },
  biceps_curl: { biceps: 75, forearms: 15, shoulders: 10 },
  hammer_curl: { biceps: 45, forearms: 40, shoulders: 15 },
  triceps_pushdown: { triceps: 85, forearms: 10, shoulders: 5 },
  triceps_extension: { triceps: 88, shoulders: 7, forearms: 5 },
  dips: { triceps: 40, chest: 35, shoulders: 20, core_abs: 5 },
  back_squat: { quads: 45, glutes: 28, hamstrings: 10, core_abs: 10, back: 5, calves: 2 },
  front_squat: { quads: 50, glutes: 24, hamstrings: 8, core_abs: 10, back: 6, calves: 2 },
  leg_press: { quads: 55, glutes: 25, hamstrings: 8, calves: 7, core_abs: 5 },
  lunge: { quads: 42, glutes: 28, hamstrings: 12, core_abs: 10, calves: 5, back: 3 },
  bulgarian_split_squat: { quads: 44, glutes: 28, hamstrings: 12, core_abs: 10, calves: 4, back: 2 },
  conventional_deadlift: { back: 28, glutes: 22, hamstrings: 20, quads: 18, core_abs: 7, forearms: 5 },
  romanian_deadlift: { hamstrings: 38, glutes: 28, back: 22, core_abs: 7, forearms: 5 },
  hip_thrust: { glutes: 60, hamstrings: 22, quads: 12, core_abs: 6 },
  glute_bridge: { glutes: 55, hamstrings: 25, quads: 12, core_abs: 8 },
  hamstring_curl: { hamstrings: 80, calves: 12, glutes: 8 },
  leg_extension: { quads: 92, core_abs: 5, calves: 3 },
  calf_raise: { calves: 92, core_abs: 5, hamstrings: 3 },
  plank: { core_abs: 80, back: 12, shoulders: 5, quads: 3 },
  hanging_leg_raise: { core_abs: 70, back: 10, forearms: 10, shoulders: 5, quads: 5 },
  cable_crunch: { core_abs: 82, back: 10, shoulders: 5, forearms: 3 },
  russian_twist: { core_abs: 80, back: 12, shoulders: 5, forearms: 3 },
};
const MUSCLE_GROUP_AGG: Record<string, string> = {
  chest: "chest", back: "back", shoulders: "shoulders",
  biceps: "arms", triceps: "arms", forearms: "arms",
  quads: "legs", glutes: "legs", hamstrings: "legs", calves: "legs",
  core_abs: "core",
};
function normalizeExerciseKey(name: string): string | null {
  const k = (name || "").toLowerCase().trim().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "");
  if (!k) return null;
  if (MUSCLE_MAP[k]) return k;
  const stripped = k.replace(/^(barbell|dumbbell|machine|cable|bb|db)_/, "");
  if (MUSCLE_MAP[stripped]) return stripped;
  for (const key of Object.keys(MUSCLE_MAP)) {
    if (k.includes(key) || key.includes(k)) return key;
  }
  return null;
}
async function computeMuscleGroups(pool: any, userId: number) {
  const GROUPS = [
    { key: "chest",     label: "Chest" },
    { key: "back",      label: "Back" },
    { key: "legs",      label: "Legs" },
    { key: "shoulders", label: "Shoulders" },
    { key: "arms",      label: "Arms" },
    { key: "core",      label: "Core" },
  ];
  const WEEKLY_TARGET = 200;
  try {
    const r = await pool.query(
      `SELECT exercise_names, completed_at FROM workouts
       WHERE user_id = $1 AND completed_at >= NOW() - INTERVAL '7 days'`,
      [userId]
    );
    const totals: Record<string, number> = { chest: 0, back: 0, legs: 0, shoulders: 0, arms: 0, core: 0 };
    const lastSeen: Record<string, Date | null> = { chest: null, back: null, legs: null, shoulders: null, arms: null, core: null };
    for (const row of r.rows || []) {
      let names: string[] = [];
      try {
        names = typeof row.exercise_names === "string" ? JSON.parse(row.exercise_names) : (row.exercise_names || []);
      } catch { names = []; }
      const completedAt = row.completed_at ? new Date(row.completed_at) : null;
      for (const raw of names) {
        const key = normalizeExerciseKey(raw);
        if (!key) continue;
        const muscles = MUSCLE_MAP[key];
        for (const [muscle, pct] of Object.entries(muscles)) {
          const group = MUSCLE_GROUP_AGG[muscle];
          if (!group) continue;
          totals[group] = (totals[group] || 0) + (pct as number);
          if (completedAt && (!lastSeen[group] || completedAt > (lastSeen[group] as Date))) {
            lastSeen[group] = completedAt;
          }
        }
      }
    }
    const now = Date.now();
    return GROUPS.map((g) => {
      const progress = Math.max(0, Math.min(100, Math.round((totals[g.key] / WEEKLY_TARGET) * 100)));
      let streakDays = 0;
      const seen = lastSeen[g.key];
      if (seen) {
        const days = Math.floor((now - seen.getTime()) / (1000 * 60 * 60 * 24));
        streakDays = Math.max(0, 7 - days);
      }
      return { key: g.key, label: g.label, progress, streakDays };
    });
  } catch (e) {
    console.error("[computeMuscleGroups] failed", e);
    return GROUPS.map((g) => ({ key: g.key, label: g.label, progress: 0, streakDays: 0 }));
  }
}

// Returns the day-of-week ("Mon", "Tue", ...) each muscle group was last
// trained in the CURRENT calendar week (Sunday is the start of the new week).
// Returns null when the muscle has not been hit yet this week.
async function computeMuscleWeekDays(pool: any, userId: number, tz: string = "America/Chicago") {
  const GROUPS = ["chest", "back", "legs", "shoulders", "arms", "core"];
  const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  const out: Record<string, string | null> = { chest: null, back: null, legs: null, shoulders: null, arms: null, core: null };
  try {
    // Week starts Sunday. Find the most recent Sunday 00:00 in the user's tz.
    // Use a SQL filter to get only workouts since that Sunday.
    const r = await pool.query(
      `SELECT exercise_names, completed_at
       FROM workouts
       WHERE user_id = $1
         AND completed_at >= date_trunc('week', NOW() AT TIME ZONE $2) - INTERVAL '1 day'
       ORDER BY completed_at ASC`,
      [userId, tz]
    );
    // date_trunc('week') in PG is Monday; subtract 1 day to get Sunday.
    for (const row of r.rows || []) {
      let names: string[] = [];
      try {
        names = typeof row.exercise_names === "string" ? JSON.parse(row.exercise_names) : (row.exercise_names || []);
      } catch { names = []; }
      const ts: Date | null = row.completed_at ? new Date(row.completed_at) : null;
      if (!ts) continue;
      // Defensive: confirm this row is in the current Sun..Sat window in tz.
      const now = new Date();
      const dow = now.getDay(); // 0=Sun .. 6=Sat (local server, but we already filtered in SQL)
      const startOfWeek = new Date(now.getTime() - dow * 86400000);
      startOfWeek.setHours(0, 0, 0, 0);
      if (ts < startOfWeek) continue;
      const day = DAYS[ts.getDay()];
      for (const raw of names) {
        const key = normalizeExerciseKey(raw);
        if (!key) continue;
        const muscles = MUSCLE_MAP[key];
        // Only stamp the weekday for muscles this exercise PRIMARILY trains.
        // Threshold: ≥ 40% activation. This means Bench Press (chest 55, tris 22,
        // shoulders 20) only stamps "chest"; Lat Pulldown (back 55, bis 22)
        // only stamps "back" — biceps stays unstamped unless the user did
        // a real biceps-direct lift (curls, hammer curl, etc.) that day.
        // Plus: pick the SINGLE highest-activation muscle when multiple are
        // ≥ 40, so we never double-stamp two groups from one exercise.
        const PRIMARY_THRESHOLD = 40;
        let topGroup: string | null = null;
        let topPct = 0;
        for (const [muscle, pctRaw] of Object.entries(muscles)) {
          const pct = pctRaw as number;
          if (pct < PRIMARY_THRESHOLD) continue;
          const group = MUSCLE_GROUP_AGG[muscle];
          if (!group) continue;
          if (pct > topPct) { topPct = pct; topGroup = group; }
        }
        if (topGroup) {
          out[topGroup] = day; // last writer wins (rows are ASC by date)
        }
      }
    }
  } catch (e) {
    console.error("[computeMuscleWeekDays] failed", e);
  }
  return GROUPS.reduce<Record<string, string | null>>((acc, g) => { acc[g] = out[g]; return acc; }, {});
}

// Stripe is loaded dynamically per-request to avoid bundling issues
// Using require() at module level - Vercel bundles this fine at runtime

// ── DB helpers ──────────────────────────────────────────────────────────────

const TEST_ACCOUNTS = ["mdore06@gmail.com", "michaelpatrick2335@gmail.com", "appreview@flexinapp.com"];

function makePool() {
  return new Pool({
    connectionString: process.env.DATABASE_URL || process.env.POSTGRES_URL,
    ssl: { rejectUnauthorized: false },
    max: 3,
  });
}

async function ensureTables(pool: Pool) {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS users (
      id SERIAL PRIMARY KEY, email TEXT UNIQUE,
      name TEXT NOT NULL DEFAULT 'Seeker', tier TEXT NOT NULL DEFAULT 'newbie',
      level INTEGER NOT NULL DEFAULT 1, bananas INTEGER NOT NULL DEFAULT 0,
      total_sessions INTEGER NOT NULL DEFAULT 0, total_seconds_meditated INTEGER NOT NULL DEFAULT 0,
      streak_days INTEGER NOT NULL DEFAULT 0, last_session_date TEXT,
      is_premium BOOLEAN NOT NULL DEFAULT FALSE, free_sessions_used INTEGER NOT NULL DEFAULT 0,
      profile_pic TEXT, active_music_track TEXT, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE TABLE IF NOT EXISTS meditation_sessions (
      id SERIAL PRIMARY KEY, user_id INTEGER NOT NULL, level INTEGER NOT NULL,
      tier TEXT NOT NULL, duration_seconds INTEGER NOT NULL, completed_at TEXT NOT NULL,
      bananas_earned INTEGER NOT NULL DEFAULT 1
    );
    CREATE TABLE IF NOT EXISTS journal_entries (
      id SERIAL PRIMARY KEY, user_id INTEGER NOT NULL, level INTEGER NOT NULL,
      tier TEXT NOT NULL, entry TEXT NOT NULL, created_at TEXT NOT NULL
    );
    -- Tribe / Groups feature (v1.1)
    CREATE TABLE IF NOT EXISTS groups (
      id SERIAL PRIMARY KEY,
      name TEXT NOT NULL,
      join_code TEXT UNIQUE NOT NULL,
      image_url TEXT,
      created_by_user_id INTEGER NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE TABLE IF NOT EXISTS group_members (
      id SERIAL PRIMARY KEY,
      group_id INTEGER NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      joined_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE(group_id, user_id)
    );
    CREATE TABLE IF NOT EXISTS group_activity (
      id SERIAL PRIMARY KEY,
      group_id INTEGER NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL,
      activity_type TEXT NOT NULL, -- session_complete | level_up | streak | challenge_complete
      payload JSONB NOT NULL DEFAULT '{}'::jsonb,
      bananas_earned INTEGER NOT NULL DEFAULT 0,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS idx_group_activity_group_time
      ON group_activity (group_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_group_members_user
      ON group_members (user_id);
    CREATE TABLE IF NOT EXISTS activity_reactions (
      id SERIAL PRIMARY KEY,
      activity_id INTEGER NOT NULL REFERENCES group_activity(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL,
      icon TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE(activity_id, user_id, icon)
    );
    CREATE INDEX IF NOT EXISTS idx_reactions_activity ON activity_reactions (activity_id);
    CREATE TABLE IF NOT EXISTS notifications (
      id SERIAL PRIMARY KEY,
      recipient_user_id INTEGER NOT NULL,
      sender_user_id INTEGER,
      type TEXT NOT NULL,            -- 'reaction' for now
      payload JSONB NOT NULL DEFAULT '{}'::jsonb,
      read_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS idx_notif_recipient_time ON notifications (recipient_user_id, created_at DESC);
    -- Track which group is each user's currently selected one (single row per user).
    -- We store it on the users table so it's loaded with the user object.
    ALTER TABLE users ADD COLUMN IF NOT EXISTS active_group_id INTEGER;
    -- Tribe code stashed at web signup; consumed by the native app on first launch
    ALTER TABLE users ADD COLUMN IF NOT EXISTS pending_join_code TEXT;
    -- Flexin profile fields (added during onboarding flow)
    ALTER TABLE users ADD COLUMN IF NOT EXISTS sex TEXT;
    ALTER TABLE users ADD COLUMN IF NOT EXISTS theme_override TEXT;
    ALTER TABLE users ADD COLUMN IF NOT EXISTS is_trainer BOOLEAN DEFAULT FALSE;
    ALTER TABLE users ADD COLUMN IF NOT EXISTS age INTEGER;
    ALTER TABLE users ADD COLUMN IF NOT EXISTS weight_lbs REAL;
    ALTER TABLE users ADD COLUMN IF NOT EXISTS avatar_body_type TEXT;
    ALTER TABLE users ADD COLUMN IF NOT EXISTS goal_avatar_body_type TEXT;
    -- Flexin progression fields (mirror what the Home dashboard expects)
    ALTER TABLE users ADD COLUMN IF NOT EXISTS form_level INTEGER NOT NULL DEFAULT 1;
    ALTER TABLE users ADD COLUMN IF NOT EXISTS form_rank TEXT NOT NULL DEFAULT 'Newbie';
    ALTER TABLE users ADD COLUMN IF NOT EXISTS xp INTEGER NOT NULL DEFAULT 0;
    ALTER TABLE users ADD COLUMN IF NOT EXISTS xp_to_next INTEGER NOT NULL DEFAULT 100;
    -- Home hero photo is a SEPARATE image from profile_pic (the head-shot
    -- shown in Profile tab). The user explicitly picks a progress photo from
    -- the Home screen to set as their hero/full-body image. profile_pic
    -- should NOT bleed into the home avatar anymore.
    ALTER TABLE users ADD COLUMN IF NOT EXISTS home_photo TEXT;
    -- Flexin workouts log. One row per completed workout. The Home dashboard
    -- tiles "TRAINING DAYS" and "TOTAL WORKOUTS" are computed from this table
    -- (per-user, current calendar month).
    CREATE TABLE IF NOT EXISTS workouts (
      id SERIAL PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      category TEXT NOT NULL,
      exercise_names JSONB NOT NULL DEFAULT '[]'::jsonb,
      duration_seconds INTEGER NOT NULL DEFAULT 0,
      notes TEXT,
      completed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS idx_workouts_user_time
      ON workouts (user_id, completed_at DESC);

    -- Progress scans. Each row is one weekly full-body photo the user takes.
    -- We store the original photo column (base64 data URL) and optionally the
    -- AI render column (Gemini output). Persistence was added in response to
    -- the bug where photos disappeared after the Keep It confirmation because
    -- the previous implementation only updated the client query cache.
    CREATE TABLE IF NOT EXISTS progress_scans (
      id SERIAL PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      photo TEXT NOT NULL,
      render TEXT,
      status TEXT NOT NULL DEFAULT 'saved',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS idx_progress_scans_user_time
      ON progress_scans (user_id, created_at DESC);

    -- User-defined custom workout days that appear alongside the built-in
    -- Push/Pull/Legs tiles on the LogWorkout grid. Server-backed so the
    -- list survives device reinstalls + syncs across devices (previously
    -- localStorage-only).
    CREATE TABLE IF NOT EXISTS custom_workout_days (
      id SERIAL PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      key TEXT NOT NULL,
      name TEXT NOT NULL,
      summary TEXT NOT NULL DEFAULT 'Custom day',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE (user_id, key)
    );
    CREATE INDEX IF NOT EXISTS idx_custom_workout_days_user
      ON custom_workout_days (user_id, created_at ASC);
  `);
}

// ── Workout dashboard stats ─────────────────────────────────────────────────
// Computes the "This month" tiles shown on Home: TRAINING DAYS is the count
// of distinct calendar days with at least one logged workout, TOTAL WORKOUTS
// is the count of workout rows. Both are scoped to the current calendar
// month in UTC and to the given user. Safe to call even if the workouts
// table is brand new (returns zeros).
async function computeMonthStats(pool: any, userId: number) {
  try {
    const r = await pool.query(
      `SELECT
         COUNT(*)::int AS total_workouts,
         COUNT(DISTINCT (completed_at AT TIME ZONE 'UTC')::date)::int AS training_days
       FROM workouts
       WHERE user_id = $1
         AND completed_at >= date_trunc('month', NOW())
         AND completed_at <  date_trunc('month', NOW()) + INTERVAL '1 month'`,
      [userId]
    );
    const row = r.rows[0] || {};
    return {
      trainingDays: Number(row.training_days) || 0,
      totalWorkouts: Number(row.total_workouts) || 0,
      caloriesBurned: 0,
      avgFormScore: 0,
      unreadAlerts: 0,
    };
  } catch (e) {
    console.error("[computeMonthStats] failed", e);
    return { trainingDays: 0, totalWorkouts: 0, caloriesBurned: 0, avgFormScore: 0, unreadAlerts: 0 };
  }
}

// ── Group helpers ───────────────────────────────────────────────────────────

// Generate a short, friendly, non-confusing join code (no 0/O/1/I/L)
function generateJoinCode(len = 6): string {
  const alphabet = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
  let s = "";
  for (let i = 0; i < len; i++) s += alphabet[Math.floor(Math.random() * alphabet.length)];
  return s;
}

async function emitGroupActivity(
  pool: Pool,
  userId: number,
  activityType: string,
  payload: Record<string, any>,
  bananasEarned = 0,
) {
  // Fan out to every group the user belongs to. Cheap because each user
  // is in a small number of groups.
  const memberships = await pool.query(
    "SELECT group_id FROM group_members WHERE user_id = $1",
    [userId],
  );
  for (const m of memberships.rows) {
    await pool.query(
      `INSERT INTO group_activity (group_id, user_id, activity_type, payload, bananas_earned)
       VALUES ($1, $2, $3, $4::jsonb, $5)`,
      [m.group_id, userId, activityType, JSON.stringify(payload), bananasEarned],
    );
  }
}

function rowToUser(row: any) {
  return {
    id: row.id, email: row.email ?? null, name: row.name, tier: row.tier,
    level: row.level, bananas: row.bananas, totalSessions: row.total_sessions,
    totalSecondsMediated: row.total_seconds_meditated, streakDays: row.streak_days,
    lastSessionDate: row.last_session_date ?? null, isPremium: row.is_premium,
    freeSessionsUsed: row.free_sessions_used, profilePic: row.profile_pic ?? null,
    activeMusicTrack: row.active_music_track ?? null,
    pendingJoinCode: row.pending_join_code ?? null,
    sex: row.sex ?? null,
    themeOverride: row.theme_override ?? null,
    isTrainer: row.is_trainer ?? false,
    age: row.age ?? null,
    weightLbs: row.weight_lbs ?? null,
    weightGoal: row.weight_goal ?? null,
    heightIn: row.height_in ?? null,
    avatarBodyType: row.avatar_body_type ?? null,
    goalAvatarBodyType: row.goal_avatar_body_type ?? null,
    formLevel: row.form_level ?? 1,
    formRank: row.form_rank ?? "Newbie",
    xp: row.xp ?? 0,
    xpToNext: row.xp_to_next ?? 100,
    homePhoto: row.home_photo ?? null,
  };
}

function getEmail(req: VercelRequest): string | null {
  const raw = req.headers["x-user-email"];
  const val = Array.isArray(raw) ? raw[0] : raw;
  return val ? val.trim().toLowerCase() : null;
}

async function getOrCreate(pool: Pool, email: string | null) {
  if (email) {
    const r = await pool.query("SELECT * FROM users WHERE email = $1", [email]);
    if (r.rows.length > 0) {
      const u = r.rows[0];
      // TestFlight beta bypass: auto-grant premium on any GET as well, in
      // case the user was created on an old build that didn't set it.
      if (!u.is_premium) {
        const upd = await pool.query("UPDATE users SET is_premium = TRUE WHERE id = $1 RETURNING *", [u.id]);
        return upd.rows[0];
      }
      return u;
    }
    const isPremium = TEST_ACCOUNTS.includes(email);
    const r2 = await pool.query(
      `INSERT INTO users (email, is_premium) VALUES ($1, $2) ON CONFLICT (email) DO UPDATE SET email=EXCLUDED.email RETURNING *`,
      [email, isPremium]
    );
    return r2.rows[0];
  }
  const r = await pool.query("SELECT * FROM users WHERE email IS NULL ORDER BY id LIMIT 1");
  if (r.rows.length > 0) return r.rows[0];
  const r2 = await pool.query("INSERT INTO users DEFAULT VALUES RETURNING *");
  return r2.rows[0];
}

const COL_MAP: Record<string, string> = {
  name: "name", tier: "tier", level: "level", bananas: "bananas",
  totalSessions: "total_sessions", totalSecondsMediated: "total_seconds_meditated",
  streakDays: "streak_days", lastSessionDate: "last_session_date",
  isPremium: "is_premium", freeSessionsUsed: "free_sessions_used",
  profilePic: "profile_pic", homePhoto: "home_photo", activeMusicTrack: "active_music_track", email: "email",
  activeGroupId: "active_group_id",
  sex: "sex", themeOverride: "theme_override", isTrainer: "is_trainer",
  age: "age", weightLbs: "weight_lbs", weightGoal: "weight_goal", heightIn: "height_in", avatarBodyType: "avatar_body_type",
  goalAvatarBodyType: "goal_avatar_body_type",
  formLevel: "form_level", formRank: "form_rank", xp: "xp", xpToNext: "xp_to_next",
};

async function updateUser(pool: Pool, id: number, fields: Record<string, any>) {
  const sets: string[] = []; const vals: any[] = []; let idx = 1;
  for (const [k, v] of Object.entries(fields)) {
    if (COL_MAP[k]) { sets.push(`${COL_MAP[k]} = $${idx++}`); vals.push(v); }
  }
  if (!sets.length) { const r = await pool.query("SELECT * FROM users WHERE id = $1", [id]); return r.rows[0]; }
  vals.push(id);
  const r = await pool.query(`UPDATE users SET ${sets.join(", ")} WHERE id = $${idx} RETURNING *`, vals);
  return r.rows[0];
}

// ── Main handler ─────────────────────────────────────────────────────────────

export default async function handler(req: VercelRequest, res: VercelResponse) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, x-user-email");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, PATCH, DELETE, OPTIONS");
  if (req.method === "OPTIONS") return res.status(200).end();

  // Route based on query param (Vercel passes path as ?path=...)
  // In Vercel, /api/[...slug] would be req.query.slug
  // Since this is api/index.ts, the URL path after /api/ needs routing
  const url = req.url || "";
  const path = url.split("?")[0].replace(/^\/api/, "");
  const method = req.method || "GET";

  // GET /api/app-store: is Flexin on the App Store yet, and where. The website's
  // buttons use this, so they start working by themselves the day it's approved.
  if (path === "/app-store" && method === "GET") {
    let appUrl: string | null = null;
    try {
      const r = await fetch("https://itunes.apple.com/lookup?bundleId=com.flexinapp.fitness&country=us", { signal: AbortSignal.timeout(4000) });
      const link = r.ok ? ((await r.json()) as any)?.results?.[0]?.trackViewUrl : null;
      if (typeof link === "string" && link.startsWith("https://apps.apple.com/")) appUrl = link;
    } catch {}
    res.setHeader("Cache-Control", "public, s-maxage=600, stale-while-revalidate=3600");
    return res.status(200).json({ live: !!appUrl, url: appUrl });
  }

  const pool = makePool();
  try {
    await ensureTables(pool);
    const email = getEmail(req);

    // ── Flexin v2 simplified-app routes (home, weight, meals, squad, ...) ──
    if (await handleV2({ pool, req, res, path, method, email, getOrCreate })) return;

    // ── GET /api/user ────────────────────────────────────────────────────────
    if (path === "/user" || path === "" || path === "/") {
      if (method !== "GET" && method !== "PATCH") return res.status(405).json({ error: "Method not allowed" });
      if (method === "GET") {
        const row = await getOrCreate(pool, email);
        return res.json(rowToUser(row));
      }
      if (method === "PATCH") {
        const row = await getOrCreate(pool, email);
        await ensureV2Tables(pool);
        const b = { ...((req.body || {}) as Record<string, any>) };
        if (b.weightGoal !== undefined && !["gain", "lose", null].includes(b.weightGoal)) delete b.weightGoal;
        const updated = await updateUser(pool, row.id, b);
        // A weight saved here is a weigh-in too. Without this, someone who signs
        // up with an email that already has an account gets asked for it twice.
        const lbs = Number(b.weightLbs);
        if (lbs >= 40 && lbs <= 1000) {
          const day = (ms: number) => new Date(ms).toISOString().slice(0, 10);
          await saveWeighIn(pool, row.id, lbs, /^\d{4}-\d{2}-\d{2}$/.test(String(b.localDate || "")) ? String(b.localDate) : day(Date.now()));
          // Height + weight together means the create-profile form: same clean
          // first Home as a new account, with no photo prompt in week one.
          if (b.heightIn) await pool.query("UPDATE users SET photo_prompt_snoozed_until = $1 WHERE id = $2", [day(Date.now() + 7 * 86400000), row.id]);
        }
        return res.json(rowToUser(updated));
      }
    }

    // ── POST /api/signup ─────────────────────────────────────────────────────
    // In-app signup for iOS (Apple guideline 3.1.1 compliant — no payment
    // collected here, user gets free tier + paywall for IAP later).
    if (path === "/signup") {
      if (method !== "POST") return res.status(405).json({ error: "Method not allowed" });
      const signupEmail = ((req.body?.email as string) || "").trim().toLowerCase();
      const signupName = ((req.body?.name as string) || "").trim().slice(0, 60);
      const signupJoinCode = ((req.body?.joinCode as string) || "").trim().toUpperCase().slice(0, 10) || null;
      if (!signupEmail) return res.status(400).json({ error: "Email required" });
      if (!signupEmail.includes("@")) return res.status(400).json({ error: "Invalid email" });
      const existing = await pool.query("SELECT id FROM users WHERE email = $1", [signupEmail]);
      if (existing.rows.length > 0) {
        return res.status(409).json({ error: "An account already exists with this email. Please log in." });
      }
      await ensureV2Tables(pool);
      let user = await getOrCreate(pool, signupEmail);
      // TestFlight beta bypass: until the App Store IAP product is approved,
      // every new signup is auto-granted premium so the app routes straight
      // into Home after "Start Your Journey". The Paywall code already
      // contains an equivalent "notConfigured\" branch on the client — this
      // mirrors it on the server so a brand-new account never sees Paywall.
      if (!user.is_premium) {
        const upd = await pool.query(
          "UPDATE users SET is_premium = TRUE WHERE id = $1 RETURNING *",
          [user.id],
        );
        user = upd.rows[0];
      }
      // Persist display name from signup form (overrides the default 'Seeker').
      if (signupName) {
        const upd = await pool.query("UPDATE users SET name = $1 WHERE id = $2 RETURNING *", [signupName, user.id]);
        user = upd.rows[0];
      }
      // Stash the invite tribe code on the user record so the native app can
      // auto-join after first login. Only set if valid format.
      if (signupJoinCode && /^[A-Z0-9]{4,10}$/.test(signupJoinCode)) {
        const upd = await pool.query(
          "UPDATE users SET pending_join_code = $1 WHERE id = $2 RETURNING *",
          [signupJoinCode, user.id],
        );
        user = upd.rows[0];
      }
      // Persist the onboarding profile fields (sex / theme / trainer / age /
      // weight / avatar). Filtered through COL_MAP — unknown keys are dropped.
      const profilePatch: Record<string, any> = {};
      const b = (req.body || {}) as Record<string, any>;
      for (const k of ["sex", "themeOverride", "isTrainer", "age", "weightLbs", "weightGoal", "heightIn", "avatarBodyType"]) {
        if (b[k] !== undefined && b[k] !== null && b[k] !== "") profilePatch[k] = b[k];
      }
      if (profilePatch.weightGoal && !["gain", "lose"].includes(profilePatch.weightGoal)) delete profilePatch.weightGoal;
      if (Object.keys(profilePatch).length) {
        user = await updateUser(pool, user.id, profilePatch);
      }
      // Record the signup weight as the first weigh-in so Home's weight card
      // and protein target work from day one. Best-effort.
      const w0 = Number(b.weightLbs);
      if (w0 > 0) {
        try {
          const ld = /^\d{4}-\d{2}-\d{2}$/.test(String(b.localDate || "")) ? String(b.localDate) : new Date().toISOString().slice(0, 10);
          await pool.query("INSERT INTO weight_entries (user_id, lbs, local_date) VALUES ($1, $2, $3)", [user.id, Math.round(w0 * 10) / 10, ld]);
        } catch (e) { console.error("[signup] first weigh-in failed", e); }
      }
      // New accounts land on a clean Home: no progress-photo prompt in week one.
      try {
        const snooze = new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10);
        await pool.query("UPDATE users SET photo_prompt_snoozed_until = $1 WHERE id = $2", [snooze, user.id]);
      } catch {}
      return res.json(rowToUser(user));
    }

    // ── POST /api/login ──────────────────────────────────────────────────────
    if (path === "/login") {
      if (method !== "POST") return res.status(405).json({ error: "Method not allowed" });
      const loginEmail = ((req.body?.email as string) || "").trim().toLowerCase();
      if (!loginEmail) return res.status(400).json({ error: "Email required" });
      const r = await pool.query("SELECT * FROM users WHERE email = $1", [loginEmail]);
      let user;
      if (r.rows.length === 0) {
        // Auto-provision allow-listed test/reviewer accounts so the Apple
        // reviewer (and our internal test accounts) can sign in on a fresh
        // device without needing to go through the web signup flow.
        if (TEST_ACCOUNTS.includes(loginEmail)) {
          user = await getOrCreate(pool, loginEmail);
          const upd = await pool.query("UPDATE users SET is_premium = TRUE WHERE id = $1 RETURNING *", [user.id]);
          user = upd.rows[0];
        } else {
          return res.status(404).json({ error: "No account found with that email" });
        }
      } else {
        user = r.rows[0];
        // TestFlight beta bypass: auto-grant premium to ANY existing account
        // on login so users who signed up before the IAP product was ready
        // (and whose accounts were stranded at is_premium=false) can finally
        // get into the app. Same rationale as the /signup branch above.
        if (!user.is_premium) {
          const upd = await pool.query("UPDATE users SET is_premium = TRUE WHERE id = $1 RETURNING *", [user.id]);
          user = upd.rows[0];
        }
      }
      return res.json(rowToUser(user));
    }

    // GET /api/dashboard
    // Home screen payload. Returns the user profile plus sensible empty
    // defaults for the rich "stats" sections that don't yet have backing
    // tables. As workout logging / squad activity tables come online we will
    // hydrate these fields from real data; for now this unblocks the Home
    // screen so testers don't get stuck on a permanent "Loading...".
    if (path === "/dashboard") {
      if (method !== "GET") return res.status(405).json({ error: "Method not allowed" });
      if (!email) return res.status(401).json({ error: "Sign in required" });
      const row = await getOrCreate(pool, email);
      const u = rowToUser(row);
      const dashboard = {
        user: {
          id: u.id,
          name: u.name || "Friend",
          email: u.email,
          sex: u.sex || "unspecified",
          formLevel: u.formLevel,
          formRank: u.formRank,
          isPremium: u.isPremium,
          xp: u.xp,
          xpToNext: u.xpToNext,
          streakDays: u.streakDays,
          avatarBodyType: u.avatarBodyType,
          goalAvatarBodyType: u.goalAvatarBodyType,
          // Profile page (which reads from /api/dashboard) needs these.
          // Onboarding (NameEmail screen) collects age + weight and POSTs
          // them to /api/signup; without surfacing them here the Profile
          // tiles would always read "Add" even after the user typed them in.
          age: u.age,
          weightLbs: u.weightLbs,
          weightGoal: u.weightGoal,
          // Home hero photo: ONLY uses home_photo. profile_pic (head shot)
          // no longer bleeds onto the home avatar — the user picks the home
          // hero photo explicitly via the Home screen "Use progress photo"
          // button. Returned separately as profilePicUrl for callers that
          // need the head-shot specifically.
          avatarUrl: (u as any).homePhoto || null,
          profilePicUrl: u.profilePic || null,
        },
        muscleGroups: await computeMuscleGroups(pool, u.id),
        muscleGroupsMeta: {
          disclaimer: "These percentages are estimates based on published EMG research and may not reflect your individual biomechanics. Flexin's muscle activation scores are for motivational tracking only and are not medical or training advice.",
          windowDays: 7,
          version: "1.0.0",
        },
        bodyDeltas: await (async () => {
          const wd = await computeMuscleWeekDays(pool, u.id);
          // Overall % removed per user request — the muscle column now shows
          // just per-group weekday markers (Mon/Tue/...) with no aggregate.
          return [
            { key: "chest",     label: "Chest",     delta: 0, lastLiftedDay: wd.chest },
            { key: "back",      label: "Back",      delta: 0, lastLiftedDay: wd.back },
            { key: "legs",      label: "Legs",      delta: 0, lastLiftedDay: wd.legs },
            { key: "shoulders", label: "Shoulders", delta: 0, lastLiftedDay: wd.shoulders },
            { key: "arms",      label: "Arms",      delta: 0, lastLiftedDay: wd.arms },
            { key: "core",      label: "Core",      delta: 0, lastLiftedDay: wd.core },
          ];
        })(),
        energy: { percent: 100, message: "Fresh start — let's go" },
        weeklyScanDaysLeft: 7,
        monthStats: await computeMonthStats(pool, u.id),
        activeSquad: {
          id: 0, name: "", energy: 0, memberCount: 0,
          mvp: { userId: 0, name: "", contribution: 0 },
        },
        squadFeed: [],
        evolution: [],
        evolutionTimeline: [
          { key: "start",  label: "Start",   intensity: 0 },
          { key: "week1",  label: "Week 1",  intensity: 0 },
          { key: "month1", label: "Month 1", intensity: 0 },
          { key: "month3", label: "Month 3", intensity: 0 },
          { key: "goal",   label: "Goal",    intensity: 0 },
        ],
        coachMessage: `Welcome, ${u.name || "friend"}. Log your first workout to start your transformation.`,
        generatedAt: new Date().toISOString(),
      };
      return res.json(dashboard);
    }

    // ── GET /api/squad ──────────────────────────────────────────────────────
    // Squad tab payload. Returns a friendly empty/welcome state for users
    // who don't yet have a real squad set up. Wires up an inviting UI
    // instead of an indefinite loading spinner.
    if (path === "/squad") {
      if (method !== "GET") return res.status(405).json({ error: "Method not allowed" });
      if (!email) return res.status(401).json({ error: "Sign in required" });
      const row = await getOrCreate(pool, email);
      const u = rowToUser(row);
      const isFemale = u.sex === "female";
      const squadPayload = {
        squad: {
          id: 0,
          name: "Your Squad",
          memberCount: 1,
          streakDays: 0,
          energy: { percent: 100, message: "Invite friends to fire up the squad", trend: [50, 60, 70, 80, 90, 100], direction: "up" as const },
          members: [
            {
              name: u.name || "You",
              initials: ((u.name || "You")[0] || "Y").toUpperCase(),
              bg: "#3B82F6",
              // Show the Profile head shot on the Squad live-activity feed.
              // Squad avatars represent who's posting, so the head shot
              // (profile_pic) is the correct image here — NOT the Home hero.
              avatarUrl: u.profilePic || null,
              lastActiveAgo: "now",
            },
          ],
        },
        coach: { name: isFemale ? "Maxine" : "Max", sex: isFemale ? "female" as const : "male" as const, message: "Bring two friends in this week — squads of 3+ stay 4x more consistent.", cta: "Invite friends" },
        activity: [],
        reactions: ["fire", "clap", "eyes", "ghost"],
        aiInsight: { message: "Once your squad is rolling I'll flag inactive members here.", cta: "", inactiveMembers: [] },
        ghostMode: { members: [], message: "No ghosts yet.", cta: "" },
        mvp: { name: u.name || "You", workouts: 0, prs: 0, evolutionDelta: 0 },
        unreadNotifications: 0,
      };
      return res.json(squadPayload);
    }

    // ── POST /api/squad/react ──────────────────────────────────────────────
    // Lightweight acknowledgment endpoint. The Squad page fires these so the
    // client UI updates feel real; full APNs fan-out can land later.
    if (path === "/squad/react") {
      if (method !== "POST") return res.status(405).json({ error: "Method not allowed" });
      const body = (req.body as any) || {};
      return res.json({ ok: true, kind: body.kind || "", target: body.target || "" });
    }

    // ── POST /api/squad/flex ───────────────────────────────────────────────
    // "Flex" broadcasts your latest lift to the whole squad. Ack-only for now.
    if (path === "/squad/flex") {
      if (method !== "POST") return res.status(405).json({ error: "Method not allowed" });
      const body = (req.body as any) || {};
      return res.json({ ok: true, message: String(body.message || "") });
    }

    // ── GET /api/progress ───────────────────────────────────────────────────
    // Progress tab payload. Returns intro/onboarding state until the user
    // takes their first progress scan.
    if (path === "/progress") {
      if (method !== "GET") return res.status(405).json({ error: "Method not allowed" });
      if (!email) return res.status(401).json({ error: "Sign in required" });
      const row = await getOrCreate(pool, email);
      const u = rowToUser(row);
      const isFemale = u.sex === "female";

      // Pull the user's persisted scans (newest first). Keeping the limit
      // conservative (24) is plenty for the Recent Scans strip + Evolution
      // compare view, and keeps payload size sane.
      const scansRes = await pool.query(
        `SELECT id, photo, render, created_at
         FROM progress_scans
         WHERE user_id = $1
         ORDER BY created_at DESC
         LIMIT 24`,
        [row.id]
      );
      const scanRows: any[] = scansRes.rows || [];

      function dateLabelFor(d: Date): string {
        const now = new Date();
        const diffMs = now.getTime() - d.getTime();
        const days = Math.floor(diffMs / 86_400_000);
        if (days <= 0) return "Today";
        if (days === 1) return "Yesterday";
        if (days < 7) return `${days}d ago`;
        const weeks = Math.floor(days / 7);
        if (weeks < 5) return `${weeks}w ago`;
        const months = Math.floor(days / 30);
        return `${months}mo ago`;
      }

      const recentScans = scanRows.map((s, idx) => {
        const d = new Date(s.created_at);
        return {
          id: s.id,
          date: d.toISOString().slice(0, 10),
          dateLabel: dateLabelFor(d),
          isLatest: idx === 0,
          intensity: 0.7,
          photoUrl: s.photo as string,
          renderUrl: (s.render as string | null) || null,
          silhouetteParams: null,
        };
      });

      const latest = recentScans[0] || null;
      const hasScan = !!latest;

      const progressPayload = {
        user: { name: u.name || "Friend", sex: u.sex || "unspecified", isFemale },
        intro: {
          title: "Track your transformation",
          subtitle: "Photos give you real progress. Snap a weekly full-body photo and compare side-by-side over time.",
        },
        scanHero: hasScan
          ? {
              title: "Your latest scan",
              body: "Photo saved. Take another next week to see your progress in the Evolution card below.",
              ctaText: "Take Another Photo",
              buttonLabel: "Take Another Photo",
              photoUrl: latest!.photoUrl,
              renderUrl: latest!.renderUrl,
              silhouetteParams: null,
              buildLabel: null,
              bodyFatPct: null,
              muscleMassPct: null,
            }
          : {
              title: "Take your first scan",
              body: "Stand in good lighting, arms slightly out, palms forward. Front view works best.",
              ctaText: "Take Progress Photo",
              buttonLabel: "Take Photo",
              photoUrl: null,
              renderUrl: null,
              silhouetteParams: null,
              buildLabel: null,
              bodyFatPct: null,
              muscleMassPct: null,
            },
        steps: [
          { number: 1, title: "Snap weekly", blurb: "One photo a week, same lighting and angle." },
          { number: 2, title: "Save it", blurb: "Your photos stay private in your Flexin account." },
          { number: 3, title: "See change", blurb: "First vs latest side-by-side — real progress, not vibes." },
        ],
        recentScans,
        hasScan,
      };
      return res.json(progressPayload);
    }

    // ── GET /api/workout-categories ─────────────────────────────────────────
    // LogWorkout tab payload — list of day tiles (matches v1 mockup).
    if (path === "/workout-categories") {
      if (method !== "GET") return res.status(405).json({ error: "Method not allowed" });
      if (!email) return res.status(401).json({ error: "Sign in required" });
      const row = await getOrCreate(pool, email);
      const u = rowToUser(row);
      const builtins = [
        { key: "push",     name: "Push Day",     summary: "Chest, Shoulders, Triceps",  icon: "bolt"  },
        { key: "pull",     name: "Pull Day",     summary: "Back, Biceps",               icon: "pull"  },
        { key: "legs",     name: "Leg Day",      summary: "Quads, Hamstrings, Calves",  icon: "legs"  },
        { key: "fullbody", name: "Full Body",    summary: "Everything",                 icon: "body"  },
        { key: "arms",     name: "Arm Day",      summary: "Biceps, Triceps, Forearms",  icon: "bicep" },
        { key: "shoulders",name: "Shoulder Day", summary: "Front, Side, Rear Delts",    icon: "bolt"  },
        { key: "glutes",   name: "Glute Day",    summary: "Glutes, Hamstrings",         icon: "legs"  },
        { key: "back",     name: "Back Day",     summary: "Lats, Rhomboids, Traps",     icon: "pull"  },
        { key: "chest",    name: "Chest Day",    summary: "Chest, Triceps",             icon: "body"  },
        { key: "custom",   name: "Custom Day",   summary: "Build your own",             icon: "plus"  },
      ];
      // User-saved custom days follow the built-ins so the default tiles
      // always appear first.
      let customDays: { key: string; name: string; summary: string; icon: string }[] = [];
      try {
        const cr = await pool.query(
          `SELECT key, name, summary FROM custom_workout_days
             WHERE user_id = $1 ORDER BY created_at ASC`,
          [u.id],
        );
        customDays = (cr.rows || []).map((r: any) => ({
          key: String(r.key),
          name: String(r.name),
          summary: String(r.summary || "Custom day"),
          icon: "plus",
        }));
      } catch (e) {
        console.warn("[workout-categories] custom_workout_days fetch failed", e);
      }
      return res.json({
        sex: u.sex || "unspecified",
        categories: [...builtins, ...customDays],
      });
    }

    // POST /api/custom-workout-day { name } -> creates a new custom day
    // DELETE /api/custom-workout-day?key=custom-... -> removes one
    if (path === "/custom-workout-day") {
      if (!email) return res.status(401).json({ error: "Sign in required" });
      const row = await getOrCreate(pool, email);
      const u = rowToUser(row);
      if (method === "POST") {
        const body = (req.body || {}) as { name?: string; summary?: string };
        const name = String(body.name || "").trim();
        if (!name) return res.status(400).json({ error: "name required" });
        if (name.length > 60) return res.status(400).json({ error: "name too long" });
        const summary = String(body.summary || "Custom day").trim().slice(0, 80) || "Custom day";
        const key = `custom-${Date.now()}`;
        try {
          await pool.query(
            `INSERT INTO custom_workout_days (user_id, key, name, summary)
               VALUES ($1, $2, $3, $4)
               ON CONFLICT (user_id, key) DO NOTHING`,
            [u.id, key, name, summary],
          );
        } catch (e) {
          console.error("[custom-workout-day] insert failed", e);
          return res.status(500).json({ error: "Could not save custom day" });
        }
        return res.json({ key, name, summary, icon: "plus" });
      }
      if (method === "DELETE") {
        const key = String((req.query as any).key || "").trim();
        if (!key) return res.status(400).json({ error: "key required" });
        try {
          await pool.query(
            `DELETE FROM custom_workout_days WHERE user_id = $1 AND key = $2`,
            [u.id, key],
          );
        } catch (e) {
          console.error("[custom-workout-day] delete failed", e);
          return res.status(500).json({ error: "Could not delete custom day" });
        }
        return res.json({ ok: true });
      }
      return res.status(405).json({ error: "Method not allowed" });
    }

    // ── GET /api/exercises?category=push ────────────────────────────────────
    // Returns the built-in exercise list for a given category. Matches the
    // v1 SelectExercises mockup so users see a real list immediately.
    if (path === "/exercises") {
      if (method !== "GET") return res.status(405).json({ error: "Method not allowed" });
      if (!email) return res.status(401).json({ error: "Sign in required" });
      const row = await getOrCreate(pool, email);
      const u = rowToUser(row);
      const isFemale = u.sex === "female";
      const category = String(req.query.category || "push").toLowerCase();
      const byCategory: Record<string, string[]> = {
        push:      ["Bench Press", "Incline Press", "Chest Fly", "Shoulder Press", "Lateral Raises", "Tricep Dips", "Skull Crushers", "Cable Pushdown", "Push-Up"],
        pull:      ["Pull-Up", "Lat Pulldown", "Barbell Row", "Seated Cable Row", "Face Pull", "Bicep Curl", "Hammer Curl", "Preacher Curl", "Reverse Fly"],
        legs:      ["Back Squat", "Front Squat", "Romanian Deadlift", "Leg Press", "Walking Lunge", "Hip Thrust", "Leg Curl", "Leg Extension", "Calf Raise"],
        fullbody:  ["Deadlift", "Back Squat", "Bench Press", "Pull-Up", "Overhead Press", "Barbell Row", "Lunge", "Plank", "Burpee"],
        arms:      ["Bicep Curl", "Hammer Curl", "Preacher Curl", "Concentration Curl", "Tricep Dips", "Skull Crushers", "Cable Pushdown", "Overhead Tricep Extension", "Wrist Curl"],
        shoulders: ["Overhead Press", "Shoulder Press", "Lateral Raises", "Front Raises", "Rear Delt Fly", "Arnold Press", "Upright Row", "Face Pull", "Shrugs"],
        glutes:    ["Hip Thrust", "Glute Bridge", "Romanian Deadlift", "Bulgarian Split Squat", "Cable Kickback", "Sumo Squat", "Walking Lunge", "Step-Up", "Glute Ham Raise"],
        back:      ["Pull-Up", "Lat Pulldown", "Barbell Row", "Seated Cable Row", "T-Bar Row", "Single-Arm Dumbbell Row", "Face Pull", "Straight-Arm Pulldown", "Hyperextension"],
        chest:     ["Bench Press", "Incline Bench Press", "Decline Bench Press", "Dumbbell Press", "Incline Dumbbell Press", "Chest Fly", "Cable Crossover", "Push-Up", "Dumbbell Pullover"],
        cardio:    ["Treadmill Run", "Incline Walk", "Stationary Bike", "Rowing Machine", "Stair Climber", "Elliptical", "Jump Rope", "Battle Ropes", "Sled Push"],
        custom:    [],
      };
      // User-created custom days (key shaped like `custom-<timestamp>` from
      // the LogWorkout grid) MUST start completely empty — the user
      // explicitly requested this. Any unknown category also returns an
      // empty list rather than the previous `fullbody` fallback so a typo
      // can't accidentally inherit 9 exercises.
      const isCustomDay = category === "custom" || category.startsWith("custom-");
      const names = isCustomDay ? [] : (byCategory[category] ?? []);
      const exercises = names.map((name, i) => ({
        id: i + 1, name, category, sexTarget: isFemale ? "female" : "male", isCustom: false,
      }));
      return res.json({ category, sex: u.sex || "unspecified", isFemale, exercises });
    }

    // ── POST /api/progress/scan ──────────────────────────────────────────
    // Accepts a base64 photo data URL and (for now) returns a stub render
    // URL so the Progress UI can refresh with a visible "first scan" state.
    // The actual AI body render is a follow-up milestone.
    if (path === "/progress/scan") {
      if (method !== "POST") return res.status(405).json({ error: "Method not allowed" });
      if (!email) return res.status(401).json({ error: "Sign in required" });
      const body = (req.body || {}) as { photoDataUrl?: string };
      const dataUrl = (body.photoDataUrl || "").trim();
      if (!dataUrl.startsWith("data:image/")) {
        return res.status(400).json({ error: "photoDataUrl must be a base64 image data URL" });
      }
      // Sanity cap to avoid massive payloads (8 MB base64 ≈ 6 MB raw)
      if (dataUrl.length > 8_000_000) {
        return res.status(413).json({ error: "Photo too large — try a smaller image" });
      }
      const row = await getOrCreate(pool, email);
      const u = rowToUser(row);

      // Parse the data URL into mime + base64 payload for Gemini
      const m = dataUrl.match(/^data:(image\/[a-zA-Z0-9+.-]+);base64,(.+)$/);
      if (!m) return res.status(400).json({ error: "Invalid data URL" });
      const inputMime = m[1];
      const inputBase64 = m[2];

      // Build the render prompt. We bias toward a clean, brand-aligned look
      // (dark background, blue rim light) and the user's recorded sex so the
      // output silhouette matches their identity.
      const sex = (u.sex || "unspecified").toLowerCase();
      const sexHint = sex === "female" ? "a woman" : sex === "male" ? "a man" : "the person";
      const prompt = [
        `Render ${sexHint} from this progress photo as a clean, full-body fitness silhouette.`,
        "Keep the same body proportions, height, and pose.",
        "Style: athletic profile silhouette, deep navy/black background, subtle electric-blue rim light along the muscles,",
        "smooth modern look like a premium fitness app illustration.",
        "No face details, no logos, no text. Clean studio lighting. Centered.",
        "Output a single high-quality image.",
      ].join(" ");

      // Call Google Gemini (gemini-2.5-flash-image, aka "Nano Banana"). If
      // GOOGLE_API_KEY isn't set the function falls back to a stub response
      // so the UI still works end-to-end.
      const apiKey = process.env.GOOGLE_API_KEY || process.env.GEMINI_API_KEY;
      let renderUrl: string | null = null;
      let renderError: string | null = null;
      let status: "rendered" | "failed" | "stub" = "stub";

      if (apiKey) {
        try {
          const model = "gemini-2.5-flash-image";
          const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`;
          const geminiBody = {
            contents: [
              {
                role: "user",
                parts: [
                  { text: prompt },
                  { inlineData: { mimeType: inputMime, data: inputBase64 } },
                ],
              },
            ],
            generationConfig: {
              responseModalities: ["IMAGE"],
            },
          };
          const r = await fetch(endpoint, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(geminiBody),
          });
          const j: any = await r.json().catch(() => ({}));
          if (!r.ok) {
            renderError = j?.error?.message || `Gemini error (${r.status})`;
            status = "failed";
          } else {
            const parts: any[] = j?.candidates?.[0]?.content?.parts || [];
            const imgPart = parts.find((p) => p?.inlineData?.data);
            if (imgPart?.inlineData?.data) {
              const outMime = imgPart.inlineData.mimeType || "image/png";
              renderUrl = `data:${outMime};base64,${imgPart.inlineData.data}`;
              status = "rendered";
            } else {
              renderError = j?.candidates?.[0]?.finishReason || "No image returned";
              status = "failed";
            }
          }
        } catch (e: any) {
          renderError = e?.message || "Gemini call failed";
          status = "failed";
        }
      }

      // Persist the scan so it shows up in Recent Scans on every subsequent
      // page load. This was the root cause of the "photo disappeared after
      // Keep It" bug — we used to only set the client query cache.
      let scanId: number | string = Date.now();
      try {
        const ins = await pool.query(
          `INSERT INTO progress_scans (user_id, photo, render, status)
           VALUES ($1, $2, $3, $4)
           RETURNING id, created_at`,
          [u.id, dataUrl, renderUrl, status]
        );
        if (ins.rows?.[0]?.id) scanId = ins.rows[0].id;
      } catch (e: any) {
        // Don't fail the request if persistence hiccups — the UI still has
        // the image in hand. Log to the response so we can debug.
        renderError = renderError || `Persist failed: ${e?.message || "unknown"}`;
      }

      return res.json({
        ok: true,
        scanId,
        receivedBytes: dataUrl.length,
        photoUrl: dataUrl,
        renderUrl,
        status,
        renderError,
        user: { id: u.id, name: u.name, sex: u.sex },
        receivedAt: new Date().toISOString(),
      });
    }

    // ── DELETE /api/progress/scan?id=<id> ──────────────────────────────
    // (Reserved for the future delete-a-scan feature — not wired up in the
    // UI yet but the table now supports it.)

    // ── POST /api/workout ───────────────────────────────────────────────────
    // Records a completed workout. Inserts a row in `workouts` so the Home
    // dashboard tiles "TRAINING DAYS" and "TOTAL WORKOUTS" can be computed
    // from real data instead of always returning 0.
    if (path === "/workout") {
      if (method !== "POST") return res.status(405).json({ error: "Method not allowed" });
      if (!email) return res.status(401).json({ error: "Sign in required" });
      const body = (req.body || {}) as { category?: string; exerciseNames?: string[]; durationSeconds?: number; notes?: string | null; mode?: string; localDate?: string; details?: any };
      await ensureV2Tables(pool);
      const row = await getOrCreate(pool, email);
      const user = rowToUser(row);
      const category = (body.category || "").trim() || "custom";
      const names = Array.isArray(body.exerciseNames) ? body.exerciseNames.filter((s) => typeof s === "string" && s.trim()) : [];
      const durationSeconds = Number.isFinite(body.durationSeconds) ? Math.max(0, Math.floor(body.durationSeconds as number)) : 0;
      const notes = typeof body.notes === "string" ? body.notes : null;
      const localDate = typeof body.localDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(body.localDate) ? body.localDate : new Date().toISOString().slice(0, 10);
      const details = body.details && Array.isArray(body.details.exercises) ? body.details : null;
      const mode = details ? "detailed" : body.mode === "detailed" ? "detailed" : "quick";
      const insertRes = await pool.query(
        `INSERT INTO workouts (user_id, category, exercise_names, duration_seconds, notes, completed_at, local_date, mode, details)
         VALUES ($1, $2, $3::jsonb, $4, $5, NOW(), $6, $7, $8::jsonb)
         RETURNING id, category, exercise_names, duration_seconds, completed_at`,
        [user.id, category, JSON.stringify(names), durationSeconds, notes, localDate, mode, details ? JSON.stringify(details) : null]
      );
      // Post to every squad the user belongs to, plus any new PRs.
      let prs: { exercise: string; weight: number }[] = [];
      try {
        const norm = normalizeCategory(category);
        let label = CATEGORY_LABEL[norm] || (category.startsWith("custom") ? "a workout" : category);
        if (category.startsWith("custom")) {
          const cw = (await pool.query("SELECT name FROM custom_workout_days WHERE user_id = $1 AND key = $2", [user.id, category]).catch(() => ({ rows: [] as any[] }))).rows[0];
          if (cw?.name) label = cw.name;
        }
        await emitToSquads(pool, user.id, "workout_complete", { category: norm, label, workoutId: insertRes.rows[0].id, localDate });
        if (details) {
          prs = await detectPRs(pool, user.id, insertRes.rows[0].id, details);
          for (const p of prs) await emitToSquads(pool, user.id, "pr", p);
        }
      } catch (e) { console.error("[workout squad emit] failed", e); }

      // ── XP award: every workout earns XP, with level-up cascade ──
      const XP_PER_WORKOUT = 25;
      let leveledUp = false;
      let newLevel = 0;
      let newXp = 0;
      let newXpToNext = 0;
      let newStreakDays = 0;
      try {
        const curRes = await pool.query(
          "SELECT xp, xp_to_next, form_level, streak_days, last_session_date FROM users WHERE id = $1",
          [user.id]
        );
        let xp = Number(curRes.rows[0]?.xp || 0) + XP_PER_WORKOUT;
        let xpToNext = Number(curRes.rows[0]?.xp_to_next || 100);
        let level = Number(curRes.rows[0]?.form_level || 1);
        // Cascade through any level-ups (safety: cap at 5 in one workout)
        for (let i = 0; i < 5 && xp >= xpToNext; i++) {
          xp -= xpToNext;
          level += 1;
          xpToNext = Math.max(100, Math.round(xpToNext * 1.5));
          leveledUp = true;
        }

        // ── Day streak: every workout counts as a "training day" ──
        // Reuses the same streak_days / last_session_date columns the
        // meditation flow already uses, so the streak shown on Home is the
        // unified day streak (logging a workout OR a meditation extends it).
        const today = new Date().toISOString().slice(0, 10);
        const lastDate: string | null = curRes.rows[0]?.last_session_date || null;
        const prevStreak = Number(curRes.rows[0]?.streak_days || 0);
        let streak = prevStreak;
        if (lastDate === today) {
          // Already trained today — don't double-count, keep streak.
          streak = prevStreak || 1;
        } else {
          const yesterday = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
          streak = lastDate === yesterday ? prevStreak + 1 : 1;
        }
        newStreakDays = streak;

        await pool.query(
          "UPDATE users SET xp = $1, xp_to_next = $2, form_level = $3, streak_days = $4, last_session_date = $5 WHERE id = $6",
          [xp, xpToNext, level, streak, today, user.id]
        );
        newXp = xp; newXpToNext = xpToNext; newLevel = level;
      } catch (e) {
        console.error("[workout XP award] failed", e);
      }

      return res.json({
        ok: true,
        workout: insertRes.rows[0],
        category,
        exerciseCount: names.length,
        prs,
        loggedAt: insertRes.rows[0].completed_at,
        xpAwarded: XP_PER_WORKOUT,
        leveledUp,
        level: newLevel,
        xp: newXp,
        xpToNext: newXpToNext,
        streakDays: newStreakDays,
      });
    }

    // ── POST /api/unlock ─────────────────────────────────────────────────────
    if (path === "/unlock") {
      if (method !== "POST") return res.status(405).json({ error: "Method not allowed" });
      // Accept email from body (post-Stripe flow) or header
      const bodyEmail = (req.body as any)?.email as string | undefined;
      const bodyName = (req.body as any)?.name as string | undefined;
      const unlockEmail = bodyEmail?.trim().toLowerCase() || email;
      if (!unlockEmail) return res.status(400).json({ error: "Email required" });
      const row = await getOrCreate(pool, unlockEmail);
      const updates: Record<string, any> = { isPremium: true };
      if (bodyName) updates.name = bodyName;
      const updated = await updateUser(pool, row.id, updates);
      return res.json(rowToUser(updated));
    }

    // ── POST /api/logout ─────────────────────────────────────────────────────
    if (path === "/logout") {
      if (method !== "POST") return res.status(405).json({ error: "Method not allowed" });
      // Logout is a client-side session clear only. NEVER wipe gameplay
      // progress on the server — level, bananas, streak, sessions, premium
      // status, and journal entries must persist so the user picks up exactly
      // where they left off when they log back in.
      return res.json({ ok: true });
    }

    // ── POST /api/session-complete ───────────────────────────────────────────
    if (path === "/session-complete" || path === "/session/complete") {
      if (method !== "POST") return res.status(405).json({ error: "Method not allowed" });
      const { durationSeconds } = req.body as { durationSeconds: number };
      const row = await getOrCreate(pool, email);
      const user = rowToUser(row);
      const sRes = await pool.query(
        `INSERT INTO meditation_sessions (user_id,level,tier,duration_seconds,completed_at,bananas_earned) VALUES ($1,$2,$3,$4,$5,1) RETURNING *`,
        [user.id, user.level, user.tier, durationSeconds, new Date().toISOString()]
      );
      const today = new Date().toISOString().split("T")[0];
      const wasYesterday = user.lastSessionDate === new Date(Date.now() - 86400000).toISOString().split("T")[0];
      const isToday = user.lastSessionDate === today;
      const newBananas = user.bananas + 1;
      const newLevel = Math.min(user.level + 1, 1000);
      const newStreak = isToday ? user.streakDays : wasYesterday ? user.streakDays + 1 : 1;
      let newTier = user.tier;
      if (newLevel >= 500) newTier = "enlightened"; else if (newLevel >= 250) newTier = "experienced";
      const newFreeUsed = user.isPremium ? user.freeSessionsUsed : Math.min(user.freeSessionsUsed + 1, 3);
      const updatedRow = await updateUser(pool, user.id, {
        level: newLevel, bananas: newBananas, totalSessions: user.totalSessions + 1,
        totalSecondsMediated: user.totalSecondsMediated + durationSeconds,
        streakDays: newStreak, lastSessionDate: today, tier: newTier, freeSessionsUsed: newFreeUsed,
      });
      // Emit group activity (best-effort, never blocks the response).
      try {
        await emitGroupActivity(pool, user.id, "session_complete", {
          level: newLevel, tier: newTier, durationSeconds,
        }, 1);
        if (newLevel !== user.level) {
          await emitGroupActivity(pool, user.id, "level_up", { level: newLevel, tier: newTier }, 0);
        }
        // Notable streak milestones get their own activity card.
        if (newStreak > user.streakDays && [3, 7, 14, 30, 60, 100].includes(newStreak)) {
          await emitGroupActivity(pool, user.id, "streak", { days: newStreak }, 0);
        }
      } catch (e) {
        console.error("[group-activity] emit failed", e);
      }
      return res.json({ session: sRes.rows[0], user: rowToUser(updatedRow), leveledUp: newLevel !== user.level, newLevel });
    }

    // ── POST /api/challenge-complete ─────────────────────────────────────────
    if (path === "/challenge-complete" || path === "/challenge/complete") {
      if (method !== "POST") return res.status(405).json({ error: "Method not allowed" });
      const { bananas } = req.body as { bananas: number };
      const row = await getOrCreate(pool, email);
      const user = rowToUser(row);
      const bonus = Math.min(Math.max(bananas, 1), 10);
      const updated = await updateUser(pool, user.id, { bananas: user.bananas + bonus });
      try {
        await emitGroupActivity(pool, user.id, "challenge_complete", { bonus }, bonus);
      } catch (e) { console.error("[group-activity] emit failed", e); }
      return res.json({ user: rowToUser(updated), bonusBananas: bonus });
    }

    // ── POST /api/change-level ───────────────────────────────────────────────
    if (path === "/change-level") {
      if (method !== "POST") return res.status(405).json({ error: "Method not allowed" });
      const { tier } = req.body as { tier: string };
      const levelMap: Record<string, number> = { newbie: 1, experienced: 250, enlightened: 500 };
      const newLevel = levelMap[tier];
      if (!newLevel) return res.status(400).json({ error: "Invalid tier" });
      const row = await getOrCreate(pool, email);
      const updated = await updateUser(pool, row.id, { tier, level: newLevel });
      return res.json(rowToUser(updated));
    }

    // ── GET /api/sessions ────────────────────────────────────────────────────
    // POST /api/journal — save a journal entry for the current level
    if (path === "/journal" && method === "POST") {
      const { entry, level, tier } = req.body as { entry: string; level?: number; tier?: string };
      const cleaned = (entry || "").trim();
      if (!cleaned) return res.status(400).json({ error: "Entry is required" });
      if (cleaned.length > 500) return res.status(400).json({ error: "Entry too long (max 500 chars)" });
      const u0 = await getOrCreate(pool, email);
      const user0 = rowToUser(u0);
      const jr = await pool.query(
        `INSERT INTO journal_entries (user_id, level, tier, entry, created_at) VALUES ($1,$2,$3,$4,$5) RETURNING *`,
        [user0.id, level ?? user0.level, tier ?? user0.tier, cleaned, new Date().toISOString()]
      );
      const j0 = jr.rows[0];
      return res.json({
        entry: { id: j0.id, userId: j0.user_id, level: j0.level, tier: j0.tier, entry: j0.entry, createdAt: j0.created_at }
      });
    }

    // GET /api/journal — list journal entries (newest first)
    if (path === "/journal" && method === "GET") {
      const u1 = await getOrCreate(pool, email);
      const jr2 = await pool.query(
        "SELECT * FROM journal_entries WHERE user_id = $1 ORDER BY created_at DESC", [u1.id]
      );
      return res.json(jr2.rows.map((j: any) => ({
        id: j.id, userId: j.user_id, level: j.level, tier: j.tier,
        entry: j.entry, createdAt: j.created_at,
      })));
    }

    if (path === "/sessions") {
      if (method !== "GET") return res.status(405).json({ error: "Method not allowed" });
      const row = await getOrCreate(pool, email);
      const r = await pool.query(
        "SELECT * FROM meditation_sessions WHERE user_id = $1 ORDER BY completed_at DESC", [row.id]
      );
      return res.json(r.rows.map((s: any) => ({
        id: s.id, userId: s.user_id, level: s.level, tier: s.tier,
        durationSeconds: s.duration_seconds, completedAt: s.completed_at, bananasEarned: s.bananas_earned,
      })));
    }

    // ── GET /api/music ───────────────────────────────────────────────────────
    if (path === "/music") {
      if (method !== "GET") return res.status(405).json({ error: "Method not allowed" });
      const row = await getOrCreate(pool, email);
      return res.json({ tracks: [], active: rowToUser(row).activeMusicTrack });
    }

    // ── POST /api/music-active ───────────────────────────────────────────────
    if (path === "/music-active" || path === "/music/active") {
      if (method !== "POST") return res.status(405).json({ error: "Method not allowed" });
      const row = await getOrCreate(pool, email);
      const updated = await updateUser(pool, row.id, { activeMusicTrack: req.body?.id ?? null });
      return res.json(rowToUser(updated));
    }

    // ── GET /api/voice ───────────────────────────────────────────────────────
    if (path === "/voice") {
      return res.json({});
    }

    // ── Stripe ───────────────────────────────────────────────────────────────
    if (path === "/stripe-setup-intent" || path === "/stripe/setup-intent") {
      if (method !== "POST") return res.status(405).json({ error: "Method not allowed" });
      const stripeKey = process.env.STRIPE_SECRET_KEY;
      if (!stripeKey) return res.json({ demo: true });
      const StripeMod = await import("stripe");
      const StripeLib = (StripeMod as any).default || StripeMod;
      const stripe = new StripeLib(stripeKey, { apiVersion: "2024-06-20" });
      const { email: stripeEmail } = req.body as { email: string };
      let customerId: string | undefined;
      if (stripeEmail) {
        const existing = await stripe.customers.list({ email: stripeEmail, limit: 1 });
        customerId = existing.data.length > 0
          ? existing.data[0].id
          : (await stripe.customers.create({ email: stripeEmail })).id;
      }
      const si = await stripe.setupIntents.create({ customer: customerId, payment_method_types: ["card"], usage: "off_session" });
      return res.json({ clientSecret: si.client_secret, customerId });
    }

    if (path === "/stripe-confirm-subscription" || path === "/stripe/confirm-subscription") {
      if (method !== "POST") return res.status(405).json({ error: "Method not allowed" });
      const stripeKey = process.env.STRIPE_SECRET_KEY;
      if (!stripeKey) return res.json({ demo: true });
      const StripeMod = await import("stripe");
      const StripeLib = (StripeMod as any).default || StripeMod;
      const stripe = new StripeLib(stripeKey, { apiVersion: "2024-06-20" });
      const { customerId, paymentMethodId } = req.body as { customerId: string; paymentMethodId: string };
      await stripe.paymentMethods.attach(paymentMethodId, { customer: customerId });
      await stripe.customers.update(customerId, { invoice_settings: { default_payment_method: paymentMethodId } });
      await stripe.subscriptions.create({
        customer: customerId,
        items: [{ price_data: { currency: "usd", product_data: { name: "Flexin Full Access" }, unit_amount: 499, recurring: { interval: "month" } } }],
        trial_period_days: 3, default_payment_method: paymentMethodId,
      });
      const row = await getOrCreate(pool, email);
      await updateUser(pool, row.id, { isPremium: true });
      return res.json({ success: true });
    }

    if (path === "/stripe-create-subscription" || path === "/stripe/create-subscription") {
      if (method !== "POST") return res.status(405).json({ error: "Method not allowed" });
      const stripeKey = process.env.STRIPE_SECRET_KEY;
      if (!stripeKey) return res.json({ demo: true });
      const StripeMod = await import("stripe");
      const StripeLib = (StripeMod as any).default || StripeMod;
      const stripe = new StripeLib(stripeKey, { apiVersion: "2024-06-20" });
      const { email: stripeEmail, joinCode: stripeJoinCode } = req.body as { email: string; joinCode?: string };
      const origin = (req.headers.origin as string) || "https://www.flexinfitapp.com";
      // If this is a tribe invite signup flow, redirect to /post-signup so the
      // user gets an App Store CTA. Otherwise stay with the legacy in-app redirect.
      const isInviteFlow = !!stripeJoinCode && /^[A-Z0-9]{4,10}$/i.test(stripeJoinCode);
      const successUrl = isInviteFlow
        ? `${origin}/post-signup?email=${encodeURIComponent(stripeEmail || "")}&join=${encodeURIComponent(stripeJoinCode!.toUpperCase())}`
        : `${origin}/app/#/?stripe=success`;
      const cancelUrl = isInviteFlow
        ? `${origin}/signup?join=${encodeURIComponent(stripeJoinCode!.toUpperCase())}`
        : `${origin}/app/#/`;
      const session = await stripe.checkout.sessions.create({
        mode: "subscription", payment_method_types: ["card"], customer_email: stripeEmail || undefined,
        line_items: [{ price_data: { currency: "usd", product_data: { name: "Flexin Full Access" }, unit_amount: 499, recurring: { interval: "month" } }, quantity: 1 }],
        subscription_data: { trial_period_days: 3 },
        success_url: successUrl, cancel_url: cancelUrl,
      });
      return res.json({ url: session.url });
    }

    // ── /api/profile-pic ─────────────────────────────────────────────────────
    // Stores avatar as base64 data URL directly in the users.profile_pic TEXT
    // column. We can't use multer/disk on Vercel serverless (ephemeral FS), so
    // the client converts the image to a base64 data URL and POSTs JSON.
    if (path === "/profile-pic" || path === "/profile-pic/file") {
      if (method === "GET") {
        // Return the data URL string for the current user (or 404)
        const row = await getOrCreate(pool, email);
        const pic = row.profile_pic as string | null;
        if (!pic) return res.status(404).json({ error: "No profile pic" });
        return res.json({ url: pic });
      }
      if (method === "POST") {
        if (!email) return res.status(401).json({ error: "Not authenticated" });
        const dataUrl = (req.body as any)?.image as string | undefined;
        if (!dataUrl || typeof dataUrl !== "string" || !dataUrl.startsWith("data:image/")) {
          return res.status(400).json({ error: "Invalid image data" });
        }
        // Cap stored size to 1.5MB of base64 (~1.1MB raw) to keep DB rows small
        if (dataUrl.length > 1_500_000) {
          return res.status(413).json({ error: "Image too large after compression" });
        }
        const row = await getOrCreate(pool, email);
        const updated = await updateUser(pool, row.id, { profilePic: dataUrl });
        return res.json({ url: dataUrl, user: rowToUser(updated) });
      }
      if (method === "DELETE") {
        if (!email) return res.status(401).json({ error: "Not authenticated" });
        const row = await getOrCreate(pool, email);
        const updated = await updateUser(pool, row.id, { profilePic: null });
        return res.json({ user: rowToUser(updated) });
      }
      return res.status(405).json({ error: "Method not allowed" });
    }

    // ── /api/home-photo ───────────────────────────────────────────
    // The Home hero avatar is a DIFFERENT image from the profile head shot.
    // Picking a new home photo never touches profile_pic, and vice versa.
    // Same JSON-body + base64 contract as /profile-pic.
    if (path === "/home-photo") {
      if (method === "GET") {
        const row = await getOrCreate(pool, email);
        const pic = (row as any).home_photo as string | null;
        if (!pic) return res.status(404).json({ error: "No home photo" });
        return res.json({ url: pic });
      }
      if (method === "POST") {
        if (!email) return res.status(401).json({ error: "Not authenticated" });
        const body = (req.body as any) || {};
        const row = await getOrCreate(pool, email);

        // Path A: client passed a progressScanId — copy the stored scan
        // photo directly into home_photo server-side. This avoids the
        // client having to re-upload a big data URL through iOS WKWebView
        // (which was throwing "Load failed" at the fetch layer).
        const scanId = body.progressScanId;
        if (typeof scanId === "number" && Number.isFinite(scanId)) {
          const scanRes = await pool.query(
            "SELECT photo FROM progress_scans WHERE id = $1 AND user_id = $2 LIMIT 1",
            [scanId, row.id],
          );
          if (scanRes.rows.length === 0) {
            return res.status(404).json({ error: "Progress scan not found" });
          }
          const photo = scanRes.rows[0].photo as string;
          const updated = await updateUser(pool, row.id, { homePhoto: photo });
          return res.json({ url: photo, user: rowToUser(updated) });
        }

        // Path B: fresh data URL from camera / file picker.
        const dataUrl = body.image as string | undefined;
        if (!dataUrl || typeof dataUrl !== "string" || !dataUrl.startsWith("data:image/")) {
          return res.status(400).json({ error: "Invalid image data" });
        }
        if (dataUrl.length > 1_500_000) {
          return res.status(413).json({ error: "Image too large after compression" });
        }
        const updated = await updateUser(pool, row.id, { homePhoto: dataUrl });
        return res.json({ url: dataUrl, user: rowToUser(updated) });
      }
      if (method === "DELETE") {
        if (!email) return res.status(401).json({ error: "Not authenticated" });
        const row = await getOrCreate(pool, email);
        const updated = await updateUser(pool, row.id, { homePhoto: null });
        return res.json({ user: rowToUser(updated) });
      }
      return res.status(405).json({ error: "Method not allowed" });
    }

    // ── DELETE /api/account ───────────────────────────────────────────────────
    // Apple Guideline 5.1.1(v) — full account deletion. Removes the user row
    // and every meditation_session / journal_entry tied to it.
    if (path === "/account") {
      if (method !== "DELETE") return res.status(405).json({ error: "Method not allowed" });
      if (!email) return res.status(401).json({ error: "Not authenticated" });
      const r = await pool.query("SELECT id FROM users WHERE email = $1", [email]);
      if (r.rows.length === 0) {
        // Treat as already-deleted so the client logs out cleanly.
        return res.json({ deleted: true });
      }
      const userId = r.rows[0].id;
      await pool.query("DELETE FROM meditation_sessions WHERE user_id = $1", [userId]);
      await pool.query("DELETE FROM journal_entries WHERE user_id = $1", [userId]);
      // Squad data has no FK cascade — remove it explicitly so nothing about
      // the deleted user lingers in other members' feeds or notifications.
      const cleanup = [
        "DELETE FROM activity_reactions WHERE user_id = $1",
        "DELETE FROM group_activity WHERE user_id = $1",
        "DELETE FROM group_members WHERE user_id = $1",
        "DELETE FROM notifications WHERE recipient_user_id = $1 OR sender_user_id = $1",
      ];
      for (const q of cleanup) await pool.query(q, [userId]).catch((e: any) => console.error("[account delete]", q, e?.message));
      await pool.query("DELETE FROM users WHERE id = $1", [userId]);
      return res.json({ deleted: true });
    }

    // ── 404 ──────────────────────────────────────────────────────────────────
        // ============ GROUPS / TRIBE ============================================
    // ── NOTIFICATIONS ────────────────────────────────────────────────
    // GET /api/notifications?unreadOnly=1 — list recent notifications + unread count
    if (path === "/notifications" && method === "GET") {
      if (!email) return res.status(401).json({ error: "Not authenticated" });
      const me = await getOrCreate(pool, email);
      const unreadOnly = (req.query as any)?.unreadOnly === "1";
      const r = await pool.query(
        `SELECT n.id, n.sender_user_id, n.type, n.payload, n.read_at, n.created_at,
                s.name AS sender_name, s.profile_pic AS sender_profile_pic
         FROM notifications n
         LEFT JOIN users s ON s.id = n.sender_user_id
         WHERE n.recipient_user_id = $1
         ${unreadOnly ? "AND n.read_at IS NULL" : ""}
         ORDER BY n.created_at DESC LIMIT 30`,
        [me.id],
      );
      const unread = await pool.query(
        "SELECT COUNT(*)::int AS c FROM notifications WHERE recipient_user_id = $1 AND read_at IS NULL",
        [me.id],
      );
      return res.json({
        unreadCount: unread.rows[0]?.c ?? 0,
        items: r.rows.map((n: any) => ({
          id: n.id,
          senderUserId: n.sender_user_id,
          senderName: n.sender_name,
          senderProfilePic: n.sender_profile_pic ?? null,
          type: n.type,
          payload: n.payload,
          readAt: n.read_at,
          createdAt: n.created_at,
        })),
      });
    }

    // POST /api/notifications/mark-read — mark all (or specific ids) as read
    if (path === "/notifications/mark-read" && method === "POST") {
      if (!email) return res.status(401).json({ error: "Not authenticated" });
      const me = await getOrCreate(pool, email);
      const ids: number[] | undefined = Array.isArray(req.body?.ids) ? req.body.ids : undefined;
      if (ids && ids.length > 0) {
        await pool.query(
          "UPDATE notifications SET read_at = NOW() WHERE recipient_user_id = $1 AND id = ANY($2::int[]) AND read_at IS NULL",
          [me.id, ids],
        );
      } else {
        await pool.query(
          "UPDATE notifications SET read_at = NOW() WHERE recipient_user_id = $1 AND read_at IS NULL",
          [me.id],
        );
      }
      return res.json({ ok: true });
    }

    // All group endpoints require the user to be authenticated (x-user-email).

    // GET /api/groups — list all groups the current user belongs to
    if (path === "/groups" && method === "GET") {
      if (!email) return res.status(401).json({ error: "Not authenticated" });
      const row = await getOrCreate(pool, email);
      const r = await pool.query(
        `SELECT g.id, g.name, g.join_code, g.image_url, g.created_by_user_id, g.created_at,
                (SELECT COUNT(*)::int FROM group_members gm2 WHERE gm2.group_id = g.id) AS member_count
         FROM groups g
         JOIN group_members gm ON gm.group_id = g.id
         WHERE gm.user_id = $1
         ORDER BY g.created_at DESC`,
        [row.id],
      );
      return res.json({
        activeGroupId: row.active_group_id ?? null,
        groups: r.rows.map((g: any) => ({
          id: g.id, name: g.name, joinCode: g.join_code, imageUrl: g.image_url,
          createdByUserId: g.created_by_user_id, memberCount: g.member_count,
          createdAt: g.created_at,
        })),
      });
    }

    // POST /api/groups — create a new group
    if (path === "/groups" && method === "POST") {
      if (!email) return res.status(401).json({ error: "Not authenticated" });
      const { name, imageUrl } = (req.body as any) || {};
      const cleanName = (name || "").trim().slice(0, 60);
      if (!cleanName) return res.status(400).json({ error: "Group name required" });
      const row = await getOrCreate(pool, email);
      let code = generateJoinCode();
      for (let attempt = 0; attempt < 5; attempt++) {
        const existing = await pool.query("SELECT 1 FROM groups WHERE join_code = $1", [code]);
        if (existing.rows.length === 0) break;
        code = generateJoinCode();
      }
      const ins = await pool.query(
        `INSERT INTO groups (name, join_code, image_url, created_by_user_id)
         VALUES ($1, $2, $3, $4) RETURNING *`,
        [cleanName, code, imageUrl || null, row.id],
      );
      const group = ins.rows[0];
      await pool.query(
        "INSERT INTO group_members (group_id, user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING",
        [group.id, row.id],
      );
      if (!row.active_group_id) {
        await updateUser(pool, row.id, { activeGroupId: group.id });
      }
      return res.json({
        group: {
          id: group.id, name: group.name, joinCode: group.join_code,
          imageUrl: group.image_url, createdByUserId: group.created_by_user_id,
          memberCount: 1, createdAt: group.created_at,
        },
      });
    }

    // POST /api/groups/join — join by code (multi-use codes)
    if (path === "/groups/join" && method === "POST") {
      if (!email) return res.status(401).json({ error: "Not authenticated" });
      // Accept either `code` or `joinCode` for body field (legacy + new clients).
      const code = (((req.body as any)?.code || (req.body as any)?.joinCode) || "").toString().trim().toUpperCase();
      if (!code) return res.status(400).json({ error: "Code required" });
      const row = await getOrCreate(pool, email);
      const gr = await pool.query("SELECT * FROM groups WHERE join_code = $1", [code]);
      if (gr.rows.length === 0) return res.status(404).json({ error: "That squad code didn't work. Check it and try again." });
      const group = gr.rows[0];
      const before = await pool.query(
        "SELECT 1 FROM group_members WHERE group_id = $1 AND user_id = $2",
        [group.id, row.id],
      );
      const wasAlreadyMember = before.rows.length > 0;
      await pool.query(
        "INSERT INTO group_members (group_id, user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING",
        [group.id, row.id],
      );
      await updateUser(pool, row.id, { activeGroupId: group.id });
      // Emit a member_joined activity only on first join (not re-join)
      if (!wasAlreadyMember) {
        await pool.query(
          `INSERT INTO group_activity (group_id, user_id, activity_type, payload, bananas_earned)
           VALUES ($1, $2, 'member_joined', $3::jsonb, 0)`,
          [group.id, row.id, JSON.stringify({ userName: row.name || row.email?.split("@")[0] || "A new squad member" })],
        );
      }
      return res.json({
        group: {
          id: group.id, name: group.name, joinCode: group.join_code,
          imageUrl: group.image_url, createdByUserId: group.created_by_user_id,
        },
      });
    }

    // POST /api/groups/:id/leave — leave a group
    const leaveMatch = path.match(/^\/groups\/(\d+)\/leave$/);
    if (leaveMatch && method === "POST") {
      if (!email) return res.status(401).json({ error: "Not authenticated" });
      const groupId = Number(leaveMatch[1]);
      const row = await getOrCreate(pool, email);
      await pool.query(
        "DELETE FROM group_members WHERE group_id = $1 AND user_id = $2",
        [groupId, row.id],
      );
      if (row.active_group_id === groupId) {
        const next = await pool.query(
          "SELECT group_id FROM group_members WHERE user_id = $1 ORDER BY joined_at DESC LIMIT 1",
          [row.id],
        );
        await updateUser(pool, row.id, {
          activeGroupId: next.rows.length > 0 ? next.rows[0].group_id : null,
        });
      }
      return res.json({ ok: true });
    }

    // POST /api/groups/consume-pending — auto-join the tribe stashed on the
    // user record at web signup time. Idempotent: returns ok even if no code
    // is pending. Clears the code on success so it won't fire again.
    if (path === "/groups/consume-pending" && method === "POST") {
      if (!email) return res.status(401).json({ error: "Not authenticated" });
      const u = await getOrCreate(pool, email);
      const code = u.pending_join_code;
      if (!code) return res.json({ ok: true, joined: false });
      const gr = await pool.query("SELECT * FROM groups WHERE join_code = $1", [code]);
      // Always clear the pending code, even if the group no longer exists,
      // so we don't keep retrying a dead code.
      await pool.query("UPDATE users SET pending_join_code = NULL WHERE id = $1", [u.id]);
      if (gr.rows.length === 0) return res.json({ ok: true, joined: false, reason: "code_not_found" });
      const group = gr.rows[0];
      const before = await pool.query(
        "SELECT 1 FROM group_members WHERE group_id = $1 AND user_id = $2",
        [group.id, u.id],
      );
      const wasAlreadyMember = before.rows.length > 0;
      await pool.query(
        "INSERT INTO group_members (group_id, user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING",
        [group.id, u.id],
      );
      await updateUser(pool, u.id, { activeGroupId: group.id });
      if (!wasAlreadyMember) {
        await pool.query(
          `INSERT INTO group_activity (group_id, user_id, activity_type, payload, bananas_earned)
           VALUES ($1, $2, 'member_joined', $3::jsonb, 0)`,
          [group.id, u.id, JSON.stringify({ userName: u.name || u.email?.split("@")[0] || "A new squad member" })],
        );
      }
      return res.json({
        ok: true, joined: true,
        group: {
          id: group.id, name: group.name, joinCode: group.join_code,
          imageUrl: group.image_url, createdByUserId: group.created_by_user_id,
        },
      });
    }

    // POST /api/groups/active — switch which group is active
    if (path === "/groups/active" && method === "POST") {
      if (!email) return res.status(401).json({ error: "Not authenticated" });
      const groupId = Number((req.body as any)?.groupId);
      if (!groupId) return res.status(400).json({ error: "groupId required" });
      const row = await getOrCreate(pool, email);
      const m = await pool.query(
        "SELECT 1 FROM group_members WHERE group_id = $1 AND user_id = $2",
        [groupId, row.id],
      );
      if (m.rows.length === 0) return res.status(403).json({ error: "Not a member of that group" });
      const updated = await updateUser(pool, row.id, { activeGroupId: groupId });
      return res.json({ user: rowToUser(updated) });
    }

    // GET /api/groups/:id/members
    const membersMatch = path.match(/^\/groups\/(\d+)\/members$/);
    if (membersMatch && method === "GET") {
      if (!email) return res.status(401).json({ error: "Not authenticated" });
      const groupId = Number(membersMatch[1]);
      const row = await getOrCreate(pool, email);
      const m = await pool.query(
        "SELECT 1 FROM group_members WHERE group_id = $1 AND user_id = $2",
        [groupId, row.id],
      );
      if (m.rows.length === 0) return res.status(403).json({ error: "Not a member" });
      const r = await pool.query(
        `SELECT u.id, u.name, u.profile_pic, u.level, u.tier, u.bananas, u.streak_days, u.last_session_date,
                gm.joined_at
         FROM group_members gm
         JOIN users u ON u.id = gm.user_id
         WHERE gm.group_id = $1
         ORDER BY gm.joined_at ASC`,
        [groupId],
      );
      return res.json({
        members: r.rows.map((mem: any) => ({
          id: mem.id, name: mem.name, profilePic: mem.profile_pic ?? null,
          level: mem.level, tier: mem.tier, bananas: mem.bananas,
          streakDays: mem.streak_days, lastSessionDate: mem.last_session_date ?? null,
          joinedAt: mem.joined_at,
        })),
      });
    }

    // GET /api/groups/:id/activity — paginated feed (newest first)
    const activityMatch = path.match(/^\/groups\/(\d+)\/activity$/);
    if (activityMatch && method === "GET") {
      if (!email) return res.status(401).json({ error: "Not authenticated" });
      const groupId = Number(activityMatch[1]);
      const row = await getOrCreate(pool, email);
      const m = await pool.query(
        "SELECT 1 FROM group_members WHERE group_id = $1 AND user_id = $2",
        [groupId, row.id],
      );
      if (m.rows.length === 0) return res.status(403).json({ error: "Not a member" });
      const limitRaw = Number((req.query as any)?.limit) || 20;
      const limit = Math.min(Math.max(limitRaw, 1), 50);
      const before = (req.query as any)?.before as string | undefined;
      let sql = `SELECT ga.id, ga.user_id, ga.activity_type, ga.payload, ga.bananas_earned, ga.created_at,
                        u.name AS user_name, u.profile_pic AS user_profile_pic
                 FROM group_activity ga
                 JOIN users u ON u.id = ga.user_id
                 WHERE ga.group_id = $1`;
      const params: any[] = [groupId];
      if (before) {
        sql += " AND ga.created_at < $2";
        params.push(before);
      }
      sql += ` ORDER BY ga.created_at DESC LIMIT ${limit}`;
      const r = await pool.query(sql, params);
      const ids = r.rows.map((row: any) => row.id);
      // Fetch all reactions for the returned activities in one round trip
      let reactionsByActivity = new Map<number, Array<{ icon: string; userId: number; count: number; mine: boolean }>>();
      const currentUserId = row.id;
      if (ids.length > 0) {
        const rx = await pool.query(
          `SELECT activity_id, icon, user_id FROM activity_reactions WHERE activity_id = ANY($1::int[])`,
          [ids],
        );
        for (const rxRow of rx.rows) {
          const list = reactionsByActivity.get(rxRow.activity_id) || [];
          list.push({ icon: rxRow.icon, userId: rxRow.user_id, count: 1, mine: rxRow.user_id === currentUserId });
          reactionsByActivity.set(rxRow.activity_id, list);
        }
      }
      return res.json({
        items: r.rows.map((a: any) => {
          // Aggregate raw reaction rows into { icon, count, mine } groups for the client.
          const raw = reactionsByActivity.get(a.id) || [];
          const agg = new Map<string, { icon: string; count: number; mine: boolean }>();
          for (const rxn of raw) {
            const entry = agg.get(rxn.icon) || { icon: rxn.icon, count: 0, mine: false };
            entry.count += 1;
            if (rxn.mine) entry.mine = true;
            agg.set(rxn.icon, entry);
          }
          return {
            id: a.id, userId: a.user_id, userName: a.user_name,
            userProfilePic: a.user_profile_pic ?? null,
            type: a.activity_type, payload: a.payload, bananasEarned: a.bananas_earned,
            createdAt: a.created_at,
            reactions: Array.from(agg.values()).sort((x, y) => y.count - x.count),
          };
        }),
      });
    }

    // GET /api/groups/:id/energy — tribe energy score, trend, friendly label
    const energyMatch = path.match(/^\/groups\/(\d+)\/energy$/);
    if (energyMatch && method === "GET") {
      if (!email) return res.status(401).json({ error: "Not authenticated" });
      const groupId = Number(energyMatch[1]);
      const row = await getOrCreate(pool, email);
      const m = await pool.query(
        "SELECT 1 FROM group_members WHERE group_id = $1 AND user_id = $2",
        [groupId, row.id],
      );
      if (m.rows.length === 0) return res.status(403).json({ error: "Not a member" });
      const r = await pool.query(
        `SELECT u.last_session_date, u.streak_days
         FROM group_members gm JOIN users u ON u.id = gm.user_id
         WHERE gm.group_id = $1`,
        [groupId],
      );
      const today = new Date();
      const todayStr = today.toISOString().split("T")[0];
      const yesterday = new Date(today.getTime() - 86400000).toISOString().split("T")[0];
      let total = 0;
      for (const u of r.rows) {
        let score = 0;
        const last = u.last_session_date as string | null;
        if (!last) {
          score -= 25;
        } else {
          const lastDate = new Date(last);
          const daysSince = Math.floor((today.getTime() - lastDate.getTime()) / 86400000);
          if (last === todayStr) score += 10;
          else if (last === yesterday) score += 0;
          else if (daysSince <= 3) score -= 10;
          else if (daysSince <= 7) score -= 25;
          else score -= 50;
        }
        if (u.streak_days >= 7) score += 20;
        else if (u.streak_days >= 3) score += 10;
        total += score;
      }
      const avg = r.rows.length > 0 ? total / r.rows.length : 0;
      let energy = Math.max(0, Math.min(100, Math.round(50 + avg)));
      // Solo tribes (just the creator) always start at 50% — no one to compare against yet.
      if (r.rows.length <= 1) energy = 50;
      const weekAgo = new Date(today.getTime() - 7 * 86400000).toISOString();
      const twoWeekAgo = new Date(today.getTime() - 14 * 86400000).toISOString();
      const recentAct = await pool.query(
        "SELECT COUNT(*)::int AS c FROM group_activity WHERE group_id = $1 AND created_at > $2",
        [groupId, weekAgo],
      );
      const prevAct = await pool.query(
        "SELECT COUNT(*)::int AS c FROM group_activity WHERE group_id = $1 AND created_at BETWEEN $2 AND $3",
        [groupId, twoWeekAgo, weekAgo],
      );
      const recent = recentAct.rows[0].c;
      const prev = prevAct.rows[0].c;
      const trend = recent > prev ? "up" : recent < prev ? "down" : "flat";
      let label = "Quiet Tribe";
      if (energy >= 80) label = "Radiant Tribe";
      else if (energy >= 60) label = "Collective Calm";
      else if (energy >= 40) label = "Steady Tribe";
      else if (energy >= 20) label = "Drifting Tribe";
      return res.json({ energy, trend, label, memberCount: r.rows.length });
    }

    // GET /api/groups/lookup/:code — PUBLIC info for the join landing page
    // POST /api/groups/:gid/activity/:aid/reactions — add a reaction (toggle by re-sending same icon)
    // DELETE same path with ?icon=...   — remove a reaction
    const reactMatch = path.match(/^\/groups\/(\d+)\/activity\/(\d+)\/reactions$/);
    if (reactMatch && (method === "POST" || method === "DELETE")) {
      if (!email) return res.status(401).json({ error: "Not authenticated" });
      const groupId = Number(reactMatch[1]);
      const activityId = Number(reactMatch[2]);
      const rxUser = await getOrCreate(pool, email);
      // Must be a member of this group
      const m = await pool.query(
        "SELECT 1 FROM group_members WHERE group_id = $1 AND user_id = $2",
        [groupId, rxUser.id],
      );
      if (m.rows.length === 0) return res.status(403).json({ error: "Not a member" });
      // Activity must belong to this group
      const a = await pool.query(
        "SELECT 1 FROM group_activity WHERE id = $1 AND group_id = $2",
        [activityId, groupId],
      );
      if (a.rows.length === 0) return res.status(404).json({ error: "Activity not found" });

      const icon = (method === "POST"
        ? (req.body?.icon as string)
        : ((req.query as any)?.icon as string)
      ) || "";
      // Whitelist guard — keep payload tiny and resist abuse
      if (!icon || icon.length > 16) return res.status(400).json({ error: "Invalid icon" });

      if (method === "POST") {
        // Toggle: if this exact (user, activity, icon) row exists, remove it; otherwise insert.
        const existing = await pool.query(
          "SELECT id FROM activity_reactions WHERE activity_id = $1 AND user_id = $2 AND icon = $3",
          [activityId, rxUser.id, icon],
        );
        if (existing.rows.length > 0) {
          await pool.query("DELETE FROM activity_reactions WHERE id = $1", [existing.rows[0].id]);
          return res.json({ ok: true, removed: true });
        }
        await pool.query(
          "INSERT INTO activity_reactions (activity_id, user_id, icon) VALUES ($1, $2, $3)",
          [activityId, rxUser.id, icon],
        );
        // Emit a notification for the activity owner — but never notify yourself.
        try {
          const owner = await pool.query(
            "SELECT user_id, activity_type FROM group_activity WHERE id = $1",
            [activityId],
          );
          const ownerId = owner.rows[0]?.user_id;
          if (ownerId && ownerId !== rxUser.id) {
            await pool.query(
              `INSERT INTO notifications (recipient_user_id, sender_user_id, type, payload)
               VALUES ($1, $2, 'reaction', $3::jsonb)`,
              [
                ownerId,
                rxUser.id,
                JSON.stringify({
                  icon,
                  activityId,
                  groupId,
                  senderName: rxUser.name,
                  activityType: owner.rows[0]?.activity_type ?? null,
                }),
              ],
            );
          }
        } catch (e) {
          // Notification failures shouldn't break reaction send.
          console.error("notif insert failed", e);
        }
        return res.json({ ok: true, added: true });
      } else {
        await pool.query(
          "DELETE FROM activity_reactions WHERE activity_id = $1 AND user_id = $2 AND icon = $3",
          [activityId, rxUser.id, icon],
        );
        return res.json({ ok: true });
      }
    }

        const lookupMatch = path.match(/^\/groups\/lookup\/([A-Z0-9]+)$/);
    if (lookupMatch && method === "GET") {
      const code = lookupMatch[1].toUpperCase();
      const gr = await pool.query(
        `SELECT g.id, g.name, g.image_url, u.name AS inviter_name
         FROM groups g LEFT JOIN users u ON u.id = g.created_by_user_id
         WHERE g.join_code = $1`,
        [code],
      );
      if (gr.rows.length === 0) return res.status(404).json({ error: "Invalid code" });
      const g = gr.rows[0];
      return res.json({
        name: g.name, imageUrl: g.image_url, inviterName: g.inviter_name || "Someone",
      });
    }

    // ============ END GROUPS ================================================

    return res.status(404).json({ error: "Route not found", path, method });

  } catch (e: any) {
    console.error("API error:", path, e.message);
    return res.status(500).json({ error: e.message });
  } finally {
    await pool.end().catch(() => {});
  }
}
