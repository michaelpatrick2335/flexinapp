import React, { useState } from "react";
import { useTheme } from "@/lib/ThemeProvider";
import { queryClient, setUserEmail, API_BASE } from "@/lib/queryClient";
import { identifyUser } from "@/lib/iap";
import flexinLogo from "@/assets/flexin_logo.png";

// Flexin-branded login for existing users (email only, matches signup).
// Replaces the legacy MONKy-styled Onboarding screen.
interface Props {
  onBack: () => void;
  onCreateAccount: () => void;
}

export function LoginEmail({ onBack, onCreateAccount }: Props) {
  const t = useTheme();
  const [email, setEmail] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const trimmed = email.trim().toLowerCase();
  const valid = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed);

  const submit = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!valid || loading) { if (!valid) setError("Enter a valid email address."); return; }
    setLoading(true); setError("");
    try {
      const res = await fetch(`${API_BASE}/api/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: trimmed }),
      });
      const data = await res.json().catch(() => ({}));
      const userData = (data as any).user ?? data;
      if (res.ok && userData?.isPremium !== undefined) {
        setUserEmail(trimmed);
        identifyUser(trimmed).catch(() => {});
        queryClient.setQueryData(["/api/user"], userData);
        queryClient.invalidateQueries({ queryKey: ["/api/user"] });
      } else if (res.status === 404) {
        setError("No account found with that email. Tap Create Account to sign up.");
      } else {
        setError((data as any).error || "Something went wrong. Please try again.");
      }
    } catch {
      setError("Connection error. Please try again.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div
      style={{
        position: "relative",
        minHeight: "100dvh",
        background: t.bg,
        color: t.text,
        padding: "max(20px, env(safe-area-inset-top)) 24px max(20px, env(safe-area-inset-bottom)) 24px",
        display: "flex",
        flexDirection: "column",
        overflow: "hidden",
      }}
    >
      <div className="theme-arc" aria-hidden />
      <button
        onClick={onBack}
        aria-label="Back"
        data-testid="button-back"
        style={{
          position: "absolute", top: "max(16px, env(safe-area-inset-top))", left: 16,
          background: "transparent", border: "none", color: t.text, fontSize: "1.6rem",
          cursor: "pointer", padding: 6, lineHeight: 1, zIndex: 2,
        }}
      >
        ‹
      </button>

      <div style={{ textAlign: "center", marginTop: "9vh", marginBottom: "5vh", zIndex: 1 }}>
        <img
          src={flexinLogo}
          alt="Flexin"
          style={{
            width: "min(52vw, 220px)", height: "auto", display: "inline-block",
            filter: t.name === "pink"
              ? `drop-shadow(0 0 18px ${t.accentGlow}) brightness(0) saturate(100%) invert(38%) sepia(91%) saturate(2200%) hue-rotate(316deg) brightness(101%) contrast(101%)`
              : `drop-shadow(0 0 18px ${t.accentGlow})`,
          }}
        />
      </div>

      <div style={{ marginBottom: 22, zIndex: 1 }}>
        <h1 style={{ fontFamily: "inherit", fontSize: "1.9rem", fontWeight: 800, margin: "0 0 8px", letterSpacing: "-0.01em", lineHeight: 1.15 }}>
          Welcome back.
        </h1>
        <p style={{ fontSize: "1rem", color: t.textMuted, margin: 0, lineHeight: 1.4 }}>
          Log in with the email you signed up with.
        </p>
      </div>

      <form onSubmit={submit} style={{ display: "flex", flexDirection: "column", gap: 12, zIndex: 1 }}>
        <label htmlFor="login-email" style={{ fontSize: "0.85rem", fontWeight: 600, color: t.textMuted }}>
          Email
        </label>
        <input
          id="login-email"
          data-testid="input-login-email"
          type="email"
          autoComplete="email"
          autoCapitalize="none"
          autoCorrect="off"
          value={email}
          onChange={(e) => { setEmail(e.target.value); setError(""); }}
          placeholder="you@example.com"
          style={{
            background: t.bgElevated, border: `1px solid ${email ? t.accent : t.border}`,
            borderRadius: 14, padding: "14px 16px", fontSize: 16, color: t.text,
            outline: "none", width: "100%", fontFamily: "inherit", minHeight: 52, boxSizing: "border-box",
          }}
        />
        {error && (
          <div
            role="alert"
            style={{
              padding: "10px 14px", borderRadius: 12, fontSize: "0.9rem",
              background: "rgba(239,68,68,0.12)", border: "1px solid rgba(239,68,68,0.3)", color: "#ef4444",
            }}
          >
            {error}
          </div>
        )}
        <button
          type="submit"
          className="btn-primary-theme"
          data-testid="button-login-submit"
          disabled={loading}
          style={{ fontSize: "1.05rem", fontWeight: 600, marginTop: 10, opacity: loading ? 0.6 : 1 }}
        >
          {loading ? "Logging in..." : "Log In"}
        </button>
      </form>

      <div style={{ marginTop: "auto", textAlign: "center", paddingTop: 24, zIndex: 1 }}>
        <p style={{ color: t.textMuted, fontSize: "0.9rem", margin: "0 0 10px" }}>New to Flexin?</p>
        <button
          onClick={onCreateAccount}
          className="btn-outlined-theme"
          data-testid="button-switch-to-signup"
          style={{ fontSize: "1rem", fontWeight: 600, width: "100%" }}
        >
          Create Account
        </button>
      </div>
    </div>
  );
}
