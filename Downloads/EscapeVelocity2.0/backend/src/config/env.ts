import dotenv from "dotenv";

dotenv.config();

export interface AppConfig {
  port: number;
  host: string;
  nodeEnv: string;
  corsOrigins: string[];
  publicAppUrl: string;
  deepgramApiKey: string;
  deepgramModel: string;
  deepgramLanguage: string;
  deepgramConnectTimeoutMs: number;
  finalizationTimeoutMs: number;
  maxRecordingDurationMs: number;
  wsHeartbeatIntervalMs: number;
  supabaseConfigured: boolean;
  geminiConfigured: boolean;
}

function parsePositiveInt(value: string | undefined, fallback: number): number {
  if (!value) return fallback;
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function parseCorsOrigins(value: string | undefined): string[] {
  const raw = value && value.trim().length > 0 ? value : "http://localhost:3000";
  return raw
    .split(",")
    .map((origin) => origin.trim())
    .filter((origin) => origin.length > 0);
}

export function loadConfig(): AppConfig {
  const rawCors =
    process.env.CORS_ORIGINS ||
    process.env.CORS_ORIGIN ||
    process.env.FRONTEND_ORIGIN;

  return {
    port: parsePositiveInt(process.env.PORT, 4000),
    host: process.env.HOST?.trim() || "0.0.0.0",
    nodeEnv: process.env.NODE_ENV ?? "development",
    corsOrigins: parseCorsOrigins(rawCors),
    publicAppUrl: process.env.PUBLIC_APP_URL?.trim() || "http://localhost:3000",
    deepgramApiKey: process.env.DEEPGRAM_API_KEY?.trim() ?? "",
    deepgramModel: process.env.DEEPGRAM_MODEL?.trim() || "nova-2",
    deepgramLanguage: process.env.DEEPGRAM_LANGUAGE?.trim() || "en",
    deepgramConnectTimeoutMs: parsePositiveInt(
      process.env.DEEPGRAM_CONNECT_TIMEOUT_MS,
      10_000,
    ),
    finalizationTimeoutMs: parsePositiveInt(
      process.env.FINALIZATION_TIMEOUT_MS,
      8_000,
    ),
    maxRecordingDurationMs: parsePositiveInt(
      process.env.MAX_RECORDING_DURATION_MS,
      3_600_000,
    ),
    wsHeartbeatIntervalMs: parsePositiveInt(
      process.env.WS_HEARTBEAT_INTERVAL_MS,
      30_000,
    ),
    supabaseConfigured: Boolean(
      process.env.SUPABASE_URL?.trim() &&
        process.env.SUPABASE_SERVICE_ROLE_KEY?.trim(),
    ),
    geminiConfigured: Boolean(process.env.GEMINI_API_KEY?.trim()),
  };
}
