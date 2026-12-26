import React, { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTheme } from "@/lib/ThemeProvider";
import { api, addDays, localDate, mondayOf, prettyDate, typeName, type CalendarPayload, type DayInfo } from "@/lib/v2";
import { Sheet } from "@/components/AppNav";

// Month calendar behind "Your Week". Always opens on the current month.
// Filled = done, dashed ring = planned. Tapping a day opens the day sheet on top.

export function CalendarSheet({ open, ...rest }: { open: boolean; today: string; customs: { key: string; name: string }[]; onClose: () => void; onOpenDay: (d: DayInfo) => void }) {
  // Mounted only while open, so the month resets to today's each time.
  return open ? <Calendar {...rest} /> : null;
}

function Calendar({ today, customs, onClose, onOpenDay }: { today: string; customs: { key: string; name: string }[]; onClose: () => void; onOpenDay: (d: DayInfo) => void }) {
  const t = useTheme();
  const [offset, setOffset] = useState(0);
  const [y, m] = today.split("-").map(Number);
  const first = localDate(new Date(y, m - 1 + offset, 1));
  const last = localDate(new Date(y, m + offset, 0));
  const { data, error, refetch } = useQuery<CalendarPayload>({
    queryKey: ["v2-calendar", first, today],
    queryFn: () => api.get<CalendarPayload>(`/api/calendar?from=${first}&to=${last}&date=${today}`),
  });

  const start = mondayOf(first);
  const cells: string[] = [];
  for (let d = start; d <= last || cells.length % 7; d = addDays(d, 1)) cells.push(d);
  const info = (date: string): DayInfo => ({
    date,
    workouts: (data?.workouts || []).filter((w) => w.date === date),
    planned: (data?.planned || []).filter((w) => w.date === date),
  });
  const upcoming = data?.planned || [];
  const arrow = (off: boolean): React.CSSProperties => ({ width: 44, height: 44, borderRadius: 12, border: `1px solid ${t.border}`, background: t.bgInput, color: t.text, fontSize: 24, lineHeight: 1, cursor: "pointer", opacity: off ? 0.35 : 1 });

  return (
    <Sheet open onClose={onClose} title="Your calendar">
      <div data-testid="calendar">
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 12 }}>
          <button aria-label="Previous month" data-testid="cal-prev" onClick={() => setOffset((o) => o - 1)} style={arrow(false)}>‹</button>
          <div style={{ textAlign: "center" }}>
            <div style={{ fontSize: 18, fontWeight: 800 }} data-testid="cal-month">{prettyDate(first, { month: "long", year: "numeric" })}</div>
            {offset !== 0 && <button onClick={() => setOffset(0)} style={{ background: "transparent", border: "none", color: t.accent, fontWeight: 700, fontSize: 13, cursor: "pointer", padding: "2px 8px" }}>Back to this month</button>}
          </div>
          <button aria-label="Next month" data-testid="cal-next" disabled={offset >= 11} onClick={() => setOffset((o) => o + 1)} style={arrow(offset >= 11)}>›</button>
        </div>

        <div style={{ display: "grid", gridTemplateColumns: "repeat(7, 1fr)", gap: 2 }}>
          {cells.slice(0, 7).map((d) => (
            <div key={d} style={{ textAlign: "center", fontSize: 11, fontWeight: 700, color: t.textMuted, paddingBottom: 4 }}>{prettyDate(d, { weekday: "short" }).slice(0, 3)}</div>
          ))}
          {cells.map((d) => {
            if (d < first || d > last) return <div key={d} />;
            const day = info(d);
            const done = day.workouts.length > 0;
            const planned = day.planned!.length > 0;
            const isToday = d === today;
            const what = [...day.workouts.map((w) => `${typeName(w.category, customs)} done`), ...day.planned!.map((w) => `${typeName(w.category, customs)} planned`)].join(", ");
            return (
              <button key={d} type="button" disabled={!data} data-testid={`cal-day-${d}`} onClick={() => onOpenDay(day)}
                aria-label={`${prettyDate(d, { weekday: "long", month: "long", day: "numeric" })}${what ? `: ${what}` : ""}`}
                style={{ height: 46, padding: 0, background: "transparent", border: "none", cursor: "pointer", display: "grid", placeItems: "center", color: t.text, font: "inherit" }}>
                <span style={{ boxSizing: "border-box", width: 38, height: 38, borderRadius: 19, display: "grid", placeItems: "center", fontSize: 15, fontWeight: isToday || done || planned ? 800 : 500,
                  background: done ? t.accent : isToday ? t.accentSoft : "transparent",
                  color: done ? t.accentText : t.text,
                  border: planned ? `2px dashed ${done ? t.accentText : t.accent}` : isToday ? `2px solid ${done ? t.text : t.accent}` : "2px solid transparent" }}>
                  {Number(d.slice(8))}
                </span>
              </button>
            );
          })}
        </div>

        <div style={{ display: "flex", justifyContent: "center", gap: 18, fontSize: 12, color: t.textMuted, margin: "10px 0 14px" }}>
          <span style={{ display: "flex", alignItems: "center", gap: 6 }}><span style={{ width: 12, height: 12, borderRadius: 6, background: t.accent }} />Done</span>
          <span style={{ display: "flex", alignItems: "center", gap: 6 }}><span style={{ boxSizing: "border-box", width: 12, height: 12, borderRadius: 6, border: `2px dashed ${t.accent}` }} />Planned</span>
        </div>

        {error && !data ? (
          <div style={{ textAlign: "center", fontSize: 14, color: t.textMuted }}>
            Couldn't load this month. <button onClick={() => refetch()} style={{ background: "transparent", border: "none", color: t.accent, fontWeight: 700, fontSize: 14, cursor: "pointer" }}>Try again</button>
          </div>
        ) : upcoming.length ? (
          <>
            <div style={{ fontSize: 15, fontWeight: 800, marginBottom: 6 }}>Coming up</div>
            {upcoming.map((w) => (
              <button key={w.id} data-testid={`cal-plan-${w.id}`} onClick={() => onOpenDay(info(w.date))} style={{ width: "100%", display: "flex", justifyContent: "space-between", gap: 10, padding: "12px 2px", background: "transparent", border: "none", borderTop: `1px solid ${t.border}`, color: t.text, fontSize: 15, cursor: "pointer", textAlign: "left" }}>
                <span style={{ fontWeight: 700, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{typeName(w.category, customs)}</span>
                <span style={{ color: t.textMuted, flexShrink: 0 }}>{w.date === today ? "Today" : prettyDate(w.date, { weekday: "short", month: "short", day: "numeric" })}</span>
              </button>
            ))}
          </>
        ) : (
          <div style={{ textAlign: "center", fontSize: 14, color: t.textMuted }}>{last < today ? "Tap a day to see or change it." : "Tap a day ahead to plan a workout."}</div>
        )}
      </div>
    </Sheet>
  );
}
