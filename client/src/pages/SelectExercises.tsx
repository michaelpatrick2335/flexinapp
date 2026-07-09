import React, { useState, useMemo } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { useTheme } from "@/lib/ThemeProvider";
import { getQueryFn, queryClient, apiRequest, getUserEmail } from "@/lib/queryClient";
import { pushFeedEvent } from "@/lib/feed";

interface ExercisesPayload {
  category: string;
  sex: string;
  isFemale: boolean;
  exercises: { id: number; name: string; category: string; sexTarget: string; isCustom: boolean }[];
}

interface SelectExercisesProps {
  category: { key: string; name: string; summary: string; icon: string };
  onBack: () => void;
  onCompleted: () => void;
}

export function SelectExercises({ category, onBack, onCompleted }: SelectExercisesProps) {
  const t = useTheme();
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [customs, setCustoms] = useState<string[]>([]);
  const [showCustomInput, setShowCustomInput] = useState(false);
  const [customDraft, setCustomDraft] = useState("");
  // Per-lift expansion: tapping a lift name opens a dropdown beneath it with
  // sets/reps/weight inputs + a "LOG PR" button. The checkbox on the right
  // still toggles selection independently.
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  // Tracks lifts that just had LOG LIFT / LOG PR pressed so we can
  // (a) disable the buttons to prevent duplicate feed events, and
  // (b) collapse the dropdown for confirmation.
  const [loggingNow, setLoggingNow] = useState<Set<string>>(new Set());
  // Sets-first data model: the user first picks how many sets they did, then
  // enters weight + reps for each set. When sets == 1 we still show a single
  // row so it feels the same as before. When sets > 1 we expand to N rows.
  type SetEntry = { weight: string; reps: string };
  type StatRow = { sets: string; perSet: SetEntry[] };
  const [stats, setStats] = useState<Record<string, StatRow>>({});
  function ensureRow(name: string): StatRow {
    return stats[name] || { sets: "", perSet: [{ weight: "", reps: "" }] };
  }
  function updateSets(name: string, value: string) {
    setStats((prev) => {
      const cur: StatRow = prev[name] || { sets: "", perSet: [{ weight: "", reps: "" }] };
      const n = Math.max(1, Math.min(20, parseInt(value || "0", 10) || 0));
      const perSet = [...cur.perSet];
      while (perSet.length < n) perSet.push({ weight: perSet[perSet.length - 1]?.weight || "", reps: perSet[perSet.length - 1]?.reps || "" });
      while (perSet.length > n && perSet.length > 1) perSet.pop();
      return { ...prev, [name]: { sets: value, perSet } };
    });
  }
  function updatePerSet(name: string, idx: number, field: "weight" | "reps", value: string) {
    setStats((prev) => {
      const cur: StatRow = prev[name] || { sets: "", perSet: [{ weight: "", reps: "" }] };
      const perSet = cur.perSet.map((s, i) => (i === idx ? { ...s, [field]: value } : s));
      return { ...prev, [name]: { ...cur, perSet } };
    });
  }
  // Format the per-set entries into a compact human-readable string.
  // • If all sets share the same weight/reps: "225 lbs x 5 x 3 sets"
  // • Otherwise: "3 sets — 225x5, 235x5, 245x3"
  function formatStats(name: string): { summary: string; hasWeight: boolean; hasAny: boolean } {
    const row = stats[name];
    if (!row) return { summary: "", hasWeight: false, hasAny: false };
    const setsN = row.perSet.length;
    const filled = row.perSet.filter((s) => s.weight || s.reps);
    if (filled.length === 0) return { summary: "", hasWeight: false, hasAny: false };
    const allSame = filled.every((s) => s.weight === filled[0].weight && s.reps === filled[0].reps);
    const hasWeight = filled.some((s) => !!s.weight);
    if (allSame) {
      const w = filled[0].weight;
      const r = filled[0].reps;
      const parts: string[] = [];
      if (w) parts.push(`${w} lbs`);
      if (r) parts.push(`${r} reps`);
      const setsLabel = setsN > 1 ? ` x ${setsN} sets` : "";
      return { summary: `${parts.join(" x ")}${setsLabel}`, hasWeight, hasAny: true };
    }
    const detail = row.perSet
      .map((s) => (s.weight || s.reps) ? `${s.weight || "?"}x${s.reps || "?"}` : null)
      .filter(Boolean)
      .join(", ");
    return { summary: `${setsN} sets — ${detail}`, hasWeight, hasAny: true };
  }

  // Pull the user's real name + avatar from the dashboard cache so feed events
  // are attributed to them ("Mike — 225 lbs") instead of the generic "You".
  const dashboard = queryClient.getQueryData<any>(["/api/dashboard"]);
  const myName: string = (dashboard?.user?.name as string) || "You";
  const myAvatar: string | null = (dashboard?.user?.avatarUrl as string | null) || null;

  const { data, isLoading } = useQuery<ExercisesPayload>({
    queryKey: [`/api/exercises?category=${category.key}`],
    queryFn: getQueryFn({ on401: "throw" }),
    staleTime: 5 * 60_000,
  });

  const allNames = useMemo(() => {
    const builtins = (data?.exercises || []).map((e) => e.name);
    return [...builtins, ...customs];
  }, [data, customs]);

  function liftsWithStats(): string[] {
    return Array.from(selected).filter((name) => formatStats(name).hasAny);
  }

  const completeMutation = useMutation({
    mutationFn: async () => {
      const tracked = liftsWithStats();
      const statNotes = tracked.length
        ? tracked
            .map((name) => {
              const { summary } = formatStats(name);
              return summary ? `${name}: ${summary}` : null;
            })
            .filter(Boolean)
            .join("\n")
        : null;
      return apiRequest("POST", "/api/workout", {
        category: category.key,
        exerciseNames: Array.from(selected),
        durationSeconds: 0,
        notes: statNotes && statNotes.length > 0 ? statNotes : null,
      });
    },
    onSuccess: () => {
      // Push a local feed event so the Home "SQUAD FEED" card has something
      // to show. (Server-side feed table TBD; see lib/feed.ts.)
      try {
        const count = selected.size;
        pushFeedEvent(getUserEmail() || "anon", {
          userName: myName,
          avatarUrl: myAvatar,
          message: `crushed ${category.name} — ${count} exercise${count === 1 ? "" : "s"}`,
          kind: "workout_logged",
        });
        // Per-lift PR events for any lift the user typed a weight into.
        for (const name of liftsWithStats()) {
          const { summary, hasWeight } = formatStats(name);
          if (!hasWeight) continue;
          pushFeedEvent(getUserEmail() || "anon", {
            userName: myName,
            avatarUrl: myAvatar,
            message: `${name} — ${summary}`,
            kind: "pr",
          });
        }
      } catch {}
      queryClient.invalidateQueries({ queryKey: ["/api/dashboard"] });
      onCompleted();
    },
  });

  function logPRForLift(name: string) {
    const { summary, hasWeight } = formatStats(name);
    if (!hasWeight) return;
    try {
      pushFeedEvent(getUserEmail() || "anon", {
        userName: myName,
        avatarUrl: myAvatar,
        message: `${name} — ${summary}`,
        kind: "pr",
      });
    } catch {}
  }

  function logLiftForLift(name: string) {
    const { summary, hasAny } = formatStats(name);
    if (!hasAny) return;
    try {
      pushFeedEvent(getUserEmail() || "anon", {
        userName: myName,
        avatarUrl: myAvatar,
        message: `${name}${summary ? " — " + summary : ""}`,
        kind: "workout_logged",
      });
    } catch {}
  }

  const toggle = (name: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(name)) next.delete(name);
      else next.add(name);
      return next;
    });
  };

  const handleAddCustom = () => {
    const v = customDraft.trim();
    if (!v) {
      setShowCustomInput(false);
      return;
    }
    setCustoms((prev) => (prev.includes(v) ? prev : [...prev, v]));
    setSelected((prev) => new Set(prev).add(v));
    setCustomDraft("");
    setShowCustomInput(false);
  };

  return (
    <div style={{
      minHeight: "100vh", background: t.bg, color: t.text,
      paddingTop: "max(env(safe-area-inset-top), 18px)",
      paddingBottom: "max(env(safe-area-inset-bottom), 24px)",
      display: "flex", flexDirection: "column",
    }}>
      {/* Header */}
      <div style={{ padding: "8px 18px 4px", display: "flex", alignItems: "center", justifyContent: "center", position: "relative" }}>
        <button
          onClick={onBack}
          aria-label="Back"
          style={{
            position: "absolute", left: 14, top: "50%", transform: "translateY(-50%)",
            background: "transparent", border: "none", padding: 8, cursor: "pointer",
            color: t.text,
          }}
        >
          <BackArrow color={t.text} />
        </button>
        <div style={{ fontSize: 16, fontWeight: 800, letterSpacing: 2 }}>{category.name.toUpperCase()}</div>
      </div>
      <div style={{ textAlign: "center", color: t.textMuted, fontSize: 14, marginTop: 4, marginBottom: 14 }}>
        Tap a lift to log stats · check to add
      </div>

      {/* Exercise list — per-lift expandable dropdown */}
      <div style={{ flex: 1, padding: "0 18px", overflow: "auto" }}>
        {isLoading && (
          <div style={{ color: t.textMuted, fontSize: 13, padding: 20, textAlign: "center" }}>Loading exercises…</div>
        )}
        {!isLoading && allNames.length === 0 && (
          <div style={{ color: t.textMuted, fontSize: 13, padding: 20, textAlign: "center" }}>
            No built-in exercises for this category. Add a custom one below.
          </div>
        )}
        {allNames.map((name, i) => {
          const checked = selected.has(name);
          const isOpen = expanded.has(name);
          const row = ensureRow(name);
          const fmt = formatStats(name);
          const canLogPR = fmt.hasWeight;
          const canLogLift = fmt.hasAny;
          const setsN = row.perSet.length;
          return (
            <div key={name} style={{
              borderBottom: i < allNames.length - 1 ? `1px solid ${t.border}` : "none",
            }}>
              <div style={{
                display: "flex", alignItems: "center", justifyContent: "space-between",
                padding: "16px 4px",
              }}>
                <button
                  onClick={() => {
                    // Tapping the name opens the dropdown AND auto-selects
                    // the lift (so logged stats match intent).
                    setExpanded((prev) => {
                      const next = new Set(prev);
                      if (next.has(name)) next.delete(name); else next.add(name);
                      return next;
                    });
                    if (!checked) toggle(name);
                  }}
                  style={{
                    flex: 1, background: "transparent", border: "none", padding: 0,
                    color: t.text, fontSize: 16, fontWeight: 500, textAlign: "left",
                    cursor: "pointer", display: "flex", alignItems: "center", gap: 10,
                  }}
                >
                  <Chevron color={t.textMuted} open={isOpen} />
                  <span>{name}</span>
                </button>
                <div onClick={() => toggle(name)} style={{ cursor: "pointer", padding: "4px 0 4px 12px" }}>
                  <Checkbox checked={checked} t={t} />
                </div>
              </div>
              {isOpen && (
                <div style={{
                  padding: setsN > 1 ? "4px 6px 14px 12px" : "4px 6px 14px 30px",
                  display: "flex", flexDirection: "column", gap: 10,
                }}>
                  <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                    {/* Sets FIRST — determines how many weight/reps rows appear. */}
                    <StatField t={t} label="Sets" value={row.sets}
                      onChange={(v) => updateSets(name, v)} />
                    {setsN === 1 ? (
                      <>
                        <StatField t={t} label="Weight" value={row.perSet[0].weight} suffix="lbs"
                          onChange={(v) => updatePerSet(name, 0, "weight", v)} />
                        <StatField t={t} label="Reps" value={row.perSet[0].reps}
                          onChange={(v) => updatePerSet(name, 0, "reps", v)} />
                      </>
                    ) : (
                      <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                        {/* Column headers (labels shown once, not per row, so
                            the rows themselves stay compact). */}
                        <div style={{
                          display: "grid",
                          gridTemplateColumns: "28px 1fr 1fr",
                          gap: 6, alignItems: "center",
                          paddingLeft: 2,
                        }}>
                          <div />
                          <span style={{ fontSize: 9, color: t.textMuted, letterSpacing: 0.6, fontWeight: 700 }}>WEIGHT</span>
                          <span style={{ fontSize: 9, color: t.textMuted, letterSpacing: 0.6, fontWeight: 700 }}>REPS</span>
                        </div>
                        {row.perSet.map((s, idx) => (
                          <div key={idx} style={{
                            display: "grid",
                            gridTemplateColumns: "28px 1fr 1fr",
                            gap: 6, alignItems: "center",
                          }}>
                            <div style={{
                              fontSize: 10, fontWeight: 800, letterSpacing: 0.4,
                              color: t.textMuted, textAlign: "center",
                            }}>
                              #{idx + 1}
                            </div>
                            <StatField compact hideLabel t={t} label="Weight" value={s.weight}
                              onChange={(v) => updatePerSet(name, idx, "weight", v)} />
                            <StatField compact hideLabel t={t} label="Reps" value={s.reps}
                              onChange={(v) => updatePerSet(name, idx, "reps", v)} />
                          </div>
                        ))}
                        {/* Copy-first-to-all helper: quick fill when every set was the same. */}
                        {setsN > 1 && (row.perSet[0].weight || row.perSet[0].reps) && (
                          <button
                            onClick={() => setStats((prev) => {
                              const cur = prev[name];
                              if (!cur) return prev;
                              const first = cur.perSet[0];
                              return { ...prev, [name]: { ...cur, perSet: cur.perSet.map(() => ({ ...first })) } };
                            })}
                            style={{
                              alignSelf: "flex-start", marginLeft: 34,
                              background: "transparent", border: "none",
                              color: t.accent, fontSize: 10, fontWeight: 700,
                              letterSpacing: 0.8, cursor: "pointer", padding: "2px 0",
                            }}
                          >
                            COPY SET 1 TO ALL
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                  <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                    <button
                      onClick={() => {
                        if (loggingNow.has(name)) return;
                        setLoggingNow((p) => new Set(p).add(name));
                        logLiftForLift(name);
                        setExpanded((p) => { const n = new Set(p); n.delete(name); return n; });
                      }}
                      disabled={!canLogLift || loggingNow.has(name)}
                      style={{
                        padding: "8px 14px", borderRadius: 10,
                        border: `1.5px solid ${t.border}`,
                        background: t.bgInput,
                        color: canLogLift ? t.text : t.textMuted,
                        fontSize: 11, fontWeight: 800, letterSpacing: 1.2,
                        cursor: canLogLift ? "pointer" : "not-allowed",
                        opacity: canLogLift ? 1 : 0.6,
                        display: "flex", alignItems: "center", gap: 6,
                      }}
                    >
                      LOG LIFT
                    </button>
                    <button
                      onClick={() => {
                        if (loggingNow.has(name)) return;
                        setLoggingNow((p) => new Set(p).add(name));
                        logPRForLift(name);
                        setExpanded((p) => { const n = new Set(p); n.delete(name); return n; });
                      }}
                      disabled={!canLogPR || loggingNow.has(name)}
                      style={{
                        padding: "8px 14px", borderRadius: 10,
                        border: "none",
                        background: canLogPR
                          ? `linear-gradient(135deg, ${t.gradientFrom}, ${t.gradientTo})`
                          : t.bgInput,
                        color: canLogPR ? t.accentText : t.textMuted,
                        fontSize: 11, fontWeight: 800, letterSpacing: 1.2,
                        cursor: canLogPR ? "pointer" : "not-allowed",
                        opacity: canLogPR ? 1 : 0.6,
                        display: "flex", alignItems: "center", gap: 6,
                      }}
                    >
                      <BoltIcon color={canLogPR ? t.accentText : t.textMuted} size={12} />
                      LOG PR
                    </button>
                  </div>
                </div>
              )}
            </div>
          );
        })}

        {/* + Custom row */}
        {!showCustomInput ? (
          <button
            onClick={() => setShowCustomInput(true)}
            style={{
              marginTop: 16, padding: "12px 16px", borderRadius: 12,
              border: `1.5px dashed ${t.border}`, background: "transparent",
              color: t.accent, fontSize: 14, fontWeight: 600,
              display: "flex", alignItems: "center", gap: 8, cursor: "pointer",
              width: "100%", justifyContent: "center",
            }}
          >
            <PlusIcon color={t.accent} /> Add Custom Exercise
          </button>
        ) : (
          <div style={{ marginTop: 14, display: "flex", gap: 8 }}>
            <input
              autoFocus
              value={customDraft}
              onChange={(e) => setCustomDraft(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter") handleAddCustom(); }}
              placeholder="Exercise name"
              style={{
                flex: 1, padding: "12px 14px", borderRadius: 12,
                background: t.bgInput, border: `1px solid ${t.border}`,
                color: t.text, fontSize: 14, outline: "none",
              }}
            />
            <button
              onClick={handleAddCustom}
              style={{
                padding: "0 16px", borderRadius: 12, border: "none",
                background: t.accent, color: t.accentText, fontWeight: 700, fontSize: 13,
                cursor: "pointer",
              }}
            >Add</button>
          </div>
        )}
      </div>

      {/* COMPLETE WORKOUT CTA */}
      <div style={{ padding: "16px 18px 0" }}>
        <button
          onClick={() => completeMutation.mutate()}
          disabled={selected.size === 0 || completeMutation.isPending}
          style={{
            width: "100%", padding: "16px 20px", borderRadius: 30, border: "none",
            background: `linear-gradient(135deg, ${t.gradientFrom}, ${t.gradientTo})`,
            color: t.accentText, fontSize: 14, fontWeight: 800, letterSpacing: 1.5,
            display: "flex", alignItems: "center", justifyContent: "center", gap: 10,
            cursor: selected.size > 0 ? "pointer" : "not-allowed",
            opacity: selected.size > 0 && !completeMutation.isPending ? 1 : 0.5,
            boxShadow: `0 12px 32px ${t.accentGlow}`,
          }}
        >
          <BoltIcon color={t.accentText} />
          {completeMutation.isPending ? "SAVING…" : "COMPLETE WORKOUT"}
        </button>
        {selected.size > 0 && (
          <div style={{ textAlign: "center", color: t.textMuted, fontSize: 11, marginTop: 8 }}>
            {selected.size} exercise{selected.size === 1 ? "" : "s"} selected
          </div>
        )}
      </div>
    </div>
  );
}

// ─── StatField / Checkbox ─────────────────────────────────────────────
function StatField({
  t, label, value, onChange, suffix, compact = false, hideLabel = false,
}: {
  t: any; label: string; value: string; onChange: (v: string) => void;
  suffix?: string; compact?: boolean; hideLabel?: boolean;
}) {
  return (
    <label style={{ display: "flex", flexDirection: "column", gap: compact ? 2 : 4, minWidth: 0 }}>
      {!hideLabel && (
        <span style={{
          fontSize: compact ? 9 : 10, color: t.textMuted,
          letterSpacing: compact ? 0.6 : 1, fontWeight: 700,
        }}>
          {label.toUpperCase()}
        </span>
      )}
      <div style={{
        display: "flex", alignItems: "center",
        background: t.bgInput, border: `1px solid ${t.border}`,
        borderRadius: compact ? 8 : 10,
        padding: compact ? "4px 6px" : "6px 8px",
        minWidth: 0,
      }}>
        <input
          value={value}
          onChange={(e) => onChange(e.target.value.replace(/[^0-9.]/g, ""))}
          onClick={(e) => e.stopPropagation()}
          inputMode="numeric"
          placeholder={compact ? (label === "Weight" ? "lbs" : "reps") : "0"}
          aria-label={label}
          style={{
            flex: 1, minWidth: 0, background: "transparent", border: "none",
            color: t.text, fontSize: compact ? 12 : 14, fontWeight: 700, outline: "none",
            width: "100%",
          }}
        />
        {suffix && !compact && (
          <span style={{ fontSize: 10, color: t.textMuted, marginLeft: 4 }}>{suffix}</span>
        )}
      </div>
    </label>
  );
}

function Checkbox({ checked, t }: { checked: boolean; t: any }) {
  return (
    <div style={{
      width: 26, height: 26, borderRadius: 13,
      background: checked ? t.accent : "transparent",
      border: `1.8px solid ${checked ? t.accent : t.border}`,
      display: "grid", placeItems: "center",
      boxShadow: checked ? `0 0 10px ${t.accentGlow}` : "none",
      transition: "all 120ms ease",
      flexShrink: 0,
    }}>
      {checked && (
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none">
          <path d="M5 12l5 5 9-11" stroke={t.accentText} strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      )}
    </div>
  );
}

// ─── Icons ────────────────────────────────────────────────────────────
function BackArrow({ color, size = 24 }: { color: string; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <path d="M19 12H5M5 12l6-6M5 12l6 6" stroke={color} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
function BoltIcon({ color, size = 16 }: { color: string; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill={color}>
      <path d="M13 2L4 14h6l-1 8 9-12h-6l1-8z" />
    </svg>
  );
}
function PlusIcon({ color, size = 16 }: { color: string; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <path d="M12 5v14M5 12h14" stroke={color} strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}
function Chevron({ color, open, size = 14 }: { color: string; open: boolean; size?: number }) {
  return (
    <svg
      width={size} height={size} viewBox="0 0 24 24" fill="none"
      style={{ transform: open ? "rotate(90deg)" : "rotate(0deg)", transition: "transform 120ms ease" }}
    >
      <path d="M9 6l6 6-6 6" stroke={color} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
