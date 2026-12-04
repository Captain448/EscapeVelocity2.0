import type { Server as HttpServer } from "node:http";
import { WebSocket, WebSocketServer, type RawData } from "ws";
import type { TranscriptSegment } from "../../../shared/contracts/transcript";
import type { ServerEvent } from "../../../shared/contracts/websocket-events";
import type { MeetingPersistenceService } from "../meetings/meeting-service.interface";
import {
  RecordingSessionCoordinator,
  RecordingSessionRegistry,
  type SessionLifecycleOptions,
} from "../meetings/recording-session";
import type { TranscriptionProvider } from "../transcription/deepgram.service";
import { logger } from "../utils/logger";
import { parseAndValidateClientMessage } from "./message-validator";

export interface AttachWebSocketServerDeps {
  server: HttpServer;
  meetingService: MeetingPersistenceService;
  transcriptionProvider: TranscriptionProvider;
  lifecycleOptions: SessionLifecycleOptions;
  heartbeatIntervalMs?: number;
  registry?: RecordingSessionRegistry;
  onFinalSegmentHook?: (
    segment: TranscriptSegment,
    emit: (event: ServerEvent) => void,
    audioMeta: { language?: string; translationTargetLanguage?: string | null } | null,
  ) => Promise<void>;
}

interface HeartbeatSocket extends WebSocket {
  isAlive?: boolean;
}

function rawDataToBuffer(data: RawData): Buffer {
  if (Buffer.isBuffer(data)) {
    return data;
  }
  if (Array.isArray(data)) {
    return Buffer.concat(data);
  }
  return Buffer.from(data);
}

function sendJsonEvent(ws: WebSocket, event: ServerEvent): void {
  if (ws.readyState !== WebSocket.OPEN) {
    return;
  }
  ws.send(JSON.stringify(event));
}

export function attachWebSocketServer(deps: AttachWebSocketServerDeps): WebSocketServer {
  const wss = new WebSocketServer({
    server: deps.server,
    path: "/ws",
  });

  const registry = deps.registry ?? new RecordingSessionRegistry();
  const heartbeatIntervalMs = deps.heartbeatIntervalMs ?? 30_000;

  const heartbeatTimer = setInterval(() => {
    for (const client of wss.clients) {
      const socket = client as HeartbeatSocket;
      if (socket.isAlive === false) {
        logger.warn("Terminating unresponsive WebSocket client");
        socket.terminate();
        continue;
      }
      socket.isAlive = false;
      socket.ping();
    }
  }, heartbeatIntervalMs);
  heartbeatTimer.unref?.();

  wss.on("close", () => {
    clearInterval(heartbeatTimer);
  });

  wss.on("connection", (ws: HeartbeatSocket) => {
    ws.isAlive = true;

    const coordinator: RecordingSessionCoordinator = new RecordingSessionCoordinator({
      meetingService: deps.meetingService,
      transcriptionProvider: deps.transcriptionProvider,
      registry,
      options: deps.lifecycleOptions,
      emit: (event) => sendJsonEvent(ws, event),
      onFinalSegmentHook: deps.onFinalSegmentHook
        ? (segment, emit) => deps.onFinalSegmentHook!(segment, emit, coordinator.getAudioMeta())
        : undefined,
    });

    ws.on("pong", () => {
      ws.isAlive = true;
    });

    ws.on("message", (data: RawData, isBinary: boolean) => {
      if (isBinary) {
        coordinator.handleAudioChunk(rawDataToBuffer(data));
        return;
      }

      const rawText = rawDataToBuffer(data).toString("utf8");
      const validated = parseAndValidateClientMessage(rawText);

      if (!validated.ok) {
        const meetingId = coordinator.getMeetingId() || validated.meetingId;
        const recoverable = coordinator.getState() === "recording";
        sendJsonEvent(ws, {
          type: "meeting.error",
          meetingId,
          code: validated.code,
          message: validated.message,
          payload: {
            code: validated.code,
            message: validated.message,
            recoverable,
          },
        });
        return;
      }

      if (validated.message.type === "audio.start") {
        void coordinator.start(validated.message);
      } else if (validated.message.type === "audio.pause") {
        coordinator.pause(validated.message.meetingId);
      } else if (validated.message.type === "audio.resume") {
        coordinator.resume(validated.message.meetingId);
      } else {
        void coordinator.stop(validated.message.meetingId);
      }
    });

    ws.on("close", () => {
      void coordinator.handleDisconnect();
    });

    ws.on("error", (err) => {
      logger.error("WebSocket client socket error", {
        meetingId: coordinator.getMeetingId(),
        error: err.message,
      });
    });
  });

  return wss;
}
