import type { MeetingStatus } from "@/contracts";

export interface RecentMeetingItem {
  meetingId: string;
  title: string;
  status: MeetingStatus;
  createdAt: string;
  isDemo?: boolean;
}

const STORAGE_KEY = "vinxa.recentMeetings.v1";
const MAX_ITEMS = 12;

export function loadRecentMeetings(): RecentMeetingItem[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as RecentMeetingItem[]) : [];
  } catch {
    return [];
  }
}

export function saveRecentMeeting(item: RecentMeetingItem): void {
  if (typeof window === "undefined") return;
  try {
    const current = loadRecentMeetings().filter(
      (existing) => existing.meetingId !== item.meetingId
    );
    const updated = [item, ...current].slice(0, MAX_ITEMS);
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(updated));
    window.dispatchEvent(new Event("storage"));
  } catch {
    // Ignore storage quota errors.
  }
}

export function removeRecentMeeting(meetingId: string): void {
  if (typeof window === "undefined") return;
  try {
    const updated = loadRecentMeetings().filter(
      (existing) => existing.meetingId !== meetingId
    );
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(updated));
    window.dispatchEvent(new Event("storage"));
  } catch {
    // Ignore storage errors.
  }
}

export function clearRecentMeetings(): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(STORAGE_KEY);
    window.dispatchEvent(new Event("storage"));
  } catch {
    // Ignore storage errors.
  }
}
