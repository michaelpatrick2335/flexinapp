import React, { useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Capacitor } from "@capacitor/core";
import { Camera, CameraResultType, CameraSource } from "@capacitor/camera";
import { useTheme } from "@/lib/ThemeProvider";
import { apiRequest, getQueryFn } from "@/lib/queryClient";
import { Logo } from "@/components/Logo";
import { Sheet } from "@/components/AppNav";
import { WEIGHT_GOALS, goalLabel } from "@/lib/v2";

// Shrink a data URL to <= maxSide px on the long edge and re-encode as JPEG
// so we stay well under the backend's 1.5MB limit. Profile pics don't need
// to be larger than ~512px on iOS hi-DPI screens.
async function compressDataUrl(
  dataUrl: string,
  opts: { maxSide?: number; quality?: number; cropSquare?: boolean } = {},
): Promise<string> {
  const { maxSide = 512, quality = 0.82, cropSquare = false } = opts;
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const srcW = img.width;
      const srcH = img.height;
      let sx = 0, sy = 0, sW = srcW, sH = srcH;
      if (cropSquare) {
        const side = Math.min(srcW, srcH);
        // Center horizontally; bias vertically toward the top third so faces
        // in portrait photos are framed properly (faces tend to sit above
        // the geometric center of a portrait).
        sx = Math.round((srcW - side) / 2);
        sy = Math.round((srcH - side) * 0.25);
        sW = side;
        sH = side;
      }
      let outW = sW;
      let outH = sH;
      const ratio = Math.min(1, maxSide / Math.max(outW, outH));
      outW = Math.max(1, Math.round(outW * ratio));
      outH = Math.max(1, Math.round(outH * ratio));
      const canvas = document.createElement("canvas");
      canvas.width = outW;
      canvas.height = outH;
      const ctx = canvas.getContext("2d");
      if (!ctx) return reject(new Error("Canvas unavailable"));
      ctx.drawImage(img, sx, sy, sW, sH, 0, 0, outW, outH);
      try {
        resolve(canvas.toDataURL("image/jpeg", quality));
      } catch (e) { reject(e); }
    };
    img.onerror = () => reject(new Error("Could not decode image"));
    img.src = dataUrl;
  });
}

function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result as string);
    r.onerror = () => reject(new Error("Could not read file"));
    r.readAsDataURL(file);
  });
}

// On iOS (Capacitor) all fetches must use the absolute origin — a relative
// '/api/...' URL resolves to capacitor://localhost which has no backend.
const API_BASE = Capacitor.isNativePlatform() ? "https://www.flexinfitapp.com" : "";

// ── Types ──────────────────────────────────────────────────────────────────
// We reuse the user slice from /api/dashboard, which already returns name,
// email, sex, isPremium, formLevel, formRank, etc.
interface DashboardUser {
  id: number;
  name: string;
  email: string;
  sex: string;
  formLevel: number;
  formRank: string;
  isPremium: boolean;
  age: number | null;
  weightLbs: number | null;
  weightGoal?: string | null;
  xp: number;
  xpToNext: number;
  streakDays: number;
  avatarUrl: string | null;
  // Profile head shot lives in its own column (`users.profile_pic`) so it
  // can stay distinct from the Home hero photo. Dashboard payload exposes
  // it as profilePicUrl — the Profile page MUST read this field (not
  // avatarUrl, which is the Home photo) otherwise newly uploaded head
  // shots appear unsaved.
  profilePicUrl?: string | null;
}

interface ProfileProps {
  onBack: () => void;
  onOpenFeed: () => void;
  onOpenSquad: () => void;
  onOpenLogWorkout: () => void;
  onOpenProgress?: () => void;
  onOpenNotificationSettings: () => void;
  onOpenPrivacySettings: () => void;
  onOpenDisclaimers?: () => void;
  /** v2: weight goes through the weigh-in flow so history is kept. */
  onUpdateWeight?: () => void;
  /** v2: progress sections (weight history, PRs, workouts, photos). */
  extraSections?: React.ReactNode;
  /** v2: the shell renders the shared bottom nav. */
  hideNav?: boolean;
  /** v2: headline numbers beside the photo. */
  stats?: { label: string; value: number }[];
  onLogOut: () => void;
}

export function Profile({
  onOpenFeed,
  onOpenSquad,
  onOpenLogWorkout,
  onOpenProgress,
  onOpenNotificationSettings,
  onOpenPrivacySettings,
  onOpenDisclaimers,
  onUpdateWeight,
  extraSections,
  hideNav,
  stats = [],
  onLogOut,
}: ProfileProps) {
  const t = useTheme();
  const isFemale = t.name === "pink";

  const qc = useQueryClient();
  const { data, isLoading } = useQuery<{ user: DashboardUser }>({
    queryKey: ["/api/dashboard"],
    queryFn: getQueryFn({ on401: "throw" }),
    staleTime: 30_000,
  });

  const [deactivateOpen, setDeactivateOpen] = useState(false);
  const avatarInputRef = useRef<HTMLInputElement>(null);
  const [uploadingAvatar, setUploadingAvatar] = useState(false);
  const [avatarError, setAvatarError] = useState<string | null>(null);
  // If the avatar image fails to load (404, stale URL), fall back to initial.
  const [avatarImgFailed, setAvatarImgFailed] = useState(false);
  // Full-screen viewer for the profile picture so the user can see it
  // edge-to-edge ("make the picture fit the whole screen").
  const [picFullscreen, setPicFullscreen] = useState(false);

  // Inline edit dialog state. We use one dialog component for name/age/weight
  // so any "row" on the profile can pop the same prompt with the right field.
  const [editField, setEditField] = useState<null | { key: "name" | "age" | "weightLbs"; label: string; value: string; type: "text" | "number"; suffix?: string }>(null);
  const [editDraft, setEditDraft] = useState<string>("");
  const [editSaving, setEditSaving] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);

  const [goalOpen, setGoalOpen] = useState(false);
  async function saveGoal(weightGoal: string | null) {
    setGoalOpen(false);
    try {
      await apiRequest("PATCH", "/api/user", { weightGoal });
      qc.invalidateQueries({ predicate: (q) => ["/api/user", "/api/dashboard", "v2-home"].includes(String(q.queryKey[0])) });
    } catch (e: any) { window.alert("Couldn't save your goal. Try again."); }
  }

  function openEdit(key: "name" | "age" | "weightLbs", label: string, value: string | number | null, type: "text" | "number", suffix?: string) {
    setEditField({ key, label, value: value == null ? "" : String(value), type, suffix });
    setEditDraft(value == null ? "" : String(value));
    setEditError(null);
  }

  async function saveEdit() {
    if (!editField) return;
    const raw = editDraft.trim();
    let payload: Record<string, any> = {};
    if (editField.key === "name") {
      if (!raw) { setEditError("Name can't be empty"); return; }
      payload.name = raw;
    } else if (editField.key === "age") {
      const n = parseInt(raw, 10);
      if (!raw || isNaN(n) || n < 5 || n > 120) { setEditError("Enter a valid age"); return; }
      payload.age = n;
    } else if (editField.key === "weightLbs") {
      const n = parseFloat(raw);
      if (!raw || isNaN(n) || n < 40 || n > 800) { setEditError("Enter a valid weight in lbs"); return; }
      payload.weightLbs = n;
    }
    setEditSaving(true);
    setEditError(null);
    try {
      await apiRequest("PATCH", "/api/user", payload);
      await qc.invalidateQueries({ queryKey: ["/api/user"] });
      await qc.invalidateQueries({ queryKey: ["/api/dashboard"] });
      setEditField(null);
    } catch (e: any) {
      setEditError(e?.message || "Couldn't save");
    } finally {
      setEditSaving(false);
    }
  }

  const userEmail = typeof window !== "undefined"
    ? (localStorage.getItem("flexin_user_email") || "").trim()
    : "";

  // Upload a data URL to the backend. We always send JSON because the Vercel
  // serverless handler does NOT use multer — it expects { image: <data:image/..> }.
  // Failing to do this was the bug that made profile-pic uploads silently fail.
  async function uploadDataUrl(rawDataUrl: string) {
    setAvatarError(null);
    setUploadingAvatar(true);
    try {
      // Compress so we stay under the 1.5MB server cap and avoid huge DB rows.
      let dataUrl = rawDataUrl;
      try { dataUrl = await compressDataUrl(rawDataUrl, { maxSide: 512, quality: 0.82, cropSquare: true }); } catch {}
      const headers: Record<string, string> = { "Content-Type": "application/json" };
      if (userEmail) headers["x-user-email"] = userEmail;
      const resp = await fetch(`${API_BASE}/api/profile-pic`, {
        method: "POST",
        body: JSON.stringify({ image: dataUrl }),
        headers,
      });
      if (!resp.ok) {
        const err = await resp.json().catch(() => ({ error: `Upload failed (${resp.status})` }));
        throw new Error(err.error || `Upload failed (${resp.status})`);
      }
      // Force a fresh image fetch (avatarImgFailed gets reset on success).
      setAvatarImgFailed(false);
      await qc.invalidateQueries({ queryKey: ["/api/dashboard"] });
    } catch (e: any) {
      setAvatarError(e?.message || "Upload failed");
    } finally {
      setUploadingAvatar(false);
    }
  }

  async function handleAvatarSelected(file: File) {
    try {
      const dataUrl = await fileToDataUrl(file);
      await uploadDataUrl(dataUrl);
    } catch (e: any) {
      setAvatarError(e?.message || "Could not read photo");
    }
  }

  // On iOS the hidden <input type="file"> doesn't always open a reliable
  // picker inside Capacitor's WKWebView; @capacitor/camera is the canonical
  // path and we already declare NSPhotoLibrary + NSCamera plist keys.
  async function pickPhotoNative(source: "camera" | "library") {
    setAvatarError(null);
    try {
      const photo = await Camera.getPhoto({
        quality: 85,
        allowEditing: false,
        resultType: CameraResultType.DataUrl,
        source: source === "camera" ? CameraSource.Camera : CameraSource.Photos,
        width: 1024,
        height: 1024,
        correctOrientation: true,
      });
      if (photo?.dataUrl) {
        await uploadDataUrl(photo.dataUrl);
      }
    } catch (e: any) {
      // The user canceling the picker throws — don't show that as an error.
      const msg = String(e?.message || e || "");
      if (/cancel|denied/i.test(msg)) return;
      setAvatarError(msg || "Could not open photo picker");
    }
  }

  // Bottom-sheet "Take photo / Choose from library / Cancel" used on native.
  const [photoSheetOpen, setPhotoSheetOpen] = useState(false);
  function openPhotoPicker() {
    if (Capacitor.isNativePlatform()) {
      setPhotoSheetOpen(true);
    } else {
      avatarInputRef.current?.click();
    }
  }

  if (isLoading || !data) {
    return (
      <div style={{ minHeight: "100vh", background: t.bg, color: t.text, display: "flex", alignItems: "center", justifyContent: "center" }}>
        <div style={{ opacity: 0.5 }}>Loading profile…</div>
      </div>
    );
  }

  const user = data.user;
  const initial = (user.name || "?").trim().charAt(0).toUpperCase();

  // Lightly-tinted accent circle, same idiom as the Members-box Avatar.
  const avatarBg = `${t.accent}22`;

  return (
    <div style={{ minHeight: "100vh", background: t.bg, color: t.text, paddingBottom: 110, overflowX: "hidden" }}>

      {/* Header: photo on the left, numbers on the right */}
      <div style={{ padding: "max(env(safe-area-inset-top), 14px) 18px 0", fontSize: 23, fontWeight: 800, letterSpacing: -0.3, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
        {user.name}
      </div>
      <div style={{ display: "flex", alignItems: "center", gap: 14, padding: "16px 18px 0" }}>
        <div style={{ position: "relative", width: 92, height: 92, flexShrink: 0 }}>
          <div style={{ position: "absolute", inset: 0, borderRadius: 46, border: `2px solid ${t.accent}` }} />
          {/* Avatar circle — tap to view full screen */}
          <div
            onClick={() => {
              if ((user.profilePicUrl || user.avatarUrl) && !avatarImgFailed) {
                setPicFullscreen(true);
              }
            }}
            style={{
              position: "absolute", inset: 5,
              borderRadius: 41,
              background: (user.profilePicUrl || user.avatarUrl) ? "transparent" : avatarBg,
              display: "grid", placeItems: "center",
              overflow: "hidden",
              cursor: (user.profilePicUrl || user.avatarUrl) && !avatarImgFailed ? "pointer" : "default",
            }}
          >
            {(user.profilePicUrl || user.avatarUrl) && !avatarImgFailed ? (
              <img
                src={(user.profilePicUrl || user.avatarUrl) as string}
                alt=""
                onError={() => setAvatarImgFailed(true)}
                style={{ width: "100%", height: "100%", objectFit: "cover", objectPosition: "center 25%" }}
              />
            ) : (
              <span style={{
                fontSize: 38, fontWeight: 800, color: t.accentInk,
                lineHeight: 1, letterSpacing: -2,
              }}>{initial}</span>
            )}
          </div>
          {/* Hidden file input */}
          <input
            ref={avatarInputRef}
            type="file"
            accept="image/*"
            style={{ display: "none" }}
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) handleAvatarSelected(f);
              if (e.target) e.target.value = "";
            }}
          />
          {/* Edit pencil */}
          <button
            aria-label="Change profile picture"
            onClick={openPhotoPicker}
            disabled={uploadingAvatar}
            style={{
              position: "absolute", right: -4, bottom: -4,
              width: 34, height: 34, padding: 0, borderRadius: 17,
              background: t.bgElevated,
              border: `2px solid ${t.accent}`,
              display: "grid", placeItems: "center",
              cursor: uploadingAvatar ? "wait" : "pointer",
              opacity: uploadingAvatar ? 0.6 : 1,
            }}
          >
            <PencilIcon color={t.accent} />
          </button>
          {/* Uploading overlay */}
          {uploadingAvatar && (
            <div style={{
              position: "absolute", inset: 5, borderRadius: 41,
              background: "rgba(0,0,0,0.55)",
              display: "grid", placeItems: "center",
              color: t.text, fontSize: 12, fontWeight: 700,
            }}>Uploading…</div>
          )}
        </div>

        <div style={{ flex: 1, display: "flex", justifyContent: "space-around" }}>
          {stats.map((x) => (
            <div key={x.label} style={{ textAlign: "center" }}>
              <div style={{ fontSize: 21, fontWeight: 800, lineHeight: 1.2 }}>{x.value}</div>
              <div style={{ fontSize: 13, color: t.textMuted }}>{x.label}</div>
            </div>
          ))}
        </div>
      </div>
      {avatarError && <div style={{ padding: "10px 18px 0", fontSize: 13, color: "#ff5a6a" }}>{avatarError}</div>}
      {user.isPremium && (
        <div style={{ padding: "12px 18px 0", display: "flex", alignItems: "center", gap: 6, fontWeight: 700, fontSize: 14 }}>
          <CrownIcon color={t.accent} /> Premium member
        </div>
      )}
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8, padding: "14px 18px 0" }}>
        {([["Edit name", () => openEdit("name", "Name", user.name, "text")], ["Change photo", openPhotoPicker]] as [string, () => void][]).map(([label, fn]) => (
          <button key={label} onClick={fn} style={{ padding: "10px 8px", borderRadius: 10, border: "none", background: t.bgElevated, color: t.text, fontSize: 14, fontWeight: 700, cursor: "pointer" }}>{label}</button>
        ))}
      </div>

      {/* ═════════════════════ EMAIL CARD ═════════════════════ */}
      <div style={{ padding: "20px 18px 0" }}>
        <RowCard t={t}>
          {/* Email is the account identifier and can't be changed in-app
              (auth flows are keyed off it). Tapping just nudges — no edit. */}
          <Row t={t} icon={<MailIcon color={t.accent} />} label="Email" value={user.email} />
        </RowCard>
      </div>

      {/* ═════════════════════ STATS CARD ═════════════════════ */}
      <div style={{ padding: "16px 18px 0" }}>
        <RowCard t={t}>
          <Row
            t={t}
            icon={<CakeIcon color={t.accent} />}
            label="Name"
            value={user.name || "—"}
            onClick={() => openEdit("name", "Name", user.name, "text")}
          />
          <Divider t={t} />
          <Row
            t={t}
            icon={<CakeIcon color={t.accent} />}
            label="Age"
            value={user.age != null ? `${user.age}` : "Add"}
            onClick={() => openEdit("age", "Age", user.age, "number")}
          />
          <Divider t={t} />
          <Row
            t={t}
            icon={<ScaleIcon color={t.accent} />}
            label="Weight"
            value={user.weightLbs != null ? `${user.weightLbs} lbs` : "Add"}
            onClick={() => (onUpdateWeight ? onUpdateWeight() : openEdit("weightLbs", "Weight (lbs)", user.weightLbs, "number", "lbs"))}
          />
          <Divider t={t} />
          <Row
            t={t}
            testId="profile-goal"
            icon={<ScaleIcon color={t.accent} />}
            label="Weight goal"
            value={goalLabel(user.weightGoal) || "Add"}
            onClick={() => setGoalOpen(true)}
          />
        </RowCard>
      </div>

      <Sheet open={goalOpen} onClose={() => setGoalOpen(false)} title="I want to">
        {[...WEIGHT_GOALS, { key: null, label: "No weight goal" }].map((g) => {
          const on = (user.weightGoal || null) === g.key;
          return <button key={g.label} aria-pressed={on} data-testid={`pgoal-${g.key || "none"}`} onClick={() => saveGoal(g.key)} style={{ width: "100%", textAlign: "left", padding: "14px 14px", marginBottom: 8, borderRadius: 14, background: on ? t.accent : t.bgInput, border: "none", color: on ? t.accentText : t.text, cursor: "pointer", fontWeight: 700, fontSize: 16 }}>{g.label}</button>;
        })}
      </Sheet>

      {extraSections}

      {/* ═════════════════════ SETTINGS CARD ═════════════════════ */}
      <div style={{ padding: "16px 18px 0" }}>
        <RowCard t={t}>
          <Row
            t={t}
            icon={<PersonIcon color={t.accent} />}
            label="Change Profile Picture"
            onClick={openPhotoPicker}
          />
          <Divider t={t} />
          <Row
            t={t}
            icon={<ShieldCheckIcon color={t.accent} />}
            label="Privacy Settings"
            onClick={onOpenPrivacySettings}
          />
          <Divider t={t} />
          <Row
            t={t}
            icon={<BellIcon color={t.accent} />}
            label="Notification Settings"
            onClick={onOpenNotificationSettings}
          />
          {onOpenDisclaimers && (
            <>
              <Divider t={t} />
              <Row
                t={t}
                icon={<ShieldCheckIcon color={t.accent} />}
                label="Disclaimers & Legal"
                onClick={onOpenDisclaimers}
              />
            </>
          )}
        </RowCard>
      </div>

      {/* ═════════════════════ LOG OUT ═════════════════════ */}
      <div style={{ padding: "20px 18px 0" }}>
        <button
          onClick={onLogOut}
          style={{
            width: "100%",
            background: "transparent",
            color: t.text,
            border: `1px solid ${t.border}`,
            borderRadius: 16,
            padding: "16px 18px",
            fontSize: 16, fontWeight: 700,
            display: "flex", alignItems: "center", justifyContent: "center", gap: 12,
            cursor: "pointer",
          }}
        >
          <LogOutIcon color={t.accent} />
          Log Out
        </button>
      </div>

      {/* ═════════════════════ DEACTIVATE ═════════════════════ */}
      <div style={{ padding: "20px 18px 0", display: "flex", justifyContent: "center" }}>
        <button
          onClick={() => setDeactivateOpen(true)}
          style={{
            background: "transparent",
            color: "#FF4D4D",
            border: "none",
            padding: "12px 18px",
            fontSize: 16, fontWeight: 700,
            display: "flex", alignItems: "center", gap: 10,
            cursor: "pointer",
          }}
        >
          <TrashIcon color="#FF4D4D" />
          Delete Account
        </button>
      </div>

      {/* Full-screen profile picture viewer. Tap anywhere to dismiss.
          Fills the viewport (100vw x 100vh) so the image fits the whole screen. */}
      {picFullscreen && (user.profilePicUrl || user.avatarUrl) && (
        <div
          onClick={() => setPicFullscreen(false)}
          style={{
            position: "fixed", inset: 0, zIndex: 10000,
            background: "#000",
            display: "flex", alignItems: "center", justifyContent: "center",
            cursor: "pointer",
          }}
        >
          <img
            src={(user.profilePicUrl || user.avatarUrl) as string}
            alt=""
            style={{
              width: "100vw", height: "100vh",
              objectFit: "cover",
              display: "block",
            }}
          />
          <button
            onClick={(e) => { e.stopPropagation(); setPicFullscreen(false); }}
            aria-label="Close"
            style={{
              position: "absolute",
              top: "max(env(safe-area-inset-top), 18px)", right: 18,
              width: 38, height: 38, borderRadius: 19,
              background: "rgba(0,0,0,0.55)", border: "1px solid rgba(255,255,255,0.25)",
              color: "#fff", fontSize: 22, lineHeight: 1, fontWeight: 700,
              display: "grid", placeItems: "center", cursor: "pointer",
            }}
          >×</button>
        </div>
      )}

      {deactivateOpen && (
        <DeactivateSheet
          t={t}
          onClose={() => setDeactivateOpen(false)}
          onConfirm={async () => {
            try {
              await apiRequest("DELETE", "/api/account");
            } catch (e) {
              console.error("[delete account]", e);
            }
            setDeactivateOpen(false);
            onLogOut();
          }}
        />
      )}

      {/* Inline edit dialog (Name / Age / Weight). Renders on top of the
          profile so the user can quickly tap a row and update one field. */}
      {editField && (
        <div
          role="dialog"
          aria-modal="true"
          style={{
            position: "fixed", inset: 0, zIndex: 9999,
            background: "rgba(0,0,0,0.55)",
            display: "flex", alignItems: "center", justifyContent: "center",
            padding: 24,
          }}
          onClick={() => !editSaving && setEditField(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{
              width: "100%", maxWidth: 360,
              background: t.bgElevated, color: t.text,
              border: `1px solid ${t.border}`,
              borderRadius: 18, padding: 20,
            }}
          >
            <div style={{ fontSize: 12, fontWeight: 800, letterSpacing: 2, color: t.textMuted, marginBottom: 6 }}>
              UPDATE
            </div>
            <div style={{ fontSize: 18, fontWeight: 800, marginBottom: 12 }}>
              {editField.label}
            </div>
            <input
              autoFocus
              type={editField.type}
              inputMode={editField.type === "number" ? "numeric" : "text"}
              value={editDraft}
              onChange={(e) => setEditDraft(e.target.value)}
              placeholder={editField.label}
              onKeyDown={(e) => { if (e.key === "Enter") saveEdit(); }}
              style={{
                width: "100%", padding: "12px 14px", borderRadius: 12,
                border: `1px solid ${t.border}`, background: t.bg, color: t.text,
                fontSize: 16, outline: "none", marginBottom: 12,
              }}
            />
            {editError && (
              <div style={{ color: "#ff8080", fontSize: 13, marginBottom: 10 }}>{editError}</div>
            )}
            <div style={{ display: "flex", gap: 8 }}>
              <button
                onClick={() => setEditField(null)}
                disabled={editSaving}
                style={{
                  flex: 1, padding: "12px 14px", borderRadius: 12,
                  background: "transparent", border: `1px solid ${t.border}`, color: t.text,
                  fontSize: 14, fontWeight: 700, cursor: editSaving ? "not-allowed" : "pointer",
                  opacity: editSaving ? 0.6 : 1,
                }}
              >
                Cancel
              </button>
              <button
                onClick={saveEdit}
                disabled={editSaving}
                style={{
                  flex: 1, padding: "12px 14px", borderRadius: 12,
                  background: `linear-gradient(135deg, ${t.gradientFrom}, ${t.gradientTo})`,
                  color: "#fff", border: "none",
                  fontSize: 14, fontWeight: 800, letterSpacing: 0.5,
                  cursor: editSaving ? "wait" : "pointer",
                  opacity: editSaving ? 0.7 : 1,
                }}
              >
                {editSaving ? "Saving…" : "Save"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ═════════════════════ PHOTO SOURCE SHEET (native) ═════════════════════ */}
      {photoSheetOpen && (
        <div
          onClick={() => setPhotoSheetOpen(false)}
          style={{
            position: "fixed", inset: 0, zIndex: 60,
            background: "rgba(0,0,0,0.65)", backdropFilter: "blur(4px)",
            display: "flex", alignItems: "flex-end", justifyContent: "center",
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{
              width: "100%", maxWidth: 480,
              background: t.bgElevated,
              borderTopLeftRadius: 22, borderTopRightRadius: 22,
              borderTop: `1px solid ${t.border}`,
              padding: 18, paddingBottom: "max(env(safe-area-inset-bottom), 18px)",
            }}
          >
            <div style={{ width: 44, height: 4, borderRadius: 2, background: t.border, margin: "0 auto 14px" }} />
            <div style={{ fontSize: 18, fontWeight: 800, color: t.text, marginBottom: 12 }}>Update profile photo</div>
            <button
              onClick={async () => { setPhotoSheetOpen(false); await pickPhotoNative("camera"); }}
              style={{
                width: "100%", background: t.accent, color: t.accentText,
                border: "none", borderRadius: 14, padding: "14px 18px",
                fontSize: 16, fontWeight: 700, cursor: "pointer", marginBottom: 10,
              }}
            >Take Photo</button>
            <button
              onClick={async () => { setPhotoSheetOpen(false); await pickPhotoNative("library"); }}
              style={{
                width: "100%", background: "transparent", color: t.text,
                border: `1px solid ${t.border}`, borderRadius: 14, padding: "14px 18px",
                fontSize: 16, fontWeight: 700, cursor: "pointer", marginBottom: 10,
              }}
            >Choose from Library</button>
            <button
              onClick={() => setPhotoSheetOpen(false)}
              style={{
                width: "100%", background: "transparent", color: t.textMuted,
                border: "none", padding: "12px 18px",
                fontSize: 15, fontWeight: 600, cursor: "pointer",
              }}
            >Cancel</button>
          </div>
        </div>
      )}

      {/* ═════════════════════ BOTTOM NAV ═════════════════════ */}
      {!hideNav && <BottomNav
        t={t}
        onOpenFeed={onOpenFeed}
        onOpenSquad={onOpenSquad}
        onOpenLogWorkout={onOpenLogWorkout}
        onOpenProgress={onOpenProgress}
        active="profile"
      />}
    </div>
  );
}

// ════════════════════════════ ROW PRIMITIVES ════════════════════════════
function RowCard({ t, children }: { t: any; children: React.ReactNode }) {
  return (
    <div style={{
      background: t.bgElevated,
      borderRadius: 18,
      overflow: "hidden",
    }}>
      {children}
    </div>
  );
}

function Row({
  t, icon, label, value, onClick, testId,
}: {
  t: any; icon: React.ReactNode; label: string; value?: string; onClick?: () => void; testId?: string;
}) {
  return (
    <button
      data-testid={testId}
      onClick={onClick}
      style={{
        width: "100%",
        background: "transparent",
        border: "none",
        padding: "16px 16px",
        display: "flex", alignItems: "center", gap: 14,
        cursor: onClick ? "pointer" : "default",
        textAlign: "left",
      }}
    >
      <div style={{
        width: 36, height: 36, borderRadius: 18,
        background: `${t.accent}1a`,
        display: "grid", placeItems: "center",
        flexShrink: 0,
      }}>
        {icon}
      </div>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontSize: 15, fontWeight: 700, color: t.text }}>{label}</div>
        {value && <div style={{ fontSize: 13, color: t.textMuted, marginTop: 2, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{value}</div>}
      </div>
      <ChevronRightIcon color={t.textMuted} />
    </button>
  );
}

function Divider({ t }: { t: any }) {
  return <div style={{ height: 1, background: t.border, marginLeft: 64 }} />;
}

// ════════════════════════════ DEACTIVATE SHEET ════════════════════════════
function DeactivateSheet({ t, onClose, onConfirm }: { t: any; onClose: () => void; onConfirm: () => void }) {
  return (
    <div
      onClick={onClose}
      style={{
        position: "fixed", inset: 0, zIndex: 50,
        background: "rgba(0,0,0,0.65)",
        backdropFilter: "blur(4px)",
        display: "flex", alignItems: "flex-end", justifyContent: "center",
      }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          width: "100%", maxWidth: 480,
          background: t.bgElevated,
          borderTopLeftRadius: 24, borderTopRightRadius: 24,
          border: `1px solid ${t.border}`, borderBottom: "none",
          padding: 22, paddingBottom: "calc(env(safe-area-inset-bottom) + 22px)",
        }}
      >
        <div style={{ width: 40, height: 4, background: t.border, borderRadius: 2, margin: "0 auto 14px" }} />
        <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 6 }}>
          <TrashIcon color="#FF4D4D" />
          <h2 style={{ margin: 0, fontSize: 18, fontWeight: 800, color: t.text }}>Delete your account?</h2>
        </div>
        <div style={{ fontSize: 14, color: t.textMuted, marginBottom: 18, lineHeight: 1.45 }}>
          This permanently deletes your account, workouts, meals, weight history, progress photos and squad activity. This can't be undone. If you subscribed through the App Store, cancel your subscription in your iPhone Settings → Apple ID → Subscriptions; deleting your account does not cancel it.
        </div>

        <button
          onClick={onConfirm}
          style={{
            width: "100%",
            background: "#FF4D4D",
            color: "#fff",
            border: "none",
            borderRadius: 22,
            padding: "14px 18px",
            fontSize: 14, fontWeight: 800, letterSpacing: 0.6,
            cursor: "pointer",
            marginBottom: 10,
          }}
        >
          Yes, delete my account
        </button>
        <button
          onClick={onClose}
          style={{
            width: "100%",
            background: "transparent",
            color: t.textMuted,
            border: `1px solid ${t.border}`,
            borderRadius: 22,
            padding: "12px 18px",
            fontSize: 14, fontWeight: 600,
            cursor: "pointer",
          }}
        >
          Cancel
        </button>
      </div>
    </div>
  );
}

// ════════════════════════════ BOTTOM NAV ════════════════════════════
function BottomNav({
  t, onOpenFeed, onOpenSquad, onOpenLogWorkout, onOpenProgress, active,
}: {
  t: any;
  onOpenFeed: () => void;
  onOpenSquad: () => void;
  onOpenLogWorkout: () => void;
  onOpenProgress?: () => void;
  active: "feed" | "squad" | "progress" | "profile";
}) {
  return (
    <div style={{
      position: "fixed", left: 0, right: 0, bottom: 0,
      paddingBottom: "calc(env(safe-area-inset-bottom) + 14px)",
      paddingTop: 14,
      background: `linear-gradient(180deg, ${t.bg}00 0%, ${t.bg}E6 35%, ${t.bg}F5 100%)`,
    }}>
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr 1fr 1fr", alignItems: "center", padding: "0 8px" }}>
        <NavBtn t={t} label="Workout"  onClick={onOpenLogWorkout} icon={<DumbbellGlyph color={t.textMuted} size={18} />} active={false} />
        <NavBtn t={t} label="Squad"    onClick={onOpenSquad}   icon={<SquadIcon   color={active === "squad" ? t.accent : t.textMuted} />} active={active === "squad"} />
        <div style={{ display: "grid", placeItems: "center" }}>
          <button
            onClick={onOpenFeed}
            aria-label="Home"
            style={{
              width: 54, height: 54, borderRadius: 27,
              background: `linear-gradient(135deg, ${t.gradientFrom}, ${t.gradientTo})`,
              border: "none", cursor: "pointer",
              display: "grid", placeItems: "center",
              color: t.accentText,
            }}
          ><HomeIcon color={t.accentText} size={26} /></button>
        </div>
        <NavBtn t={t} label="Progress" onClick={() => onOpenProgress?.()} icon={<ChartIcon color={active === "progress" ? t.accent : t.textMuted} />} active={active === "progress"} />
        <NavBtn t={t} label="Profile"  onClick={() => {}}                 icon={<PersonIcon color={active === "profile" ? t.accent : t.textMuted} />} active={active === "profile"} />
      </div>
    </div>
  );
}

function NavBtn({ t, label, onClick, icon, active }: { t: any; label: string; onClick: () => void; icon: React.ReactNode; active: boolean }) {
  return (
    <button
      onClick={onClick}
      style={{
        background: "transparent", border: "none", cursor: "pointer",
        display: "flex", flexDirection: "column", alignItems: "center", gap: 2,
        padding: "6px 0",
      }}
    >
      {icon}
      <span style={{ fontSize: 11, fontWeight: 700, color: active ? t.accent : t.textMuted }}>{label}</span>
    </button>
  );
}

// ════════════════════════════ ICONS ════════════════════════════
function PencilIcon({ color }: { color: string }) {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none">
      <path d="M14.06 6.19l3.75 3.75M3 21l3.5-1 12.4-12.4-2.5-2.5L4 17.5 3 21z" stroke={color} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
function CrownIcon({ color }: { color: string }) {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none">
      <path d="M3 7l4 4 5-7 5 7 4-4-2 12H5L3 7z" stroke={color} strokeWidth="1.8" strokeLinejoin="round" fill={color} fillOpacity="0.18" />
    </svg>
  );
}
function BoltIcon({ color, size = 18 }: { color: string; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <path d="M13 2L4 14h6l-1 8 9-12h-6l1-8z" fill={color} stroke={color} strokeWidth="1.4" strokeLinejoin="round" />
    </svg>
  );
}
function CakeIcon({ color }: { color: string }) {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none">
      <path d="M12 3v3" stroke={color} strokeWidth="1.8" strokeLinecap="round" />
      <circle cx="12" cy="2.6" r="1" fill={color} />
      <rect x="4" y="10" width="16" height="10" rx="2" stroke={color} strokeWidth="1.8" />
      <path d="M4 14c2 2 4 2 6 0s4-2 6 0 2 2 4 0" stroke={color} strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
function ScaleIcon({ color }: { color: string }) {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none">
      <rect x="3" y="5" width="18" height="14" rx="3" stroke={color} strokeWidth="1.8" />
      <path d="M12 8a2.4 2.4 0 100 4.8A2.4 2.4 0 0012 8z" stroke={color} strokeWidth="1.8" />
      <path d="M10.5 9.2L13 11" stroke={color} strokeWidth="1.6" strokeLinecap="round" />
    </svg>
  );
}
function MailIcon({ color }: { color: string }) {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none">
      <rect x="3" y="5" width="18" height="14" rx="2" stroke={color} strokeWidth="1.8" />
      <path d="M3 7l9 7 9-7" stroke={color} strokeWidth="1.8" strokeLinejoin="round" />
    </svg>
  );
}
function PersonIcon({ color }: { color: string }) {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none">
      <circle cx="12" cy="8" r="4" stroke={color} strokeWidth="1.8" />
      <path d="M4 21c0-4 4-7 8-7s8 3 8 7" stroke={color} strokeWidth="1.8" strokeLinecap="round" />
    </svg>
  );
}
function ShieldCheckIcon({ color }: { color: string }) {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none">
      <path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6l8-3z" stroke={color} strokeWidth="1.8" strokeLinejoin="round" />
      <path d="M9 12l2 2 4-4" stroke={color} strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
function BellIcon({ color }: { color: string }) {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none">
      <path d="M6 8a6 6 0 0112 0c0 7 3 8 3 8H3s3-1 3-8z" stroke={color} strokeWidth="1.8" strokeLinejoin="round" />
      <path d="M10 19a2 2 0 004 0" stroke={color} strokeWidth="1.8" strokeLinecap="round" />
    </svg>
  );
}
function ChevronRightIcon({ color }: { color: string }) {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none">
      <path d="M9 6l6 6-6 6" stroke={color} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
function LogOutIcon({ color }: { color: string }) {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none">
      <path d="M15 4h3a2 2 0 012 2v12a2 2 0 01-2 2h-3" stroke={color} strokeWidth="1.8" strokeLinecap="round" />
      <path d="M10 17l5-5-5-5M15 12H3" stroke={color} strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
function TrashIcon({ color }: { color: string }) {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none">
      <path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13" stroke={color} strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
function SparkleIcon({ color }: { color: string }) {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none">
      <path d="M12 3l1.6 5.4L19 10l-5.4 1.6L12 17l-1.6-5.4L5 10l5.4-1.6L12 3z" fill={color} stroke={color} strokeWidth="1" strokeLinejoin="round" />
    </svg>
  );
}
function HomeIcon({ color }: { color: string }) {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none">
      <path d="M3 11l9-7 9 7v9a1 1 0 0 1-1 1h-5v-6h-6v6H4a1 1 0 0 1-1-1v-9z" stroke={color} strokeWidth="1.6" strokeLinejoin="round" />
    </svg>
  );
}
function SquadIcon({ color }: { color: string }) {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none">
      <circle cx="8" cy="8" r="3" stroke={color} strokeWidth="1.6" />
      <circle cx="16" cy="9" r="2.4" stroke={color} strokeWidth="1.6" />
      <path d="M2 19c0-3 3-5 6-5s6 2 6 5" stroke={color} strokeWidth="1.6" strokeLinecap="round" />
      <path d="M14 17c1-2 3-3 5-3s3 1 3 3" stroke={color} strokeWidth="1.6" strokeLinecap="round" />
    </svg>
  );
}
function ChartIcon({ color }: { color: string }) {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none">
      <path d="M4 20V10M10 20V4M16 20v-7M22 20H2" stroke={color} strokeWidth="1.8" strokeLinecap="round" />
    </svg>
  );
}

// Bold filled dumbbell for the centre FAB on the bottom nav.
function DumbbellGlyph({ color, size = 28 }: { color: string; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" fill="none">
      {/* Outer plates */}
      <rect x="1"  y="8"  width="4" height="16" rx="1.2" fill={color} />
      <rect x="27" y="8"  width="4" height="16" rx="1.2" fill={color} />
      {/* Inner plates */}
      <rect x="6"  y="6"  width="5" height="20" rx="1.2" fill={color} />
      <rect x="21" y="6"  width="5" height="20" rx="1.2" fill={color} />
      {/* Bar */}
      <rect x="11" y="14" width="10" height="4"  rx="0.8" fill={color} />
    </svg>
  );
}
