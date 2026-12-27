import React, { useState } from "react";
import { useTheme } from "@/lib/ThemeProvider";
import { tap } from "@/lib/haptics";

export type Tab = "home" | "squad" | "nutrition" | "profile";
export type PlusAction = "log-workout" | "scan-meal" | "update-weight";

/** Bottom nav: Home, Squad, center +, Nutrition, Profile. The + opens three quick actions. */
export function AppNav({ active, onTab, onAction, squadDot, name, profilePic }: { active: Tab; onTab: (t: Tab) => void; onAction: (a: PlusAction) => void; squadDot?: boolean; name?: string; profilePic?: string | null }) {
  const t = useTheme();
  const [open, setOpen] = useState(false);
  const item = (tab: Tab, label: string, icon: (on: boolean) => React.ReactNode) => (
    <button
      onClick={() => { tap(); onTab(tab); }}
      aria-label={label}
      aria-current={active === tab ? "page" : undefined}
      data-testid={`nav-${tab}`}
      style={{ position: "relative", background: "transparent", border: "none", cursor: "pointer", display: "grid", placeItems: "center", width: 58, height: 48, padding: 0 }}
    >
      {icon(active === tab)}
      {tab === "squad" && squadDot && active !== "squad" && <span data-testid="squad-dot" style={{ position: "absolute", top: 8, right: 11, width: 10, height: 10, borderRadius: 5, background: "#ff3347", border: `1.5px solid ${t.bg}` }} />}
    </button>
  );
  return (
    <>
      {open && (
        <div data-no-pull className="flx-backdrop" onClick={() => setOpen(false)} style={{ position: "fixed", inset: 0, zIndex: 60, background: "rgba(0,0,0,0.55)", backdropFilter: "blur(4px)" }}>
          <div
            className="flx-sheet"
            onClick={(e) => e.stopPropagation()}
            style={{ position: "absolute", left: 0, right: 0, bottom: 0, background: t.bgElevated, borderRadius: "18px 18px 0 0", padding: "18px 18px max(env(safe-area-inset-bottom), 18px)", maxWidth: 480, margin: "0 auto" }}
          >
            <div style={{ width: 40, height: 4, borderRadius: 2, background: t.border, margin: "0 auto 14px" }} />
            {([
              ["log-workout", "Log Workout", "Mark a workout done or log sets"],
              ["scan-meal", "Scan Meal", "Snap a photo to estimate protein"],
              ["update-weight", "Update Weight", "Record today's weigh-in"],
            ] as [PlusAction, string, string][]).map(([key, label, sub]) => (
              <button
                key={key}
                data-testid={`plus-${key}`}
                onClick={() => { setOpen(false); onAction(key); }}
                style={{ width: "100%", textAlign: "left", display: "flex", alignItems: "center", gap: 14, padding: "14px 14px", marginBottom: 10, borderRadius: 14, background: t.bgInput, border: "none", color: t.text, cursor: "pointer" }}
              >
                <span style={{ width: 38, height: 38, borderRadius: 19, display: "grid", placeItems: "center", background: t.accentSoft, color: t.accentInk, fontWeight: 800, fontSize: 18 }}>
                  {key === "log-workout" ? "✓" : key === "scan-meal" ? <CameraIcon color={t.accent} /> : "lb"}
                </span>
                <span>
                  <div style={{ fontWeight: 700, fontSize: 16 }}>{label}</div>
                  <div style={{ fontSize: 13, color: t.textMuted }}>{sub}</div>
                </span>
              </button>
            ))}
          </div>
        </div>
      )}
      <nav
        style={{ position: "fixed", left: 0, right: 0, bottom: 0, zIndex: 50, paddingBottom: "max(env(safe-area-inset-bottom), 4px)", background: t.bg, borderTop: `1px solid ${t.border}` }}
      >
        <div style={{ maxWidth: 480, margin: "0 auto", padding: "0 8px", display: "flex", alignItems: "center", justifyContent: "space-between" }}>
          {item("home", "Home", (on) => <HomeIcon color={t.text} size={27} filled={on} />)}
          {item("squad", "Squad", (on) => <SquadIcon color={t.text} size={28} filled={on} />)}
          <button
            aria-label="Quick add"
            data-testid="nav-plus"
            onClick={() => { tap(); setOpen(true); }}
            style={{ width: 48, height: 34, padding: 0, borderRadius: 11, border: "none", cursor: "pointer", background: `linear-gradient(135deg, ${t.gradientFrom}, ${t.gradientTo})`, display: "grid", placeItems: "center" }}
          >
            <svg width="22" height="22" viewBox="0 0 24 24"><path d="M12 5v14M5 12h14" stroke={t.accentText} strokeWidth="2.8" strokeLinecap="round" /></svg>
          </button>
          {item("nutrition", "Nutrition", (on) => <ForkIcon color={t.text} size={27} filled={on} />)}
          {item("profile", "Profile", (on) => (
            <span style={{ width: 28, height: 28, boxSizing: "content-box", borderRadius: 12, padding: 1.5, border: `2px solid ${on ? t.text : "transparent"}`, display: "grid", placeItems: "center" }}>
              {profilePic
                ? <img src={profilePic} alt="" style={{ width: 28, height: 28, borderRadius: 9, objectFit: "cover" }} />
                : <span style={{ width: 28, height: 28, borderRadius: 9, background: t.accentSoft, color: t.text, fontWeight: 800, fontSize: 13, display: "grid", placeItems: "center" }}>{(name || "F")[0].toUpperCase()}</span>}
            </span>
          ))}
        </div>
      </nav>
    </>
  );
}

export function HomeIcon({ color, size = 22, filled }: { color: string; size?: number; filled?: boolean }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <path d="M4 10.5 12 4l8 6.5V20a1 1 0 0 1-1 1h-4.5v-6h-5v6H5a1 1 0 0 1-1-1v-9.5z" fill={filled ? color : "none"} stroke={color} strokeWidth="1.7" strokeLinejoin="round" />
    </svg>
  );
}
export function SquadIcon({ color, size = 22, filled }: { color: string; size?: number; filled?: boolean }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <circle cx="12" cy="8" r="3" fill={filled ? color : "none"} stroke={color} strokeWidth="1.6" />
      <circle cx="5.5" cy="10" r="2.2" fill={filled ? color : "none"} stroke={color} strokeWidth="1.5" />
      <circle cx="18.5" cy="10" r="2.2" fill={filled ? color : "none"} stroke={color} strokeWidth="1.5" />
      <path d="M6.5 19c0-3 2.5-5 5.5-5s5.5 2 5.5 5M1.5 18c0-2 1.6-3.5 4-3.5M22.5 18c0-2-1.6-3.5-4-3.5" stroke={color} fill={filled ? color : "none"} strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  );
}
export function ForkIcon({ color, size = 22, filled }: { color: string; size?: number; filled?: boolean }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <path d="M7 3v8M4.5 3v5a2.5 2.5 0 0 0 5 0V3M7 11v10M16.5 3c-2 0-3 2.5-3 6s1.5 4 3 4v8M16.5 3v18" stroke={color} strokeWidth={filled ? 2.7 : 1.6} strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
export function ProfileIcon({ color, size = 22 }: { color: string; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <circle cx="12" cy="8" r="3.6" stroke={color} strokeWidth="1.6" />
      <path d="M4.5 20c0-3.6 3.4-6.4 7.5-6.4s7.5 2.8 7.5 6.4" stroke={color} strokeWidth="1.6" strokeLinecap="round" />
    </svg>
  );
}
export function CameraIcon({ color, size = 20 }: { color: string; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <path d="M4 8h3l1.5-2h7L17 8h3a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1z" stroke={color} strokeWidth="1.6" strokeLinejoin="round" />
      <circle cx="12" cy="13.5" r="3.5" stroke={color} strokeWidth="1.6" />
    </svg>
  );
}
export function BellIcon({ color, size = 22 }: { color: string; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <path d="M6 9a6 6 0 0 1 12 0v4l1.5 3h-15L6 13V9z" stroke={color} strokeWidth="1.6" strokeLinejoin="round" />
      <path d="M10 19a2 2 0 0 0 4 0" stroke={color} strokeWidth="1.6" strokeLinecap="round" />
    </svg>
  );
}

/** Top bar that stays put: never scrolls with the page, and nothing shows above it. */
export function PinnedHeader({ children, testId }: { children: React.ReactNode; testId?: string }) {
  const t = useTheme();
  return (
    <>
      <div data-testid={testId} style={{ position: "fixed", top: 0, left: 0, right: 0, zIndex: 20, background: t.bg }}>
        <div aria-hidden style={{ position: "absolute", left: 0, right: 0, bottom: "100%", height: 120, background: t.bg }} />
        <div style={{ maxWidth: 480, height: 48, boxSizing: "content-box", margin: "0 auto", padding: "max(env(safe-area-inset-top), 8px) 14px 4px" }}>
          <div style={{ height: 48, display: "flex", alignItems: "center", justifyContent: "space-between" }}>{children}</div>
        </div>
      </div>
      <div aria-hidden style={{ height: "calc(max(env(safe-area-inset-top), 8px) + 52px)" }} />
    </>
  );
}

/** Shared card container matching the new Home look. */
export function Card({ children, style, flat }: { children: React.ReactNode; style?: React.CSSProperties; /** No fill, for sections whose tiles are the cards. */ flat?: boolean }) {
  const t = useTheme();
  return (
    <div
      style={{
        background: t.bgElevated,
        borderRadius: 14,
        padding: 16,
        ...style,
        ...(flat ? { background: "transparent", borderRadius: 0, padding: 0 } : {}),
      }}
    >
      {children}
    </div>
  );
}

/** Generic bottom sheet / modal. */
export function Sheet({ open, onClose, title, children }: { open: boolean; onClose: () => void; title?: string; children: React.ReactNode }) {
  const t = useTheme();
  if (!open) return null;
  return (
    <div data-no-pull className="flx-backdrop" onClick={onClose} style={{ position: "fixed", inset: 0, zIndex: 70, background: "rgba(0,0,0,0.6)", backdropFilter: "blur(4px)", display: "flex", alignItems: "flex-end", justifyContent: "center" }}>
      <div
        className="flx-sheet"
        onClick={(e) => e.stopPropagation()}
        style={{ width: "100%", maxWidth: 480, maxHeight: "88vh", overflowY: "auto", background: t.bgElevated, color: t.text, borderRadius: "18px 18px 0 0", padding: "16px 18px max(env(safe-area-inset-bottom), 20px)" }}
      >
        <div style={{ width: 40, height: 4, borderRadius: 2, background: t.border, margin: "0 auto 12px" }} />
        {title && (
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 12 }}>
            <div style={{ fontSize: 19, fontWeight: 800 }}>{title}</div>
            <button onClick={onClose} aria-label="Close" style={{ background: "transparent", border: "none", color: t.textMuted, fontSize: 24, cursor: "pointer", lineHeight: 1 }}>×</button>
          </div>
        )}
        {children}
      </div>
    </div>
  );
}

export function PrimaryButton({ children, onClick, disabled, style, testId }: { children: React.ReactNode; onClick?: () => void; disabled?: boolean; style?: React.CSSProperties; testId?: string }) {
  const t = useTheme();
  return (
    <button
      data-testid={testId}
      onClick={onClick}
      disabled={disabled}
      style={{ width: "100%", padding: "14px 16px", borderRadius: 14, border: "none", cursor: disabled ? "default" : "pointer", opacity: disabled ? 0.55 : 1, background: `linear-gradient(135deg, ${t.gradientFrom}, ${t.gradientTo})`, color: t.accentText, fontWeight: 800, fontSize: 16, boxShadow: "0 1px 2px rgba(0,0,0,0.18)", ...style }}
    >
      {children}
    </button>
  );
}
export function GhostButton({ children, onClick, style, testId }: { children: React.ReactNode; onClick?: () => void; style?: React.CSSProperties; testId?: string }) {
  const t = useTheme();
  return (
    <button
      data-testid={testId}
      onClick={onClick}
      style={{ width: "100%", padding: "13px 16px", borderRadius: 14, cursor: "pointer", background: t.bgInput, color: t.text, border: "none", fontWeight: 700, fontSize: 15, ...style }}
    >
      {children}
    </button>
  );
}
export function inputStyle(t: any): React.CSSProperties {
  return { width: "100%", padding: "12px 14px", borderRadius: 12, border: "none", background: t.bgInput, color: t.text, fontSize: 16, outline: "none", boxSizing: "border-box" };
}
