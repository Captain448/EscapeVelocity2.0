import { createHash, randomBytes, randomUUID, scryptSync, timingSafeEqual } from "node:crypto";
import type { Request } from "express";
import type { AnonymousSessionInfo, UserProfile } from "../../../shared/contracts/voxora";
import { getSupabaseClient, validateUuid } from "../database";
import { DatabaseError, NotFoundError, ValidationError } from "../errors";

interface ProfileRow {
  id: string;
  auth_user_id: string | null;
  email: string;
  full_name: string | null;
  password_hash?: string | null;
  created_at: string;
}

interface UserSessionRow {
  id: string;
  session_token_hash: string;
  user_id: string | null;
  claimed_at: string | null;
  expires_at: string;
  retention_days: number;
  created_at: string;
}

interface PreferencesRow {
  id: string;
  user_id: string | null;
  anonymous_session_id: string | null;
  default_language: string;
  translation_enabled: boolean;
  translation_target_language: string | null;
  theme: "light" | "dark" | "system";
  retention_days: number;
}

export interface RequestIdentity {
  userId: string | null;
  anonymousSessionId: string | null;
}

function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

function hashPassword(password: string): string {
  const salt = randomBytes(16).toString("hex");
  const derived = scryptSync(password, salt, 64).toString("hex");
  return `${salt}:${derived}`;
}

function verifyPassword(password: string, stored: string): boolean {
  const [salt, hex] = stored.split(":");
  if (!salt || !hex) return false;
  const derived = scryptSync(password, salt, 64);
  const expected = Buffer.from(hex, "hex");
  if (derived.length !== expected.length) return false;
  return timingSafeEqual(derived, expected);
}

/**
 * Creates a cryptographically random anonymous quick-mode session with expiration & retention policy.
 */
export async function createAnonymousSession(retentionDays = 14): Promise<{
  session: AnonymousSessionInfo;
  sessionToken: string;
}> {
  const rawToken = randomBytes(32).toString("base64url");
  const tokenHash = hashToken(rawToken);
  const expiresAt = new Date(Date.now() + retentionDays * 24 * 60 * 60 * 1000).toISOString();

  const supabase = getSupabaseClient();
  const { data, error } = await supabase
    .from("user_sessions")
    .insert({
      id: randomUUID(),
      session_token_hash: tokenHash,
      user_id: null,
      expires_at: expiresAt,
      retention_days: retentionDays,
    })
    .select("*")
    .single();

  if (error || !data) {
    throw new DatabaseError(`Failed to create anonymous session: ${error?.message ?? "No row"}`);
  }

  const row = data as UserSessionRow;
  return {
    sessionToken: rawToken,
    session: {
      sessionId: row.id,
      expiresAt: row.expires_at,
      retentionDays: row.retention_days,
      claimed: Boolean(row.claimed_at),
    },
  };
}

export async function registerUser(input: {
  email: string;
  password: string;
  fullName?: string;
}): Promise<{ user: UserProfile; token: string }> {
  const email = input.email?.trim().toLowerCase();
  if (!email || !email.includes("@")) {
    throw new ValidationError("A valid email address is required.");
  }
  if (!input.password || input.password.length < 8) {
    throw new ValidationError("Password must be at least 8 characters long.");
  }

  const supabase = getSupabaseClient();
  const { data: existing } = await supabase
    .from("profiles")
    .select("*")
    .eq("email", email)
    .maybeSingle();

  if (existing) {
    throw new ValidationError("An account with this email already exists.");
  }

  const userId = randomUUID();
  const passwordHash = hashPassword(input.password);

  const { data: profileData, error: profErr } = await supabase
    .from("profiles")
    .insert({
      id: userId,
      email,
      full_name: input.fullName?.trim() || null,
      avatar_url: passwordHash, // Stored hashed when standalone auth is used; Supabase Auth JWTs also supported
    })
    .select("*")
    .single();

  if (profErr || !profileData) {
    throw new DatabaseError(`Failed to register user: ${profErr?.message ?? "No row"}`);
  }

  // Create default personal workspace
  const workspaceId = randomUUID();
  await supabase.from("workspaces").insert({
    id: workspaceId,
    name: `${input.fullName?.trim() || email}'s Workspace`,
    owner_id: userId,
  });
  await supabase.from("workspace_members").insert({
    id: randomUUID(),
    workspace_id: workspaceId,
    user_id: userId,
    role: "owner",
  });

  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();
  await supabase.from("user_sessions").insert({
    id: randomUUID(),
    session_token_hash: hashToken(token),
    user_id: userId,
    expires_at: expiresAt,
    retention_days: 90,
  });

  const row = profileData as ProfileRow;
  return {
    token,
    user: {
      id: row.id,
      email: row.email,
      fullName: row.full_name,
      createdAt: row.created_at,
    },
  };
}

export async function loginUser(input: {
  email: string;
  password: string;
}): Promise<{ user: UserProfile; token: string }> {
  const email = input.email?.trim().toLowerCase();
  if (!email || !input.password) {
    throw new ValidationError("Email and password are required.");
  }

  const supabase = getSupabaseClient();
  const { data, error } = await supabase
    .from("profiles")
    .select("*")
    .eq("email", email)
    .maybeSingle();

  if (error) throw new DatabaseError(`Failed to lookup user: ${error.message}`);
  if (!data) throw new ValidationError("Invalid email or password.");

  const row = data as ProfileRow & { avatar_url?: string | null };
  if (!row.avatar_url || !verifyPassword(input.password, row.avatar_url)) {
    throw new ValidationError("Invalid email or password.");
  }

  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();
  await supabase.from("user_sessions").insert({
    id: randomUUID(),
    session_token_hash: hashToken(token),
    user_id: row.id,
    expires_at: expiresAt,
    retention_days: 90,
  });

  return {
    token,
    user: {
      id: row.id,
      email: row.email,
      fullName: row.full_name,
      createdAt: row.created_at,
    },
  };
}

export async function resolveRequestIdentity(req: Request): Promise<RequestIdentity> {
  const authHeader = req.headers.authorization;
  const anonHeader = req.headers["x-voxora-session-id"];
  const anonTokenHeader = req.headers["x-voxora-session-token"];
  const supabase = getSupabaseClient();

  if (authHeader && authHeader.startsWith("Bearer ")) {
    const token = authHeader.slice(7).trim();
    if (token) {
      const { data } = await supabase
        .from("user_sessions")
        .select("*")
        .eq("session_token_hash", hashToken(token))
        .maybeSingle();

      const row = data as UserSessionRow | null;
      if (row && row.user_id && Date.parse(row.expires_at) > Date.now()) {
        return { userId: row.user_id, anonymousSessionId: null };
      }
    }
  }

  if (typeof anonTokenHeader === "string" && anonTokenHeader.trim()) {
    const { data } = await supabase
      .from("user_sessions")
      .select("*")
      .eq("session_token_hash", hashToken(anonTokenHeader.trim()))
      .maybeSingle();
    const row = data as UserSessionRow | null;
    if (row && Date.parse(row.expires_at) > Date.now()) {
      return {
        userId: row.user_id,
        anonymousSessionId: row.user_id ? null : row.id,
      };
    }
  }

  if (typeof anonHeader === "string" && anonHeader.trim()) {
    try {
      const validId = validateUuid(anonHeader.trim(), "x-voxora-session-id");
      return { userId: null, anonymousSessionId: validId };
    } catch {
      return { userId: null, anonymousSessionId: null };
    }
  }

  return { userId: null, anonymousSessionId: null };
}

export async function claimAnonymousSession(params: {
  anonymousSessionId: string;
  userId: string;
}): Promise<{ claimedMeetings: number }> {
  const anonId = validateUuid(params.anonymousSessionId, "anonymousSessionId");
  const userId = validateUuid(params.userId, "userId");
  const supabase = getSupabaseClient();

  const { data: meetings } = await supabase
    .from("meetings")
    .select("id")
    .eq("anonymous_session_id", anonId);

  const count = (meetings ?? []).length;

  const tables = [
    "meetings",
    "meeting_tasks",
    "meeting_decisions",
    "meeting_chat_messages",
    "meeting_embeddings",
    "meeting_briefs",
  ] as const;

  for (const table of tables) {
    await supabase
      .from(table)
      .update({ user_id: userId, anonymous_session_id: null })
      .eq("anonymous_session_id", anonId);
  }

  await supabase
    .from("user_sessions")
    .update({ user_id: userId, claimed_at: new Date().toISOString() })
    .eq("id", anonId);

  return { claimedMeetings: count };
}

export async function getPreferences(identity: RequestIdentity): Promise<PreferencesRow | null> {
  if (!identity.userId && !identity.anonymousSessionId) return null;
  const supabase = getSupabaseClient();
  const query = supabase.from("user_preferences").select("*");
  const { data } = identity.userId
    ? await query.eq("user_id", identity.userId).maybeSingle()
    : await query.eq("anonymous_session_id", identity.anonymousSessionId!).maybeSingle();

  return (data as PreferencesRow | null) ?? null;
}

export async function updatePreferences(
  identity: RequestIdentity,
  patch: Partial<{
    defaultLanguage: string;
    translationEnabled: boolean;
    translationTargetLanguage: string | null;
    theme: "light" | "dark" | "system";
    retentionDays: number;
  }>,
): Promise<PreferencesRow> {
  if (!identity.userId && !identity.anonymousSessionId) {
    throw new NotFoundError("No active user or anonymous session found for preferences.");
  }

  const supabase = getSupabaseClient();
  const existing = await getPreferences(identity);
  const payload = {
    id: existing?.id ?? randomUUID(),
    user_id: identity.userId,
    anonymous_session_id: identity.userId ? null : identity.anonymousSessionId,
    default_language: patch.defaultLanguage ?? existing?.default_language ?? "en",
    translation_enabled: patch.translationEnabled ?? existing?.translation_enabled ?? false,
    translation_target_language:
      patch.translationTargetLanguage !== undefined
        ? patch.translationTargetLanguage
        : (existing?.translation_target_language ?? null),
    theme: patch.theme ?? existing?.theme ?? "system",
    retention_days: patch.retentionDays ?? existing?.retention_days ?? 90,
    updated_at: new Date().toISOString(),
  };

  const { data, error } = await supabase
    .from("user_preferences")
    .upsert(payload, {
      onConflict: identity.userId ? "user_id" : "anonymous_session_id",
    })
    .select("*")
    .single();

  if (error || !data) {
    throw new DatabaseError(`Failed to save user preferences: ${error?.message ?? "No row"}`);
  }

  return data as PreferencesRow;
}
