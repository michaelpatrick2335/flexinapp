import React from "react";
import { useTheme } from "@/lib/ThemeProvider";
import flexinLogo from "@/assets/flexin_logo.png";

// ── Progress photo icon: camera body with lens (accent line art) ──
function CameraIcon({ color }: { color: string }) {
  return (
    <svg width="34" height="34" viewBox="0 0 32 32" fill="none" xmlns="http://www.w3.org/2000/svg">
      <path d="M11.5 7.5 13 5h6l1.5 2.5H26a2.5 2.5 0 0 1 2.5 2.5v13a2.5 2.5 0 0 1-2.5 2.5H6A2.5 2.5 0 0 1 3.5 23V10A2.5 2.5 0 0 1 6 7.5h5.5Z" stroke={color} strokeWidth="2.2" strokeLinejoin="round" />
      <circle cx="16" cy="16.5" r="5" stroke={color} strokeWidth="2.2" />
      <circle cx="24" cy="11.5" r="1.2" fill={color} />
    </svg>
  );
}

// ────────────────────────────────────────────────────────────────────────────
// Screen 1: Welcome
//
// First screen anyone sees. Pre-login, so we don't yet know sex — defaults
// to blue theme. Three CTAs:
//   • Get Started   → standard signup (Screen 2: Create Account)
//   • Log In        → existing-user login
//   • Trainer       → Trainer signup path ($99.99/mo, unlimited squads/members)
// ────────────────────────────────────────────────────────────────────────────

interface WelcomeProps {
  onGetStarted: () => void;
  onLogIn: () => void;
  onTrainerSignup: () => void;
}

export function Welcome({ onGetStarted, onLogIn, onTrainerSignup }: WelcomeProps) {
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
      <div style={{ flex: "0 0 auto", textAlign: "center", marginTop: "8vh", marginBottom: "5vh", zIndex: 1 }}>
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
      <div style={{ display: "flex", flexDirection: "column", gap: 14, zIndex: 1, marginBottom: 28 }}>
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

      {/* Feature card */}
      <div style={{ zIndex: 1, marginBottom: 20 }}>
        <FeatureCard
          title="Progress Photos"
          body="Snap weekly photos. See real side-by-side change."
          icon={<CameraIcon color={t.accent} />}
          theme={t}
        />
      </div>

      {/* Trainer CTA — secondary path at the bottom */}
      <div
        style={{
          marginTop: "auto",
          textAlign: "center",
          paddingTop: 18,
          paddingBottom: 8,
          borderTop: `1px solid ${t.border}`,
          zIndex: 1,
        }}
      >
        <p style={{ color: t.textMuted, fontSize: "0.85rem", marginBottom: 8 }}>
          Are you a fitness trainer?
        </p>
        <button
          onClick={onTrainerSignup}
          data-testid="button-trainer-signup"
          style={{
            background: "transparent",
            color: t.accent,
            border: "none",
            fontSize: "0.95rem",
            fontWeight: 600,
            cursor: "pointer",
            padding: "6px 12px",
            textDecoration: "underline",
            textUnderlineOffset: 4,
          }}
        >
          Trainer Sign Up
        </button>
      </div>
    </div>
  );
}

// ── Sub-component: feature card ─────────────────────────────────────────────
function FeatureCard({
  title,
  body,
  icon,
  theme,
}: {
  title: string;
  body: string;
  icon: React.ReactNode;
  theme: ReturnType<typeof useTheme>;
}) {
  return (
    <div
      style={{
        background: theme.bgElevated,
        border: `1px solid ${theme.border}`,
        borderRadius: 14,
        padding: "16px 18px",
        textAlign: "left",
        boxShadow: `0 0 24px ${theme.accentSoft}`,
        display: "flex",
        flexDirection: "row",
        alignItems: "center",
        gap: 16,
      }}
    >
      <div style={{ filter: `drop-shadow(0 0 8px ${theme.accentGlow})`, lineHeight: 0, flex: "0 0 auto" }}>
        {icon}
      </div>
      <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
      <div
        style={{
          color: theme.text,
          fontWeight: 700,
          fontSize: "1rem",
          lineHeight: 1.2,
        }}
      >
        {title}
      </div>
      <div
        style={{
          color: theme.textMuted,
          fontSize: "0.85rem",
          lineHeight: 1.35,
        }}
      >
        {body}
      </div>
      </div>
    </div>
  );
}
