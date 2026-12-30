import React, { useState, useEffect, useLayoutEffect, useRef } from "react";
import { Switch, Route, Router } from "wouter";
import { useHashLocation } from "wouter/use-hash-location";
import { useQuery } from "@tanstack/react-query";
import { Capacitor } from "@capacitor/core";
import { Clipboard } from "@capacitor/clipboard";
import { getPendingCode, setPendingCode } from "@/lib/squadCode";
import { queryClient, getQueryFn, getUserEmail, setUserEmail, clearUserEmail, hasPickedExperience, hasFreshSession } from "@/lib/queryClient";
import { clearCustomExercisesForCurrentUser } from "@/lib/custom-breath-exercises";
import { Welcome } from "@/pages/Welcome";
import { LoginEmail } from "@/pages/LoginEmail";
import { tint } from "@/lib/theme";
import { useThemeControls, resetThemeToBlue } from "@/lib/ThemeProvider";
import { SignupName, SignupBody, CreatingProfile } from "@/pages/SignupFlow";
import { SexSelect } from "@/pages/SexSelect";
import { Profile } from "@/pages/Profile";
import { NotificationSettings } from "@/pages/NotificationSettings";
import { PrivacySettings } from "@/pages/PrivacySettings";
import { Disclaimers } from "@/pages/Disclaimers";
import { ExperiencePicker } from "@/pages/ExperiencePicker";
import { TabShell } from "@/components/TabShell";
import { Paywall } from "@/pages/Paywall";
import { FlexinLoader } from "@/components/FlexinLoader";
import { Toaster } from "@/components/ui/toaster";
import { useTheme } from "@/lib/ThemeProvider";
import { AppNav, Sheet, inputStyle, type Tab } from "@/components/AppNav";
import { HomeV2 } from "@/pages/HomeV2";
import { LogExercises } from "@/pages/LogExercises";
import { DaySheet } from "@/components/DaySheet";
import { CalendarSheet } from "@/components/CalendarSheet";
import { Nutrition, MealEditor, useMealScanner, type Draft } from "@/pages/Nutrition";
import { SquadV2 } from "@/pages/SquadV2";
import { WeightSheet, PhotoCheckinSheet } from "@/components/Checkins";
import { ProfileSections } from "@/components/ProfileSections";
import { api, homeKey, localDate, daysAgoLabel, WORKOUT_TYPES, type DayInfo, type HomePayload, type WeightGoal } from "@/lib/v2";
import { squadUnseen, useSquad, type Post } from "@/lib/squad";
import type { User } from "@shared/schema";

const IS_IOS = Capacitor.isNativePlatform() && Capacitor.getPlatform() === "ios";

// Auth entry mode: "welcome" (first screen) | "signup" (Create Account flow)
// | "login" (existing-user login) | "trainer" (Trainer signup path)
type AuthMode = "welcome" | "signup" | "login" | "trainer";

// Sub-step within the signup/trainer flow:
//   "create"      → Screen 2 (Create Account: Apple/Google/Email)
//   "name-email"  → Screen 3 (Name & Email)
//   "sex"         → Screen 4 (Sex Select)
type SignupStep = "name-email" | "sex" | "body" | "creating";

function AppContent() {
  // Local flag: once user taps a level, go straight to Dashboard — no re-fetch needed
  const [experienceDone, setExperienceDone] = useState(false);
  // Which auth screen to show when no user is logged in
  const [authMode, setAuthMode] = useState<AuthMode>("welcome");
  // Sub-step inside the signup/trainer flow
  const [signupStep, setSignupStep] = useState<SignupStep>("name-email");
  // Buffered signup data — collected across Screens 3 & 4 before final submit
  const [signupFirst, setSignupFirst] = useState("");
  const [signupLast, setSignupLast] = useState("");
  const [signupEmail, setSignupEmail] = useState("");
  const [signupBody, setSignupBody] = useState<{ feet: string; inches: string; lbs: string; goal: WeightGoal | null }>({ feet: "", inches: "", lbs: "", goal: null });
  const [signupSex, setSignupSex] = useState<"male" | "female" | null>(null);
  const [signupThemeOverride, setSignupThemeOverride] = useState<string | null>(null);

  // Capture ?join=CODE from URL once on mount and stash so signup/login can auto-join
  useEffect(() => {
    try {
      const params = new URLSearchParams(window.location.search);
      const code = params.get("join");
      if (code && /^[A-Z0-9]{4,10}$/i.test(code)) {
        setPendingCode(code.toUpperCase());
      }
    } catch {}

    // TestFlight requirement: always start the app at the Welcome screen.
    // Drop any persisted login (email + react-query cache + pending join code
    // staging) before the first render so the splash gives way to Welcome,
    // not to a half-cached "Loading…" against a stale account.
    // Also wipe any saved theme so the pre-login screens always render in
    // the neutral blue palette (no female user's pink leaking into a new
    // user's login flow).
    // Update: logins now last 7 days. A fresh login skips Welcome and opens
    // straight on Home (still "from the beginning" — never mid-screen). After
    // 7 days, or with no saved login, we wipe it and show Welcome.
    if (Capacitor.isNativePlatform() && !hasFreshSession()) {
      try { clearUserEmail(); } catch {}
      try { queryClient.clear(); } catch {}
      try { resetThemeToBlue(); } catch {}
    }

    // Clipboard handoff: on iOS first-launch, the user may have tapped a
    // /join/CODE link before installing the app. join.html copies the code
    // as "FLEXIN-SQUAD:CODE" to the system clipboard. Read it here so it
    // fills in on the signup page and joins once the account exists.
    if (Capacitor.isNativePlatform()) {
      (async () => {
        try {
          const { value } = await Clipboard.read();
          if (value && typeof value === "string") {
            const m = value.trim().match(/^FLEXIN-(?:SQUAD|TRIBE):([A-Z0-9]{4,10})$/i);
            if (m) {
              setPendingCode(m[1].toUpperCase());
              // Clear the clipboard so we don't re-process on subsequent launches.
              try { await Clipboard.write({ string: "" }); } catch {}
            }
          }
        } catch {}
      })();
    }
  }, []);

  const { data: user, isLoading } = useQuery<User | null>({
    queryKey: ["/api/user"],
    queryFn: getQueryFn({ on401: "returnNull" }),
    refetchOnWindowFocus: false,
    staleTime: 30_000,
    retry: false,
  });

  // Apply the user's saved sex/theme override AFTER login succeeds, so the
  // pre-login screens always render in the neutral blue palette and a logged-in
  // user's pink/blue theme only kicks in once we know who they are.
  const { setUserPreference } = useThemeControls();
  useEffect(() => {
    if (!user) return;
    const sex = (user.sex === "female" || user.sex === "male") ? user.sex : "unspecified";
    const override = (user as any).themeOverride ?? null;
    setUserPreference({ sex: sex as any, override });
  }, [user?.sex, (user as any)?.themeOverride, setUserPreference]);

  // Post-paywall auto-join. Runs whenever the user becomes premium.
  // There are TWO possible sources for a pending tribe code:
  //   1. Server-side `user.pendingJoinCode` — set during web signup (the most
  //      reliable path: code was attached to the account at /api/signup time).
  //   2. Client-side localStorage `flexin_pending_join_code` — set when the
  //      user tapped a /join/CODE link in Safari on the same device or when
  //      the clipboard handoff fired on first launch.
  // We try server-side first (via /api/groups/consume-pending), then fall
  // back to localStorage for the rare case where it wasn't on the user record.
  useEffect(() => {
    if (!user?.isPremium) return;
    const email = getUserEmail();
    if (!email) return;
    const apiBase = Capacitor.isNativePlatform() ? "https://www.flexinfitapp.com" : "";
    const headers = { "Content-Type": "application/json", "x-user-email": email };

    // Show the new squad right away on Home and Squad.
    const refreshSquads = () => queryClient.invalidateQueries({ predicate: (q) => ["v2-home", "v2-squad"].includes(String(q.queryKey[0])) });

    (async () => {
      // 1. Try the server-side stashed code (web signup path).
      if (user.pendingJoinCode) {
        try {
          const r = await fetch(`${apiBase}/api/groups/consume-pending`, { method: "POST", headers });
          if (r.ok) {
            queryClient.invalidateQueries({ queryKey: ["/api/user"] });
            // Server-side code consumed — we're done. Clear the LS code too
            // in case both were set, so we don't double-join.
            localStorage.removeItem("flexin_pending_join_code");
            refreshSquads();
            return;
          }
        } catch {}
      }

      // 2. Fall back to localStorage code (universal link / clipboard path).
      const lsCode = getPendingCode();
      if (!lsCode) return;
      try {
        const r = await fetch(`${apiBase}/api/groups/join`, {
          method: "POST", headers, body: JSON.stringify({ joinCode: lsCode }),
        });
        if (r.ok || r.status === 409) {
          localStorage.removeItem("flexin_pending_join_code");
          queryClient.invalidateQueries({ queryKey: ["/api/user"] });
          refreshSquads();
        } else if (r.status === 404) {
          localStorage.removeItem("flexin_pending_join_code");
        }
      } catch {
        // network error — leave LS code in place, retries next launch.
      }
    })();
  }, [user?.isPremium, user?.pendingJoinCode]);

  if (isLoading) {
    return <FlexinLoader />;
  }

  // Not logged in → show Welcome first, then route into the appropriate flow
  if (!user) {
    if (authMode === "welcome") {
      return (
        <Welcome
          onGetStarted={() => { setSignupStep("name-email"); setAuthMode("signup"); }}
          onLogIn={() => setAuthMode("login")}
          onTrainerSignup={() => setAuthMode("trainer")}
        />
      );
    }

    // Signup: name + email → man/woman (theme flips) → height + weight →
    // "Creating your profile" → Home. No avatars.
    if (authMode === "signup" || authMode === "trainer") {
      if (signupStep === "name-email") {
        return (
          <SignupName
            initial={{ first: signupFirst, last: signupLast, email: signupEmail }}
            onContinue={({ first, last, email }) => {
              setSignupFirst(first); setSignupLast(last); setSignupEmail(email);
              setSignupStep("sex");
            }}
            onBack={() => { resetThemeToBlue(); setAuthMode("welcome"); }}
            onLogIn={() => { resetThemeToBlue(); setAuthMode("login"); }}
          />
        );
      }
      if (signupStep === "sex") {
        return (
          <SexSelect
            onContinue={({ sex, themeOverride }) => {
              setSignupSex(sex as any);
              setSignupThemeOverride(themeOverride ?? null);
              setSignupStep("body");
            }}
            onBack={() => setSignupStep("name-email")}
          />
        );
      }
      if (signupStep === "body") {
        return (
          <SignupBody
            initial={signupBody}
            onContinue={(d) => { setSignupBody({ feet: d.feet, inches: d.inches, lbs: d.lbs, goal: d.goal }); setSignupStep("creating"); }}
            onBack={() => setSignupStep("sex")}
          />
        );
      }
      return (
        <SignupSubmitter
          onBack={() => setSignupStep("body")}
          submit={async () => {
            const apiBase = Capacitor.isNativePlatform() ? "https://www.flexinfitapp.com" : "";
            // Keep the "Creating your profile" screen up for ~1.8s minimum.
            const started = Date.now();
            const holdLoader = () => new Promise((r) => setTimeout(r, Math.max(0, 1800 - (Date.now() - started))));
            const name = `${signupFirst} ${signupLast}`.trim();
            const heightIn = Number(signupBody.feet) * 12 + Number(signupBody.inches || 0);
            const weightLbs = Math.round(Number(signupBody.lbs) * 10) / 10;
            const d = new Date();
            const localDate = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
            const profile = { name, sex: signupSex, themeOverride: signupThemeOverride, heightIn, weightLbs, ...(signupBody.goal ? { weightGoal: signupBody.goal } : {}) };
            const r = await fetch(`${apiBase}/api/signup`, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ ...profile, email: signupEmail, isTrainer: authMode === "trainer", localDate }),
            });
            if (r.ok) {
              await holdLoader();
              setUserEmail(signupEmail);
              await queryClient.invalidateQueries({ queryKey: ["/api/user"] });
              return true;
            }
            // 409 = account already exists → log in and update the profile.
            if (r.status === 409) {
              const loginRes = await fetch(`${apiBase}/api/login`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ email: signupEmail }),
              });
              if (loginRes.ok) {
                await holdLoader();
                setUserEmail(signupEmail);
                try {
                  await fetch(`${apiBase}/api/user`, {
                    method: "PATCH",
                    headers: { "Content-Type": "application/json", "x-user-email": signupEmail },
                    body: JSON.stringify({ ...profile, localDate }),
                  });
                } catch {}
                await queryClient.invalidateQueries({ queryKey: ["/api/user"] });
                return true;
              }
            }
            console.error("[flexin] signup failed", r.status);
            return false;
          }}
        />
      );
    }

    // Existing-user login (Flexin-branded; replaces legacy MONKy screen)
    return (
      <LoginEmail
        onBack={() => setAuthMode("welcome")}
        onCreateAccount={() => { setSignupStep("name-email"); setAuthMode("signup"); }}
      />
    );
  }

  // Logged in but not premium
  // • On iOS: show the in-app paywall (Apple IAP)
  // • On web: send back to login (web signup uses the Stripe paywall in the marketing flow)
  if (!user.isPremium) {
    if (IS_IOS) {
      return (
        <Paywall
          userName={user.name || "friend"}
          onUnlock={() => {
            queryClient.invalidateQueries({ queryKey: ["/api/user"] });
          }}
        />
      );
    }
    return (
      <LoginEmail
        onBack={() => { clearUserEmail(); queryClient.setQueryData(["/api/user"], null); setAuthMode("welcome"); }}
        onCreateAccount={() => { clearUserEmail(); queryClient.setQueryData(["/api/user"], null); setSignupStep("name-email"); setAuthMode("signup"); }}
      />
    );
  }

  // Flexin v1: skip the legacy ExperiencePicker (meditation-era).
  // The Sex Select screen + onboarding submission already collect everything
  // we need for a first-time user.
  void experienceDone; void setExperienceDone; void hasPickedExperience;

  // Fully set up → Flexin Home (Screen 5) or one of the Log Workout sub-screens.
  // We keep this in a tiny local state machine so the back nav between Home,
  // Log Workout (Screen 6), and Select Exercises (Screen 7) is instant and the
  // user's selection state survives navigation.
  return <AuthenticatedShell />;
}

function SignupSubmitter({ submit, onBack }: { submit: () => Promise<boolean>; onBack: () => void }) {
  // Shows "Creating your profile…" for at least ~1.6s while the account is
  // created, then App re-renders into Home once /api/user resolves.
  const [attempt, setAttempt] = useState(0);
  const [error, setError] = useState("");
  useEffect(() => {
    let live = true;
    setError("");
    submit().catch(() => false).then((ok) => {
      if (live && !ok) setError("Couldn't create your profile. Check your connection and try again.");
    });
    return () => { live = false; };
  }, [attempt]);
  return <CreatingProfile error={error} onRetry={() => setAttempt((a) => a + 1)} onBack={onBack} />;
}

type Screen =
  | { name: "tab"; tab: Tab }
  | { name: "log-exercises"; category: { key: string; name: string }; workoutId?: number | null; date?: string; back: Tab }
  | { name: "notification-settings" }
  | { name: "privacy-settings" }
  | { name: "disclaimers" };

function AuthenticatedShell() {
  // Always opens on Home.
  const [screen, setScreen] = useState<Screen>({ name: "tab", tab: "home" });
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const toast = (m: string) => { setToastMsg(m); window.setTimeout(() => setToastMsg((cur) => (cur === m ? null : cur)), 2800); };
  const [workoutSheet, setWorkoutSheet] = useState<null | { key: string; name: string }>(null);
  const [typePicker, setTypePicker] = useState(false);
  const [customPicker, setCustomPicker] = useState(false);
  const [customDraft, setCustomDraft] = useState("");
  const [weightOpen, setWeightOpen] = useState<null | "manual" | "weekly">(null);
  const [photoOpen, setPhotoOpen] = useState(false);
  const [mealDraft, setMealDraft] = useState<Draft | null>(null);
  const [completing, setCompleting] = useState(false);
  const [openDay, setOpenDay] = useState<null | DayInfo>(null);
  const [calendarOpen, setCalendarOpen] = useState(false);
  const scanner = useMealScanner((d) => setMealDraft(d), toast);
  const t = useTheme();
  const today = localDate();
  const home = useQuery<HomePayload>({ queryKey: homeKey(), queryFn: () => api.get<HomePayload>(`/api/home?date=${today}`), staleTime: 30_000 });

  // Weekly check-in prompts (weight, then photo) — once per app session.
  const [promptedThisSession, setPrompted] = useState(false);
  useEffect(() => {
    // Wait for live data: the saved copy shown at launch may be out of date.
    if (promptedThisSession || !home.data || !home.isFetchedAfterMount) return;
    setPrompted(true);
    if (home.data.checkin.weightDue) setWeightOpen("weekly");
    else if (home.data.checkin.photoDue) setPhotoOpen(true);
  }, [home.data, home.isFetchedAfterMount, promptedThisSession]);

  const squad = useSquad();
  const prs = useQuery<{ prs: unknown[] }>({ queryKey: ["v2-prs"], queryFn: () => api.get("/api/prs"), enabled: screen.name === "tab" && screen.tab === "profile" });
  const [replyTo, setReplyTo] = useState<Post | null>(null);

  // Coming back to the app: bring Home and Squad up to date.
  const freshen = () => queryClient.invalidateQueries({ predicate: (q) => ["v2-home", "v2-squad", "v2-week", "v2-chat", "v2-challenge", "/api/notifications"].includes(String(q.queryKey[0])) });
  useEffect(() => {
    let left = 0;
    const onVis = () => { if (document.hidden) left = Date.now(); else if (left && Date.now() - left > 10_000) freshen(); };
    document.addEventListener("visibilitychange", onVis);
    return () => document.removeEventListener("visibilitychange", onVis);
  }, []);

  // Each tab remembers where you were. Tapping the tab you're on goes back to the top and refreshes.
  const scrolls = useRef<Partial<Record<Tab, number>>>({});
  const goTab = (tab: Tab) => {
    if (screen.name === "tab" && screen.tab === tab) { window.scrollTo({ top: 0, behavior: "smooth" }); freshen(); return; }
    if (screen.name === "tab") scrolls.current[screen.tab] = window.scrollY;
    setReplyTo(null);
    setScreen({ name: "tab", tab });
  };
  useLayoutEffect(() => {
    // Squad always opens at the top, on the newest activity.
    const top = screen.name === "tab" && screen.tab !== "squad" ? scrolls.current[screen.tab] || 0 : 0;
    window.scrollTo({ top, behavior: "instant" as ScrollBehavior });
  }, [screen.name, screen.name === "tab" ? screen.tab : ""]);
  const openSquad = async (groupId?: number) => {
    if (groupId && groupId !== squad.data?.active?.id) {
      await api.post("/api/groups/active", { groupId }).catch(() => {});
      await squad.refetch();
    }
    goTab("squad");
  };
  const reply = async (p: Post) => { await openSquad(p.groupId); setReplyTo(p); };
  const currentTab: Tab = screen.name === "tab" ? screen.tab : screen.name === "log-exercises" ? screen.back : "profile";
  const todaysWorkoutFor = (key: string) => home.data?.week.days.find((d) => d.date === today)?.workouts.find((w) => w.category === key) || null;

  async function completeWorkout(w: { key: string; name: string }) {
    setCompleting(true);
    try {
      await api.post("/api/workout", { category: w.key, mode: "quick", localDate: today });
      queryClient.invalidateQueries({ predicate: (q) => String(q.queryKey[0]).startsWith("v2-") });
      setWorkoutSheet(null);
      toast(`${w.name} logged. Nice work.`);
    } catch (e: any) {
      toast(e?.message || "Couldn't log workout");
    } finally {
      setCompleting(false);
    }
  }
  async function createCustom() {
    const name = customDraft.trim();
    if (!name) return;
    try {
      const r = await api.post<{ key: string; name: string }>("/api/custom-workout-day", { name });
      queryClient.invalidateQueries({ predicate: (q) => String(q.queryKey[0]).startsWith("v2-") });
      setCustomDraft("");
      setCustomPicker(false);
      setWorkoutSheet({ key: r.key, name: r.name });
    } catch (e: any) { toast(e?.message || "Couldn't create workout"); }
  }

  let body: React.ReactNode;
  let showNav = true;
  if (screen.name === "log-exercises") {
    showNav = false;
    body = (
      <LogExercises
        category={screen.category}
        workoutId={screen.workoutId}
        date={screen.date}
        onBack={() => goTab(screen.back)}
        onSaved={(m) => { toast(m); goTab(screen.back); }}
      />
    );
  } else if (screen.name === "notification-settings") {
    showNav = false;
    body = <NotificationSettings onBack={() => goTab("profile")} />;
  } else if (screen.name === "privacy-settings") {
    showNav = false;
    body = <PrivacySettings onBack={() => goTab("profile")} />;
  } else if (screen.name === "disclaimers") {
    showNav = false;
    body = <Disclaimers onBack={() => goTab("profile")} />;
  } else if (screen.tab === "squad") {
    body = <SquadV2 toast={toast} replyTo={replyTo} />;
  } else if (screen.tab === "nutrition") {
    body = <Nutrition toast={toast} />;
  } else if (screen.tab === "profile") {
    body = (
      <div style={{ paddingBottom: 100 }}>
        <Profile
          hideNav
          stats={[{ label: "this week", value: home.data?.week.count ?? 0 }, { label: "PRs", value: prs.data?.prs.length ?? 0 }, { label: "squads", value: squad.data?.groups.length ?? 0 }]}
          onBack={() => goTab("home")}
          onOpenFeed={() => goTab("home")}
          onOpenSquad={() => goTab("squad")}
          onOpenLogWorkout={() => setTypePicker(true)}
          onOpenNotificationSettings={() => setScreen({ name: "notification-settings" })}
          onOpenPrivacySettings={() => setScreen({ name: "privacy-settings" })}
          onOpenDisclaimers={() => setScreen({ name: "disclaimers" })}
          onUpdateWeight={() => setWeightOpen("manual")}
          extraSections={
            <ProfileSections
              toast={toast}
              onUpdateWeight={() => setWeightOpen("manual")}
              onEditWorkout={(w) => setScreen({ name: "log-exercises", category: { key: w.category, name: w.name }, workoutId: w.id, back: "profile" })}
            />
          }
          onLogOut={() => {
            clearUserEmail();
            clearCustomExercisesForCurrentUser();
            queryClient.clear();
            resetThemeToBlue();
            window.location.hash = "";
            window.location.reload();
          }}
        />
      </div>
    );
  } else {
    body = (
      <HomeV2
        onPickWorkout={(key, name) => setWorkoutSheet({ key, name })}
        onPickCustom={() => setCustomPicker(true)}
        onUpdateWeight={() => setWeightOpen("manual")}
        onScanMeal={() => scanner.open()}
        onOpenNutrition={() => goTab("nutrition")}
        onOpenSquad={openSquad}
        onReply={reply}
        onLog={() => setTypePicker(true)}
        onOpenDay={(d) => setOpenDay(d)}
        onOpenCalendar={() => setCalendarOpen(true)}
      />
    );
  }

  const ws = workoutSheet;
  const existingToday = ws ? todaysWorkoutFor(ws.key) : null;
  const sheetBtn = (on: boolean): React.CSSProperties => ({ width: "100%", textAlign: "left", padding: "14px 14px", marginBottom: 8, borderRadius: 14, background: t.bgInput, border: "none", color: t.text, cursor: "pointer", fontWeight: 700, fontSize: 16 });

  return (
    <div style={{ minHeight: "100vh", background: t.bg }}>
      {scanner.input}
      {body}
      {showNav && (
        <AppNav
          active={currentTab}
          squadDot={squadUnseen(squad.data)}
          name={home.data?.user.name}
          profilePic={home.data?.user.profilePic}
          onTab={goTab}
          onAction={(a) => {
            if (a === "log-workout") setTypePicker(true);
            else if (a === "scan-meal") scanner.open();
            else setWeightOpen("manual");
          }}
        />
      )}

      {/* Workout type picker (from the + button) */}
      <Sheet open={typePicker} onClose={() => setTypePicker(false)} title="What are you training?">
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
          {[...WORKOUT_TYPES, ...(home.data?.customWorkouts || [])].map((w) => (
            <button key={w.key} onClick={() => { setTypePicker(false); setWorkoutSheet({ key: w.key, name: w.name }); }} style={{ ...sheetBtn(false), marginBottom: 0 }}>{w.name}</button>
          ))}
          <button onClick={() => { setTypePicker(false); setCustomPicker(true); }} style={{ ...sheetBtn(false), marginBottom: 0, color: t.accentInk }}>+ Custom</button>
        </div>
      </Sheet>

      {/* Custom workouts */}
      <Sheet open={customPicker} onClose={() => setCustomPicker(false)} title="Custom workouts">
        {(home.data?.customWorkouts || []).map((c) => (
          <button key={c.key} onClick={() => { setCustomPicker(false); setWorkoutSheet({ key: c.key, name: c.name }); }} style={sheetBtn(false)}>
            {c.name}
            <div style={{ fontSize: 13, color: t.textMuted, fontWeight: 500 }}>{daysAgoLabel(home.data?.lastTrained[c.key], today)}</div>
          </button>
        ))}
        <div style={{ display: "flex", gap: 8, marginTop: 6 }}>
          <input value={customDraft} onChange={(e) => setCustomDraft(e.target.value)} onKeyDown={(e) => e.key === "Enter" && createCustom()} placeholder="New workout name (e.g. Glutes)" maxLength={60} style={inputStyle(t)} data-testid="custom-name-input" />
          <button onClick={createCustom} style={{ padding: "0 16px", borderRadius: 12, border: "none", background: t.accent, color: t.accentText, fontWeight: 800, cursor: "pointer" }}>Create</button>
        </div>
      </Sheet>

      {/* Complete Workout vs Log Exercises */}
      <Sheet open={!!ws} onClose={() => setWorkoutSheet(null)} title={ws?.name || ""}>
        {ws && (
          <>
            <div style={{ fontSize: 14, color: t.textMuted, marginBottom: 12 }}>
              Last trained: {daysAgoLabel(home.data?.lastTrained[ws.key], today)}
            </div>
            <button
              data-testid="sheet-complete"
              disabled={!!existingToday || completing}
              onClick={() => completeWorkout(ws)}
              style={{ ...sheetBtn(!existingToday), opacity: existingToday ? 0.6 : 1, background: existingToday ? t.bgInput : tint(t) }}
            >
              {existingToday ? "Done today ✓" : completing ? "Logging…" : "Complete Workout"}
              <div style={{ fontSize: 13, color: t.textMuted, fontWeight: 500 }}>
                {existingToday ? "Already counted for today" : "Mark it done. No exercises needed."}
              </div>
            </button>
            <button
              data-testid="sheet-log-exercises"
              onClick={() => {
                setWorkoutSheet(null);
                setScreen({ name: "log-exercises", category: ws, workoutId: existingToday?.id ?? null, back: currentTab });
              }}
              style={sheetBtn(false)}
            >
              {existingToday ? "Add exercises" : "Log Exercises"}
              <div style={{ fontSize: 13, color: t.textMuted, fontWeight: 500 }}>
                {existingToday ? "Add sets, reps and weight to today's workout" : "Track sets, reps, weight and PRs"}
              </div>
            </button>
          </>
        )}
      </Sheet>

      <CalendarSheet open={calendarOpen} today={today} customs={home.data?.customWorkouts || []} onClose={() => setCalendarOpen(false)} onOpenDay={setOpenDay} />
      {/* After the calendar so it stacks on top; closing it returns to the calendar. */}
      <DaySheet
        day={openDay}
        today={today}
        customs={home.data?.customWorkouts || []}
        toast={toast}
        onClose={() => setOpenDay(null)}
        onEditExercises={(w) => { setCalendarOpen(false); setScreen({ name: "log-exercises", category: { key: w.key, name: w.name }, workoutId: w.id, back: "home" }); }}
        onLogExercisesForDay={(w, date) => { setCalendarOpen(false); setScreen({ name: "log-exercises", category: w, date, back: "home" }); }}
      />

      <WeightSheet open={!!weightOpen} weekly={weightOpen === "weekly"} current={home.data?.weight.current ?? null} toast={toast}
        onClose={() => {
          const wasWeekly = weightOpen === "weekly";
          setWeightOpen(null);
          if (wasWeekly && home.data?.checkin.photoDue) setTimeout(() => setPhotoOpen(true), 300);
        }} />
      <PhotoCheckinSheet open={photoOpen} onClose={() => setPhotoOpen(false)} toast={toast} />
      <MealEditor open={!!mealDraft} date={today} draft={mealDraft || undefined} onClose={() => setMealDraft(null)} toast={toast} />

      {toastMsg && (
        <div style={{ position: "fixed", left: 16, right: 16, bottom: 100, zIndex: 90, display: "flex", justifyContent: "center", pointerEvents: "none" }}>
          <div style={{ maxWidth: 440, background: t.bgElevated, color: t.text, boxShadow: "0 4px 14px rgba(0,0,0,0.22)", borderRadius: 14, padding: "12px 16px", fontWeight: 700, fontSize: 14, textAlign: "center" }} data-testid="toast">
            {toastMsg}
          </div>
        </div>
      )}
    </div>
  );
}

export default function App() {
  return (
    <Router hook={useHashLocation}>
      <Switch>
        <Route path="/" component={AppContent} />
        <Route component={AppContent} />
      </Switch>
      <Toaster />
    </Router>
  );
}
