import type { AnonymousSessionInfo, UserProfile } from "@/contracts";

const AUTH_STORAGE_KEY = "voxora.auth.v1";
const ANON_STORAGE_KEY = "voxora.anonSession.v1";

export interface StoredAuthSession {
  token: string;
  user: UserProfile;
}

export interface StoredAnonSession {
  sessionToken: string;
  session: AnonymousSessionInfo;
}

export function getStoredAuth(): StoredAuthSession | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(AUTH_STORAGE_KEY);
    if (!raw) return null;
    return JSON.parse(raw) as StoredAuthSession;
  } catch {
    return null;
  }
}

export function setStoredAuth(auth: StoredAuthSession | null): void {
  if (typeof window === "undefined") return;
  if (!auth) {
    window.localStorage.removeItem(AUTH_STORAGE_KEY);
  } else {
    window.localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(auth));
  }
  window.dispatchEvent(new Event("voxora-auth-changed"));
}

export function getStoredAnonSession(): StoredAnonSession | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(ANON_STORAGE_KEY);
    if (!raw) return null;
    return JSON.parse(raw) as StoredAnonSession;
  } catch {
    return null;
  }
}

export function setStoredAnonSession(anon: StoredAnonSession | null): void {
  if (typeof window === "undefined") return;
  if (!anon) {
    window.localStorage.removeItem(ANON_STORAGE_KEY);
  } else {
    window.localStorage.setItem(ANON_STORAGE_KEY, JSON.stringify(anon));
  }
  window.dispatchEvent(new Event("voxora-auth-changed"));
}

export function buildIdentityHeaders(): Record<string, string> {
  const headers: Record<string, string> = {};
  const auth = getStoredAuth();
  if (auth?.token) {
    headers.Authorization = `Bearer ${auth.token}`;
  }
  const anon = getStoredAnonSession();
  if (anon?.session?.sessionId && anon.sessionToken) {
    headers["x-voxora-session-id"] = anon.session.sessionId;
    headers["x-voxora-session-token"] = anon.sessionToken;
  }
  return headers;
}
