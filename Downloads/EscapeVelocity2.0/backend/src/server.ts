import http from "node:http";
import { createApp } from "./app";
import { loadConfig } from "./config/env";
import type { MeetingPersistenceService } from "./meetings/meeting-service.interface";
import { SupabaseMeetingService } from "./meetings/supabase-meeting.service";
import { detectPotentialTasksFromSegment } from "./tasks";
import { translateSegments } from "./translation/translationService";
import {
  DeepgramTranscriptionProvider,
  type TranscriptionProvider,
} from "./transcription/deepgram.service";
import { logger } from "./utils/logger";
import { attachWebSocketServer } from "./websocket/ws-server";

export interface StartServerOptions {
  meetingService?: MeetingPersistenceService;
  transcriptionProvider?: TranscriptionProvider;
  port?: number;
  host?: string;
}

export function startServer(options: StartServerOptions = {}): {
  server: http.Server;
  close: () => Promise<void>;
} {
  const config = loadConfig();
  const meetingService = options.meetingService ?? new SupabaseMeetingService();

  const transcriptionProvider =
    options.transcriptionProvider ??
    new DeepgramTranscriptionProvider({
      apiKey: config.deepgramApiKey,
      model: config.deepgramModel,
      language: config.deepgramLanguage,
    });

  const app = createApp({
    corsOrigins: config.corsOrigins,
    configured: {
      deepgram: config.deepgramApiKey.length > 0,
      supabase: config.supabaseConfigured,
      gemini: config.geminiConfigured,
    },
  });

  const server = http.createServer(app);

  const wss = attachWebSocketServer({
    server,
    meetingService,
    transcriptionProvider,
    lifecycleOptions: {
      deepgramConnectTimeoutMs: config.deepgramConnectTimeoutMs,
      finalizationTimeoutMs: config.finalizationTimeoutMs,
      maxRecordingDurationMs: config.maxRecordingDurationMs,
    },
    heartbeatIntervalMs: config.wsHeartbeatIntervalMs,
    onFinalSegmentHook: async (segment, emit, audioMeta) => {
      try {
        const detected = await detectPotentialTasksFromSegment(segment);
        for (const task of detected) {
          emit({
            type: "meeting.action_detected",
            meetingId: segment.meetingId,
            payload: { action: task },
          });
        }
      } catch (err) {
        logger.warn("Live action detection skipped", {
          meetingId: segment.meetingId,
          error: err instanceof Error ? err.message : String(err),
        });
      }

      const targetLang = audioMeta?.translationTargetLanguage?.trim();
      if (targetLang) {
        try {
          const translations = await translateSegments({
            meetingId: segment.meetingId,
            segments: [segment],
            sourceLanguage: audioMeta?.language || "en",
            targetLanguage: targetLang,
          });
          if (translations.length > 0) {
            emit({
              type: "transcript.translated",
              meetingId: segment.meetingId,
              payload: { translation: translations[translations.length - 1] },
            });
          }
        } catch (err) {
          logger.warn("Live segment translation skipped", {
            meetingId: segment.meetingId,
            error: err instanceof Error ? err.message : String(err),
          });
        }
      }
    },
  });

  const port = options.port ?? config.port;
  const host = options.host ?? config.host;

  server.listen(port, host, () => {
    logger.info("Vinxa integrated backend listening", {
      host,
      port,
      nodeEnv: config.nodeEnv,
      corsOrigins: config.corsOrigins,
      deepgramConfigured: config.deepgramApiKey.length > 0,
      supabaseConfigured: config.supabaseConfigured,
      geminiConfigured: config.geminiConfigured,
    });
  });

  const close = () =>
    new Promise<void>((resolve) => {
      wss.close(() => {
        server.close(() => resolve());
      });
    });

  if (require.main === module) {
    const shutdown = (signal: string) => {
      logger.info("Shutting down Vinxa backend server", { signal });
      void close().then(() => process.exit(0));
    };

    process.on("SIGINT", () => shutdown("SIGINT"));
    process.on("SIGTERM", () => shutdown("SIGTERM"));
  }

  return { server, close };
}

if (require.main === module) {
  startServer();
}
