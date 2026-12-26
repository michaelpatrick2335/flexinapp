import { useQuery } from "@tanstack/react-query";
import { queryClient } from "./queryClient";
import { api, localDate } from "./v2";
import { tap } from "./haptics";

export interface Post { id: number; userId: number; name: string; type: string; text: string; createdAt: string; reactions: { icon: string; userId: number }[]; groupId?: number; /** Same across squads, used to remember what was watched. */ storyId?: number }
export interface Member { id: number; name: string; avatarUrl: string | null; weekCount: number; lastWorkoutDate: string | null; daysSinceWorkout: number | null; restToday: boolean; isMe: boolean }
export interface SquadPayload {
  groups: { id: number; name: string; joinCode: string; memberCount: number }[];
  active: { id: number; name: string; joinCode: string; memberCount: number } | null;
  members: Member[];
  activity: Post[];
  /** Members of your other squads. */
  people?: { id: number; name: string; avatarUrl: string | null; groupId: number }[];
  /** Last 24 hours across all your squads. */
  stories?: Post[];
  latestMessages?: { id: number; userId: number; name: string; body: string; icon: string | null; photo: boolean; createdAt: string }[];
  reminders: { memberId: number; name: string; text: string }[];
  squadWeekTotal?: number;
  shareWeightLoss?: boolean;
  shareProteinGoal?: boolean;
  blocked?: number[];
  /** Newest chat message from someone else. */
  lastMessageAt?: string | null;
}

export const REACTIONS = ["💪", "🔥", "👏"];
export const squadKey = () => ["v2-squad", localDate()];

export function useSquad(refetchInterval: number | false = 60_000) {
  return useQuery<SquadPayload>({
    queryKey: squadKey(),
    queryFn: () => api.get(`/api/squad?date=${localDate()}`),
    refetchInterval,
    staleTime: 10_000,
  });
}

/** Add or remove a reaction. Shows instantly, then syncs. */
export async function reactTo(postId: number, icon: string, groupId?: number) {
  const key = squadKey();
  const data = queryClient.getQueryData<SquadPayload>(key);
  const me = data?.members.find((m) => m.isMe)?.id;
  if (!data?.active || me === undefined) return;
  tap();
  await queryClient.cancelQueries({ queryKey: key });
  queryClient.setQueryData<SquadPayload>(key, (d) => d && {
    ...d,
    activity: d.activity.map((p) => p.id !== postId ? p : {
      ...p,
      reactions: p.reactions.some((r) => r.icon === icon && r.userId === me)
        ? p.reactions.filter((r) => !(r.icon === icon && r.userId === me))
        : [...p.reactions, { icon, userId: me }],
    }),
  });
  await api.post(`/api/groups/${groupId ?? data.active.id}/activity/${postId}/reactions`, { icon }).catch(() => {});
  queryClient.invalidateQueries({ queryKey: key });
}

// ── "Seen" markers, kept on this phone ──
const read = (k: string): any => { try { return JSON.parse(localStorage.getItem(k) || "null"); } catch { return null; } };
const write = (k: string, v: unknown) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} };

const latest = (d?: SquadPayload) => {
  const me = d?.members.find((m) => m.isMe)?.id;
  return Math.max(0, d?.lastMessageAt ? Date.parse(d.lastMessageAt) : 0, ...(d?.activity || []).filter((p) => p.userId !== me).map((p) => Date.parse(p.createdAt)));
};
export const squadUnseen = (d?: SquadPayload) => !!d?.active && latest(d) > (read(`flexin_squad_seen_${d.active.id}`) || 0);
export const markSquadSeen = (d?: SquadPayload) => { if (d?.active) write(`flexin_squad_seen_${d.active.id}`, latest(d)); };

/** Last post id each member's story was watched up to. */
export const storySeen = (): Record<string, number> => read("flexin_story_seen") || {};
export const markStorySeen = (userId: number, postId: number) => {
  const s = storySeen();
  if ((s[userId] || 0) < postId) write("flexin_story_seen", { ...s, [userId]: postId });
};

/** "2h" style timestamps. */
export function ago(iso: string): string {
  const s = Math.max(0, (Date.now() - Date.parse(iso)) / 1000);
  if (s < 60) return "now";
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86400) return `${Math.floor(s / 3600)}h`;
  if (s < 7 * 86400) return `${Math.floor(s / 86400)}d`;
  return new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}
/** Post text without the leading name, since the header already shows it. */
export function headline(p: Post): string {
  const first = p.name.split(" ")[0] + " ";
  const s = p.text.startsWith(first) ? p.text.slice(first.length) : p.text;
  return s.charAt(0).toUpperCase() + s.slice(1);
}
