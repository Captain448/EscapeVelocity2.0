import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { ConfigurationError } from "../errors";

let cachedClient: SupabaseClient | null = null;
let overrideClient: SupabaseClient | null = null;

const DEFAULT_SUPABASE_TIMEOUT_MS = 8000;

function getSupabaseTimeoutMs(): number {
  const raw = process.env.SUPABASE_REQUEST_TIMEOUT_MS;
  if (!raw) return DEFAULT_SUPABASE_TIMEOUT_MS;
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : DEFAULT_SUPABASE_TIMEOUT_MS;
}

/**
 * Wraps global fetch with an AbortController timeout so Supabase network stalls
 * never block the WebSocket audio loop or HTTP handlers indefinitely.
 */
function createTimeoutFetch(timeoutMs: number): typeof fetch {
  return async (input, init) => {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

    if (init?.signal) {
      if (init.signal.aborted) {
        controller.abort();
      } else {
        init.signal.addEventListener("abort", () => controller.abort(), { once: true });
      }
    }

    try {
      return await fetch(input, {
        ...init,
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timeoutId);
    }
  };
}

/**
 * Returns the backend-only Supabase client authenticated with SUPABASE_SERVICE_ROLE_KEY.
 * Never expose this client or its credentials to the frontend.
 */
export function getSupabaseClient(): SupabaseClient {
  if (overrideClient) {
    return overrideClient;
  }

  if (cachedClient) {
    return cachedClient;
  }

  const supabaseUrl = process.env.SUPABASE_URL?.trim();
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();

  if (!supabaseUrl || !serviceRoleKey) {
    throw new ConfigurationError(
      "Missing Supabase backend credentials. Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY."
    );
  }

  cachedClient = createClient(supabaseUrl, serviceRoleKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
    global: {
      fetch: createTimeoutFetch(getSupabaseTimeoutMs()),
    },
  });

  return cachedClient;
}

/**
 * Allows tests to inject a mock or custom SupabaseClient without touching environment state.
 */
export function setSupabaseClientForTesting(client: SupabaseClient | null): void {
  overrideClient = client;
}

export function resetSupabaseClientCache(): void {
  cachedClient = null;
  overrideClient = null;
}
