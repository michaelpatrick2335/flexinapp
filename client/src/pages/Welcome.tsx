import React from "react";
import { useTheme } from "@/lib/ThemeProvider";
import flexinLogo from "@/assets/flexin_logo.png";

// ────────────────────────────────────────────────────────────────────────────
// Screen 1: Welcome
//
// First screen anyone sees. Pre-login, so we don't yet know sex — defaults
// to blue theme. Only two CTAs (per product direction):
//   • Get Started   → standard signup (Screen 2: Create Account)
//   • Log In        → existing-user login
// The trainer signup flow still exists in App.tsx; it's just not linked here.
// ────────────────────────────────────────────────────────────────────────────

interface WelcomeProps {
  onGetStarted: () => void;
  onLogIn: () => void;
  onTrainerSignup?: () => void;
}

export function Welcome({ onGetStarted, onLogIn }: WelcomeProps) {
  const t = useTheme();

  // TestFlight requirement: always render this screen starting at the top.
  // iOS WKWebView remembers scroll position across navigations, so the
  // welcome page sometimes mounted with the trainer CTA already in view.
  // We force the window (and html/body) back to (0,0) on mount and lock
  // body scroll while this screen is visible so a stray drag can't bump
  // the page mid-render.
  React.useEffect(() => {
    try {
      window.scrollTo(0, 0);
      document.documentElement.scrollTop = 0;
      document.body.scrollTop = 0;
      const prevOverflow = document.body.style.overflow;
      document.body.style.overflow = "hidden";
      return () => {
        document.body.style.overflow = prevOverflow;
      };
    } catch {}
  }, []);

  return (
    <div
      style={{
        position: "relative",
        minHeight: "100dvh",
        background: t.bg,
        color: t.text,
        padding: "max(20px, env(safe-area-inset-top)) 20px max(20px, env(safe-area-inset-bottom)) 20px",
        display: "flex",
        flexDirection: "column",
        overflow: "hidden",
      }}
    >
      {/* Decorative arc lines top-right */}
      <div className="theme-arc" aria-hidden />

      {/* Logo (centered, glowing) */}
      <div style={{ flex: "0 0 auto", textAlign: "center", marginTop: "auto", marginBottom: "6vh", zIndex: 1 }}>
        <img
          src={flexinLogo}
          alt="Flexin"
          style={{
            width: "min(70vw, 320px)",
            height: "auto",
            display: "inline-block",
            // Logo is a transparent-PNG white wordmark. On the pink theme we
            // tint it to the accent color so it doesn't get lost on the light
            // background. On dark themes the white wordmark stands on its own.
            filter:
              t.name === "pink"
                ? `drop-shadow(0 0 18px ${t.accentGlow}) brightness(0) saturate(100%) invert(38%) sepia(91%) saturate(2200%) hue-rotate(316deg) brightness(101%) contrast(101%)`
                : `drop-shadow(0 0 18px ${t.accentGlow})`,
          }}
        />
      </div>

      {/* CTA buttons */}
      <div style={{ display: "flex", flexDirection: "column", gap: 14, zIndex: 1, marginBottom: "auto" }}>
        <button
          onClick={onGetStarted}
          className="btn-primary-theme"
          data-testid="button-get-started"
          style={{ fontSize: "1.05rem", fontWeight: 600 }}
        >
          Get Started
        </button>
        <button
          onClick={onLogIn}
          className="btn-outlined-theme"
          data-testid="button-log-in"
          style={{ fontSize: "1.05rem", fontWeight: 600 }}
        >
          Log In
        </button>
      </div>

    </div>
  );
}

