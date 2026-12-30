import React, { useEffect, useState } from "react";
import { useTheme } from "@/lib/ThemeProvider";
import { Logo } from "@/components/Logo";
import { API_BASE } from "@/lib/queryClient";
import { WEIGHT_GOALS, type WeightGoal } from "@/lib/v2";
import { getPendingCode, setPendingCode, onPendingCode, parseSquadCode } from "@/lib/squadCode";

// ────────────────────────────────────────────────────────────────────────────
// Simple signup (no avatars):
//   1. SignupName      first name, last name, email
//   2. SexSelect       man or woman → flips to blue (men) or white/pink (women)
//   3. SignupBody      height + weight + add/lose weight (the only time we ask)
//   4. CreatingProfile loading screen while the account is created → Home
// ────────────────────────────────────────────────────────────────────────────

function Shell({ onBack, step, children }: { onBack?: () => void; step?: number; children: React.ReactNode }) {
  const t = useTheme();
  useEffect(() => { try { window.scrollTo(0, 0); } catch {} }, []);
  return (
    <div style={{ position: "relative", minHeight: "100dvh", background: t.bg, color: t.text, padding: "max(20px, env(safe-area-inset-top)) 24px max(24px, env(safe-area-inset-bottom)) 24px", display: "flex", flexDirection: "column", overflow: "hidden", boxSizing: "border-box" }}>
      {t.name !== "pink" && <div className="theme-arc" aria-hidden />}
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", minHeight: 40, zIndex: 2 }}>
        {onBack ? (
          <button onClick={onBack} aria-label="Back" data-testid="button-back" style={{ background: "transparent", border: "none", color: t.text, fontSize: "1.6rem", cursor: "pointer", padding: 6, lineHeight: 1 }}>‹</button>
        ) : <span />}
        {step && (
          <div style={{ display: "flex", gap: 6 }}>
            {[1, 2, 3].map((i) => (
              <span key={i} style={{ width: i === step ? 22 : 8, height: 8, borderRadius: 4, background: i <= step ? t.accent : t.border, transition: "width .2s" }} />
            ))}
          </div>
        )}
        <span style={{ width: 34 }} />
      </div>
      {children}
    </div>
  );
}

function Field({ label, id, style, ...rest }: { label: string; id: string } & React.InputHTMLAttributes<HTMLInputElement>) {
  const t = useTheme();
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 6, minWidth: 0, flex: 1 }}>
      <label htmlFor={id} style={{ fontSize: "0.85rem", fontWeight: 600, color: t.textMuted }}>{label}</label>
      <input
        id={id}
        {...rest}
        style={{ background: t.bgElevated, border: `1px solid ${rest.value ? t.accent : t.borderStrong}`, borderRadius: 14, padding: "14px 16px", fontSize: 16, color: t.text, outline: "none", width: "100%", fontFamily: "inherit", minHeight: 52, boxSizing: "border-box", ...style }}
      />
    </div>
  );
}

function Title({ title, sub }: { title: string; sub: string }) {
  const t = useTheme();
  return (
    <div style={{ margin: "6vh 0 26px", zIndex: 1 }}>
      <h1 style={{ fontFamily: "inherit", fontSize: "1.9rem", fontWeight: 800, margin: "0 0 8px", letterSpacing: "-0.01em", lineHeight: 1.15, color: t.text }}>{title}</h1>
      <p style={{ fontSize: "1rem", color: t.textMuted, margin: 0, lineHeight: 1.4 }}>{sub}</p>
    </div>
  );
}

function ErrorBox({ msg }: { msg: string }) {
  if (!msg) return null;
  return <div role="alert" style={{ padding: "10px 14px", borderRadius: 12, fontSize: "0.9rem", background: "rgba(239,68,68,0.12)", border: "1px solid rgba(239,68,68,0.3)", color: "#ef4444" }}>{msg}</div>;
}

// ── Step 1: name + email ────────────────────────────────────────────────────
export function SignupName({ initial, onContinue, onBack, onLogIn }: {
  initial: { first: string; last: string; email: string };
  onContinue: (d: { first: string; last: string; email: string }) => void;
  onBack: () => void;
  onLogIn: () => void;
}) {
  const t = useTheme();
  const [first, setFirst] = useState(initial.first);
  const [last, setLast] = useState(initial.last);
  const [email, setEmail] = useState(initial.email);
  const [err, setErr] = useState("");
  // Squad code: fills itself in when the person came from an invite link.
  const [code, setCode] = useState(getPendingCode);
  const [squadName, setSquadName] = useState("");
  const [checking, setChecking] = useState(false);
  useEffect(() => onPendingCode(() => { const c = getPendingCode(); if (c) setCode(c); }), []);
  /** Squad name, "" when the code is wrong, null when we couldn't check. */
  const lookup = async (c: string): Promise<string | null> => {
    try {
      const r = await fetch(`${API_BASE}/api/groups/lookup/${encodeURIComponent(c)}`);
      if (r.status === 404) return "";
      return r.ok ? (await r.json()).name || "your squad" : null;
    } catch { return null; }
  };
  useEffect(() => {
    setSquadName("");
    if (code.length < 6) return;
    let live = true;
    const id = window.setTimeout(() => lookup(code).then((n) => { if (live && n) setSquadName(n); }), 250);
    return () => { live = false; window.clearTimeout(id); };
  }, [code]);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (checking) return;
    const f = first.trim(), l = last.trim(), m = email.trim().toLowerCase();
    if (!f || !l) return setErr("Enter your first and last name.");
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(m)) return setErr("Enter a valid email address.");
    if (code && !squadName) {
      setChecking(true);
      const n = await lookup(code);
      setChecking(false);
      if (n === "") return setErr("That squad code didn't work. Check it, or leave it blank and add it later.");
    }
    setPendingCode(code);
    onContinue({ first: f.slice(0, 30), last: l.slice(0, 30), email: m });
  };
  return (
    <Shell onBack={onBack} step={1}>
      <Title title="Let's set you up." sub="What should we call you?" />
      <form onSubmit={submit} style={{ display: "flex", flexDirection: "column", gap: 14, zIndex: 1 }}>
        <div style={{ display: "flex", gap: 10 }}>
          <Field label="First name" id="su-first" data-testid="input-first-name" autoComplete="given-name" value={first} onChange={(e) => { setFirst(e.target.value); setErr(""); }} placeholder="First" maxLength={30} />
          <Field label="Last name" id="su-last" data-testid="input-last-name" autoComplete="family-name" value={last} onChange={(e) => { setLast(e.target.value); setErr(""); }} placeholder="Last" maxLength={30} />
        </div>
        <Field label="Email" id="su-email" data-testid="input-email" type="email" autoComplete="email" autoCapitalize="none" autoCorrect="off" value={email} onChange={(e) => { setEmail(e.target.value); setErr(""); }} placeholder="you@example.com" />
        <Field label="Squad code (optional)" id="su-code" data-testid="input-squad-code" autoComplete="off" autoCapitalize="characters" autoCorrect="off" spellCheck={false} value={code} onChange={(e) => { setCode(parseSquadCode(e.target.value)); setErr(""); }} placeholder="Got a code? Add it here" style={code ? { letterSpacing: 3, fontWeight: 800 } : undefined} />
        {squadName && <div data-testid="squad-code-ok" style={{ fontSize: "0.9rem", color: t.textMuted, marginTop: -6 }}>You'll join <strong style={{ color: t.text }}>{squadName}</strong>.</div>}
        <ErrorBox msg={err} />
        <button type="submit" className="btn-primary-theme" data-testid="button-continue" style={{ fontSize: "1.05rem", fontWeight: 600, marginTop: 8 }}>{checking ? "Checking code…" : "Continue"}</button>
      </form>
      <div style={{ marginTop: "auto", textAlign: "center", paddingTop: 24, zIndex: 1 }}>
        <p style={{ color: t.textMuted, fontSize: "0.72rem", lineHeight: 1.5, margin: "0 auto 12px", maxWidth: 330 }}>
          By continuing, you confirm you are 13 or older (16+ in the EU/UK), you accept the inherent risks of strength training, and you agree to our{" "}
          <a href="https://www.flexinfitapp.com/terms.html" target="_blank" rel="noreferrer" style={{ color: t.accent, textDecoration: "underline" }}>Terms</a>,{" "}
          <a href="https://www.flexinfitapp.com/privacy.html" target="_blank" rel="noreferrer" style={{ color: t.accent, textDecoration: "underline" }}>Privacy Policy</a>, and Medical &amp; Fitness Disclaimer.
        </p>
        <p style={{ color: t.textMuted, fontSize: "0.9rem", margin: 0 }}>
          Already have an account?{" "}
          <button onClick={onLogIn} style={{ background: "transparent", border: "none", color: t.accent, fontWeight: 700, cursor: "pointer", fontSize: "0.9rem", padding: 0 }}>Log in</button>
        </p>
      </div>
    </Shell>
  );
}

// ── Step 3: height + weight ─────────────────────────────────────────────────
export function SignupBody({ initial, onContinue, onBack }: {
  initial: { feet: string; inches: string; lbs: string; goal: WeightGoal | null };
  onContinue: (d: { heightIn: number; weightLbs: number; feet: string; inches: string; lbs: string; goal: WeightGoal | null }) => void;
  onBack: () => void;
}) {
  const [feet, setFeet] = useState(initial.feet);
  const [inches, setInches] = useState(initial.inches);
  const [lbs, setLbs] = useState(initial.lbs);
  const [goal, setGoal] = useState<WeightGoal | null>(initial.goal);
  const t = useTheme();
  const [err, setErr] = useState("");
  const digits = (v: string, dot = false) => v.replace(dot ? /[^0-9.]/g : /[^0-9]/g, "");
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const f = Number(feet), i = Number(inches || 0), w = Number(lbs);
    if (!f || f < 3 || f > 8 || i < 0 || i > 11) return setErr("Enter your height in feet and inches.");
    if (!w || w < 50 || w > 1000) return setErr("Enter your weight in lbs.");
    onContinue({ heightIn: f * 12 + i, weightLbs: Math.round(w * 10) / 10, feet, inches, lbs, goal });
  };
  return (
    <Shell onBack={onBack} step={3}>
      <Title title="Your height & weight." sub="Used to set your daily protein target and track your progress. Only you can see these." />
      <form onSubmit={submit} style={{ display: "flex", flexDirection: "column", gap: 14, zIndex: 1 }}>
        <div style={{ display: "flex", gap: 10 }}>
          <Field label="Height (ft)" id="su-ft" data-testid="input-feet" inputMode="numeric" value={feet} onChange={(e) => { setFeet(digits(e.target.value).slice(0, 1)); setErr(""); }} placeholder="5" />
          <Field label="(in)" id="su-in" data-testid="input-inches" inputMode="numeric" value={inches} onChange={(e) => { setInches(digits(e.target.value).slice(0, 2)); setErr(""); }} placeholder="10" />
        </div>
        <Field label="Weight (lbs)" id="su-lbs" data-testid="input-weight" inputMode="decimal" value={lbs} onChange={(e) => { setLbs(digits(e.target.value, true).slice(0, 5)); setErr(""); }} placeholder="170" />
        <div role="group" aria-labelledby="su-goal" style={{ display: "flex", flexDirection: "column", gap: 6 }}>
          <span id="su-goal" style={{ fontSize: "0.85rem", fontWeight: 600, color: t.textMuted }}>I want to (optional)</span>
          <div style={{ display: "flex", gap: 10 }}>
            {WEIGHT_GOALS.map((g) => {
              const on = goal === g.key;
              return <button key={g.key} type="button" aria-pressed={on} data-testid={`goal-${g.key}`} onClick={() => setGoal(on ? null : g.key)} style={{ flex: 1, minHeight: 52, borderRadius: 14, border: `1px solid ${on ? t.accent : t.borderStrong}`, background: on ? t.accent : t.bgElevated, color: on ? t.accentText : t.text, fontSize: 16, fontWeight: 700, fontFamily: "inherit", cursor: "pointer" }}>{g.label}</button>;
            })}
          </div>
        </div>
        <ErrorBox msg={err} />
        <button type="submit" className="btn-primary-theme" data-testid="button-continue" style={{ fontSize: "1.05rem", fontWeight: 600, marginTop: 8 }}>Create My Profile</button>
      </form>
    </Shell>
  );
}

// ── Step 4: loading ─────────────────────────────────────────────────────────
export function CreatingProfile({ error, onRetry, onBack }: { error?: string; onRetry: () => void; onBack: () => void }) {
  const t = useTheme();
  const pink = t.name === "pink";
  return (
    <Shell>
      <style>{`@keyframes flxPulse{0%,100%{transform:scale(1);opacity:1}50%{transform:scale(1.06);opacity:.75}}@keyframes flxSpin{to{transform:rotate(360deg)}}`}</style>
      <div style={{ flex: 1, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", textAlign: "center", zIndex: 1, gap: 26 }} data-testid="creating-profile">
        <Logo width="min(52vw, 220px)" style={{ animation: error ? "none" : "flxPulse 1.6s ease-in-out infinite" }} />
        {error ? (
          <>
            <div style={{ fontSize: 17, fontWeight: 700 }}>{error}</div>
            <div style={{ display: "flex", flexDirection: "column", gap: 10, width: "100%", maxWidth: 320 }}>
              <button className="btn-primary-theme" onClick={onRetry}>Try again</button>
              <button className="btn-outlined-theme" onClick={onBack}>Back</button>
            </div>
          </>
        ) : (
          <>
            <span style={{ width: 34, height: 34, borderRadius: 17, border: `3px solid ${t.border}`, borderTopColor: t.accent, animation: "flxSpin .9s linear infinite" }} />
            <div style={{ fontSize: 20, fontWeight: 800 }}>Creating your profile…</div>
          </>
        )}
      </div>
    </Shell>
  );
}
