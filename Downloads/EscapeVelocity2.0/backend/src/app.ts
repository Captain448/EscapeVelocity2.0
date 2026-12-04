import cors from "cors";
import express, { type Express } from "express";
import { apiErrorHandler, createApiRouter } from "./routes";

export interface CreateAppOptions {
  corsOrigins?: string[];
  configured?: {
    deepgram: boolean;
    supabase: boolean;
    gemini: boolean;
  };
}

function resolveCorsOrigins(explicit?: string[]): string[] {
  if (explicit && explicit.length > 0) {
    return explicit;
  }
  const raw =
    process.env.CORS_ORIGINS ||
    process.env.CORS_ORIGIN ||
    process.env.FRONTEND_ORIGIN ||
    "http://localhost:3000";
  return raw
    .split(",")
    .map((o) => o.trim())
    .filter((o) => o.length > 0);
}

export function createApp(options: CreateAppOptions = {}): Express {
  const app = express();
  const allowedOrigins = resolveCorsOrigins(options.corsOrigins);
  const allowedOriginSet = new Set(allowedOrigins);
  const hasWildcard = allowedOriginSet.has("*");

  app.use(
    cors({
      origin(origin, callback) {
        if (
          !origin ||
          hasWildcard ||
          allowedOriginSet.has(origin) ||
          origin.startsWith("chrome-extension://")
        ) {
          callback(null, true);
          return;
        }
        callback(new Error(`Origin not allowed by CORS: ${origin}`));
      },
      // Never combine wildcard '*' with credentials: true
      credentials: !hasWildcard,
      methods: ["GET", "POST", "PATCH", "PUT", "DELETE", "OPTIONS"],
      allowedHeaders: [
        "Content-Type",
        "Authorization",
        "x-voxora-session-id",
        "x-voxora-session-token",
      ],
    }),
  );

  app.use(express.json({ limit: "1mb" }));

  app.get("/health", (_req, res) => {
    const configured = options.configured ?? {
      deepgram: Boolean(process.env.DEEPGRAM_API_KEY?.trim()),
      supabase: Boolean(
        process.env.SUPABASE_URL?.trim() &&
          process.env.SUPABASE_SERVICE_ROLE_KEY?.trim(),
      ),
      gemini: Boolean(process.env.GEMINI_API_KEY?.trim()),
    };

    res.status(200).json({
      status: "ok",
      service: "vinxa-backend",
      uptimeSeconds: Math.floor(process.uptime()),
      timestamp: new Date().toISOString(),
      configured,
    });
  });

  app.use("/api", createApiRouter());
  app.use(apiErrorHandler);

  return app;
}
