import React, { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTheme } from "@/lib/ThemeProvider";
import { api, homeKey, localDate, addDays, mondayOf, daysAgoLabel, prettyDate, typeName, WORKOUT_TYPES, type DayInfo, type HomePayload, type WeekPayload } from "@/lib/v2";
import { Card, BellIcon, CameraIcon, Sheet } from "@/components/AppNav";
import { Logo } from "@/components/Logo";
import { ChatIcon, PostCard, PostMenu, PullToRefresh, StoryRow } from "@/components/Social";
import { squadUnseen, useSquad, type Post } from "@/lib/squad";

export interface HomeV2Props {
  onPickWorkout: (key: string, name: string) => void;
  onPickCustom: () => void;
  onUpdateWeight: () => void;
  onScanMeal: () => void;
  onOpenNutrition: () => void;
  onOpenSquad: () => void;
  /** Reply to a squad post: opens Squad with the reply ready to type. */
  onReply: (p: Post) => void;
  /** Opens the "What are you training?" picker. */
  onLog: () => void;
  toast: (m: string) => void;
  /** Tap a day in the week strip to edit what was logged that day. */
  onOpenDay?: (day: DayInfo) => void;
  /** Tap "Your Week" to open the month calendar. */
  onOpenCalendar: () => void;
}

function greeting() {
  const h = new Date().getHours();
  return h < 12 ? "Good morning" : h < 18 ? "Good afternoon" : "Good evening";
}

export function HomeV2(p: HomeV2Props) {
  const t = useTheme();
  const today = localDate();
  const { data, isLoading, error, refetch } = useQuery<HomePayload>({
    queryKey: homeKey(),
    queryFn: () => api.get<HomePayload>(`/api/home?date=${today}`),
    staleTime: 30_000,
  });
  const notif = useQuery<{ unreadCount: number; items: any[] }>({
    queryKey: ["/api/notifications"],
    queryFn: () => api.get(`/api/notifications`),
    staleTime: 60_000,
  });
  const squad = useSquad();
  const [bellOpen, setBellOpen] = useState(false);
  const [postMenu, setPostMenu] = useState<Post | null>(null);

  // Previous-week browsing
  const [weekOffset, setWeekOffset] = useState(0);
  const thisMonday = mondayOf(today);
  const browseStart = addDays(thisMonday, weekOffset * 7);
  const pastWeek = useQuery<WeekPayload>({
    queryKey: ["v2-week", browseStart],
    queryFn: () => api.get<WeekPayload>(`/api/week?weekStart=${browseStart}&date=${today}`),
    enabled: weekOffset !== 0,
  });
  const week = weekOffset === 0 ? data?.week : pastWeek.data;

  const firstName = (data?.user.name || "").split(" ")[0];

  if (error && !data) {
    return (
      <div style={{ padding: 24, color: t.text, textAlign: "center", paddingTop: 120 }}>
        <div style={{ fontSize: 17, fontWeight: 700, marginBottom: 8 }}>Couldn't load your home screen</div>
        <div style={{ color: t.textMuted, fontSize: 14, marginBottom: 18 }}>{(error as Error).message}</div>
        <button onClick={() => refetch()} style={{ padding: "10px 22px", borderRadius: 12, border: `1px solid ${t.accent}`, background: "transparent", color: t.accent, fontWeight: 700 }}>Try again</button>
      </div>
    );
  }

  return (
    <div style={{ maxWidth: 480, margin: "0 auto", padding: "0 14px 100px", color: t.text }}>
      <PullToRefresh onRefresh={() => Promise.all([refetch(), squad.refetch(), notif.refetch()])} />
      {/* Header: stays put while the page scrolls */}
      <div style={{ position: "sticky", top: 0, zIndex: 20, margin: "0 -14px", padding: "max(env(safe-area-inset-top), 8px) 14px 4px", background: t.bg, display: "flex", alignItems: "center", justifyContent: "space-between" }}>
        <span style={{ marginLeft: -11, display: "flex" }}><Logo width={88} /></span>
        <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
          <button aria-label="Notifications" data-testid="home-bell" onClick={() => setBellOpen(true)} style={headBtn}>
            <BellIcon color={t.text} size={27} />
            {(notif.data?.unreadCount || 0) > 0 && <span style={dot(t)} />}
          </button>
          <button aria-label="Squad chat" data-testid="home-chat" onClick={p.onOpenSquad} style={headBtn}>
            <ChatIcon color={t.text} size={27} />
            {squadUnseen(squad.data) && <span style={dot(t)} />}
          </button>
        </div>
      </div>
      <StoryRow squad={squad.data} myName={data?.user.name || ""} myPic={data?.user.profilePic} onLog={p.onLog} onOpenSquad={p.onOpenSquad} onReply={p.onReply} />
      <div style={{ margin: "0 -14px", padding: "14px 14px 12px", borderTop: `1px solid ${t.border}` }}>
        <div style={{ fontSize: 21, fontWeight: 800, letterSpacing: -0.3 }} data-testid="home-greeting">
          {greeting()}{firstName ? `, ${firstName}` : ""}.
        </div>
        <div style={{ fontSize: 14, color: t.textMuted, marginTop: 1 }}>
          {new Date().toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" })}
        </div>
      </div>

      {isLoading || !data ? (
        <div style={{ display: "grid", gap: 12, marginTop: 18 }}>
          {[96, 110, 300, 120].map((h, i) => (
            <div key={i} style={{ height: h, borderRadius: 18, background: t.bgElevated, border: `1px solid ${t.border}`, opacity: 0.6 }} />
          ))}
        </div>
      ) : (
        <div>
          <WeightCard data={data} onUpdate={p.onUpdateWeight} />

          {/* Your Week */}
          <Card flat>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 10, padding: "0 2px" }}>
              <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                <button aria-label="Previous week" data-testid="week-prev" onClick={() => setWeekOffset((o) => o - 1)} style={arrowBtn(t)}>‹</button>
                <button type="button" data-testid="open-calendar" onClick={p.onOpenCalendar} style={{ display: "flex", alignItems: "center", gap: 7, padding: "6px 2px", background: "transparent", border: "none", color: t.text, font: "inherit", fontSize: 18, fontWeight: 800, cursor: "pointer", whiteSpace: "nowrap" }}>
                  {weekOffset === 0 ? "Your Week" : `${prettyDate(browseStart)} – ${prettyDate(addDays(browseStart, 6))}`}
                  <svg aria-hidden width="18" height="18" viewBox="0 0 24 24" fill="none" stroke={t.accent} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect x="3.5" y="5" width="17" height="15.5" rx="3" /><path d="M3.5 10h17M8 3v4M16 3v4" /></svg>
                </button>
                {weekOffset < 0 && <button aria-label="Next week" onClick={() => setWeekOffset((o) => Math.min(0, o + 1))} style={arrowBtn(t)}>›</button>}
              </div>
              <div style={{ fontSize: 13, color: t.textMuted }} data-testid="week-count">
                <span style={{ color: t.accent, fontWeight: 700 }}>{week?.count ?? 0} workout{week?.count === 1 ? "" : "s"}</span> {weekOffset === 0 ? "this week" : ""}
              </div>
            </div>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(7, 1fr)", gap: 5 }}>
              {(week?.days || Array.from({ length: 7 }, (_, i) => ({ date: addDays(browseStart, i), workouts: [] }) as DayInfo)).map((d) => {
                const isToday = d.date === today;
                const done = d.workouts.length > 0;
                const plan = done ? undefined : d.planned?.[0];
                const label = done || plan ? typeName((plan || d.workouts[0]).category, data.customWorkouts) : isToday ? "Today" : "";
                const extra = (done ? d.workouts.length : d.planned?.length || 0) - 1;
                return (
                  <button key={d.date} type="button" data-testid={`week-day-${d.date}`} onClick={() => p.onOpenDay?.(d)} style={{ cursor: "pointer", color: "inherit", font: "inherit", borderRadius: 12, padding: "8px 2px", textAlign: "center", minWidth: 0, background: isToday ? t.accentSoft : t.bgInput, border: `1.5px solid ${isToday ? t.accent : t.border}` }}>
                    <div style={{ fontSize: 11, fontWeight: 700, color: isToday ? t.text : t.textMuted }}>
                      {prettyDate(d.date, { weekday: "short" }).toUpperCase().slice(0, 3)}
                    </div>
                    <div style={{ height: 24, display: "grid", placeItems: "center", margin: "4px 0 2px" }}>
                      {done ? (
                        <span style={{ width: 20, height: 20, borderRadius: 10, background: t.accent, display: "grid", placeItems: "center" }}>
                          <svg width="12" height="12" viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7.5" stroke={t.accentText} strokeWidth="3" fill="none" strokeLinecap="round" strokeLinejoin="round" /></svg>
                        </span>
                      ) : (
                        <span style={{ width: 16, height: 16, borderRadius: 8, border: plan ? `2px dashed ${t.accent}` : `1.5px solid ${t.textDim}` }} />
                      )}
                    </div>
                    <div style={{ fontSize: 10, color: isToday && !done ? t.accent : t.textMuted, fontWeight: isToday ? 700 : 500, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", padding: "0 2px", minHeight: 13 }}>
                      {label}{extra > 0 ? ` +${extra}` : ""}
                    </div>
                  </button>
                );
              })}
            </div>
            <div style={{ fontSize: 12, color: t.textDim, textAlign: "center", marginTop: 8 }}>Tap a day to add or plan a workout</div>
          </Card>

          {/* Today's workout */}
          <Card flat>
            <div style={{ fontSize: 19, fontWeight: 800, marginBottom: 10, padding: "0 2px" }}>What are we training today?</div>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
              {WORKOUT_TYPES.map((w) => {
                const doneToday = data.lastTrained[w.key] === today;
                return (
                  <button
                    key={w.key}
                    data-testid={`workout-card-${w.key}`}
                    onClick={() => p.onPickWorkout(w.key, w.name)}
                    style={{ textAlign: "left", padding: "13px 12px", borderRadius: 14, cursor: "pointer", background: doneToday ? t.accentSoft : t.bgInput, border: `1.5px solid ${doneToday ? t.accent : t.border}`, color: t.text, display: "flex", alignItems: "center", justifyContent: "space-between", gap: 6 }}
                  >
                    <span style={{ minWidth: 0 }}>
                      <div style={{ fontSize: 17, fontWeight: 800 }}>{w.name}</div>
                      <div style={{ fontSize: 13, color: t.textMuted, marginTop: 2 }}>{daysAgoLabel(data.lastTrained[w.key], today)}</div>
                    </span>
                    {doneToday && <CheckDot t={t} />}
                  </button>
                );
              })}
              <button
                data-testid="workout-card-custom"
                onClick={p.onPickCustom}
                style={{ textAlign: "left", padding: "13px 12px", borderRadius: 14, cursor: "pointer", background: t.bgInput, border: `1.5px dashed ${t.borderStrong}`, color: t.text, display: "flex", alignItems: "center", gap: 10 }}
              >
                <span style={{ fontSize: 26, color: t.accent, fontWeight: 300, lineHeight: 1 }}>+</span>
                <span>
                  <div style={{ fontSize: 17, fontWeight: 800 }}>Custom</div>
                  <div style={{ fontSize: 13, color: t.textMuted, marginTop: 2 }}>{data.customWorkouts.length ? `${data.customWorkouts.length} saved` : "Create your own"}</div>
                </span>
              </button>
            </div>
          </Card>

          {/* Protein */}
          <ProteinCard data={data} onScan={p.onScanMeal} onOpen={p.onOpenNutrition} />

          {/* Squad posts */}
          <div data-testid="home-feed" style={{ margin: "0 -14px", borderTop: `1px solid ${t.border}` }}>
            {squad.data && !squad.data.activity.length ? (
              <div style={{ textAlign: "center", padding: "34px 24px" }}>
                <div style={{ fontSize: 19, fontWeight: 800 }}>{squad.data.active ? "No squad posts yet" : "Train with your people"}</div>
                <div style={{ fontSize: 14, color: t.textMuted, lineHeight: 1.5, margin: "6px 0 16px" }}>{squad.data.active ? "Log a workout and it shows up here for your squad." : "Start a squad and your friends' workouts and PRs show up right here."}</div>
                <button onClick={squad.data.active ? p.onLog : p.onOpenSquad} style={{ padding: "11px 22px", borderRadius: 12, border: "none", background: t.accent, color: t.accentText, fontWeight: 800, fontSize: 15, cursor: "pointer" }}>{squad.data.active ? "Log a workout" : "Start a squad"}</button>
              </div>
            ) : squad.data && (
              <>
                {squad.data.activity.slice(0, 15).map((a, i) => (
                  <div key={a.id} style={{ borderTop: i ? `1px solid ${t.border}` : "none" }}>
                    <PostCard post={a} members={squad.data!.members} onReply={() => p.onReply(a)} onMenu={() => setPostMenu(a)} />
                  </div>
                ))}
                <div style={{ textAlign: "center", padding: "26px 20px 10px", borderTop: `1px solid ${t.border}` }}>
                  <div style={{ fontSize: 16, fontWeight: 800 }}>You're all caught up</div>
                  <button onClick={p.onOpenSquad} style={{ marginTop: 4, padding: 8, background: "transparent", border: "none", color: t.name === "pink" ? t.accent : "#6f9bff", fontWeight: 700, fontSize: 14, cursor: "pointer" }}>Open squad chat</button>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      <PostMenu post={postMenu} onClose={() => setPostMenu(null)} toast={p.toast} />
      <Sheet open={bellOpen} onClose={() => { setBellOpen(false); if ((notif.data?.unreadCount || 0) > 0) api.post("/api/notifications/mark-read").then(() => notif.refetch()).catch(() => {}); }} title="Notifications">
        {!notif.data?.items?.length ? (
          <div style={{ color: t.textMuted, fontSize: 14, padding: "10px 0 20px" }}>You're all caught up.</div>
        ) : (
          notif.data.items.map((n: any) => (
            <div key={n.id} style={{ padding: "12px 0", borderBottom: `1px solid ${t.border}`, fontSize: 14 }}>
              <div style={{ fontWeight: n.readAt ? 500 : 700 }}>
                {n.senderName ? `${n.senderName.split(" ")[0]}: ` : ""}{n.payload?.message || n.payload?.text || n.type.replace(/_/g, " ")}
              </div>
              <div style={{ color: t.textDim, fontSize: 12, marginTop: 2 }}>{new Date(n.createdAt).toLocaleString()}</div>
            </div>
          ))
        )}
      </Sheet>
    </div>
  );
}

const headBtn: React.CSSProperties = { position: "relative", width: 44, height: 44, padding: 0, display: "grid", placeItems: "center", background: "transparent", border: "none", cursor: "pointer" };
const dot = (t: any): React.CSSProperties => ({ position: "absolute", top: 8, right: 8, width: 11, height: 11, borderRadius: 6, background: "#ff3347", border: `1.5px solid ${t.bg}` });
function arrowBtn(t: any): React.CSSProperties {
  return { background: "transparent", border: "none", color: t.textMuted, fontSize: 22, cursor: "pointer", padding: "0 4px", lineHeight: 1 };
}
function CheckDot({ t }: { t: any }) {
  return (
    <span style={{ width: 24, height: 24, borderRadius: 12, background: t.accent, display: "grid", placeItems: "center", flexShrink: 0 }}>
      <svg width="13" height="13" viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7.5" stroke={t.accentText} strokeWidth="3" fill="none" strokeLinecap="round" strokeLinejoin="round" /></svg>
    </span>
  );
}

function WeightCard({ data, onUpdate }: { data: HomePayload; onUpdate: () => void }) {
  const t = useTheme();
  const w = data.weight;
  const pts = w.history.slice(-8);
  const path = useMemo(() => {
    if (pts.length < 2) return null;
    const W = 120, H = 46;
    const min = Math.min(...pts.map((p) => p.lbs)), max = Math.max(...pts.map((p) => p.lbs));
    const span = max - min || 1;
    const xy = pts.map((p, i) => [(i / (pts.length - 1)) * W, 6 + (1 - (p.lbs - min) / span) * (H - 12)]);
    return { line: xy.map(([x, y], i) => `${i ? "L" : "M"}${x.toFixed(1)},${y.toFixed(1)}`).join(" "), xy, W, H };
  }, [pts]);
  const ch = w.change;
  return (
    <Card flat style={{ display: "flex", alignItems: "center", gap: 8, padding: "14px 12px 14px 16px" }}>
      <div style={{ flex: "0 1 auto", minWidth: 0 }}>
        <div style={{ fontSize: 15, fontWeight: 700 }}>Current Weight</div>
        <div style={{ display: "flex", alignItems: "baseline", gap: 5, marginTop: 2 }} data-testid="home-weight">
          <span style={{ fontSize: 38, fontWeight: 800, lineHeight: 1.05 }}>{w.current != null ? Math.round(w.current * 10) / 10 : "—"}</span>
          <span style={{ fontSize: 22, color: t.textMuted }}>lbs</span>
        </div>
        <div style={{ fontSize: 12, color: t.accent, marginTop: 2, fontWeight: 600, maxWidth: 150, lineHeight: 1.3 }}>
          {ch == null ? (w.current == null ? "Add your first weigh-in" : "First check-in logged") : ch === 0 ? "No change since last check-in" : `${ch < 0 ? "↓" : "↑"} ${Math.abs(ch)} lbs since last check-in`}
        </div>
      </div>
      <div style={{ flex: "1 1 40px", minWidth: 0, maxWidth: 150 }}>
        {path && (
          <svg width="100%" height={path.H} viewBox={`-4 0 ${path.W + 8} ${path.H}`} preserveAspectRatio="none" style={{ display: "block", overflow: "visible" }}>
            <path d={`${path.line} L${path.W},${path.H} L0,${path.H} Z`} fill={t.accent} opacity={0.12} />
            <path d={path.line} stroke={t.accent} strokeWidth={2} fill="none" vectorEffect="non-scaling-stroke" />
            {path.xy.map(([x, y], i) => <circle key={i} cx={x} cy={y} r={2.4} fill={t.accent} />)}
          </svg>
        )}
      </div>
      <button data-testid="home-update-weight" onClick={onUpdate} style={{ flex: "0 0 auto", padding: "9px 10px", borderRadius: 12, cursor: "pointer", background: t.accentSoft, color: t.text, border: `1.5px solid ${t.accent}`, fontWeight: 700, fontSize: 13, lineHeight: 1.2, whiteSpace: "nowrap" }}>
        Update<br />Weight
      </button>
    </Card>
  );
}

function ProteinCard({ data, onScan, onOpen }: { data: HomePayload; onScan: () => void; onOpen: () => void }) {
  const t = useTheme();
  const n = data.nutrition;
  const pct = n.proteinGoal ? Math.min(100, Math.round((n.protein / n.proteinGoal) * 100)) : 0;
  return (
    <Card flat style={{ display: "flex", gap: 12, alignItems: "stretch", flexWrap: "wrap" }}>
      <div onClick={onOpen} style={{ flex: "1 1 170px", cursor: "pointer", minWidth: 0 }}>
        <div style={{ fontSize: 16, fontWeight: 700 }}>Today's Protein</div>
        <div style={{ display: "flex", alignItems: "baseline", gap: 4, marginTop: 2 }} data-testid="home-protein">
          <span style={{ fontSize: 40, fontWeight: 800, lineHeight: 1.05 }}>{n.protein}</span>
          <span style={{ fontSize: 24, color: t.textMuted }}>/ {n.proteinGoal}g</span>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 10, marginTop: 10 }}>
          <div style={{ flex: 1, height: 12, borderRadius: 6, background: t.bgInput, overflow: "hidden", border: `1px solid ${t.border}` }}>
            <div style={{ width: `${pct}%`, height: "100%", borderRadius: 6, background: `linear-gradient(90deg, ${t.gradientFrom}, ${t.gradientTo})` }} />
          </div>
          <span style={{ fontSize: 14, color: t.textMuted, fontWeight: 600 }}>{pct}%</span>
        </div>
      </div>
      <div style={{ flex: "1 1 170px", display: "flex", flexDirection: "column", justifyContent: "space-between", gap: 10, minWidth: 0 }}>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", textAlign: "center" }}>
          {[["Carbs", `${n.carbs}g`], ["Fats", `${n.fat}g`], ["Calories", n.calories.toLocaleString()]].map(([l, v], i) => (
            <div key={l} style={{ borderLeft: i ? `1px solid ${t.border}` : "none" }}>
              <div style={{ fontSize: 12, color: t.textMuted }}>{l}</div>
              <div style={{ fontSize: 16, fontWeight: 700, marginTop: 2 }}>{v}</div>
            </div>
          ))}
        </div>
        <button data-testid="home-scan-meal" onClick={onScan} style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: 8, padding: "11px 12px", borderRadius: 12, cursor: "pointer", background: t.accentSoft, color: t.text, border: `1.5px solid ${t.accent}`, fontWeight: 700, fontSize: 15 }}>
          <CameraIcon color={t.text} /> Scan Meal
        </button>
      </div>
    </Card>
  );
}
