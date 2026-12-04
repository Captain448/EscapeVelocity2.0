import { Router, type NextFunction, type Request, type Response } from "express";
import type {
  CreateMeetingRequest,
  CreateMeetingResponse,
  MeetingPlatform,
} from "../../../shared/contracts/meeting";
import { generateAndSaveNotes } from "../ai";
import { resolveRequestIdentity } from "../auth/authService";
import {
  createMeeting,
  deleteMeeting,
  getFinalTranscript,
  getMeetingById,
  listMeetings,
  updateMeetingMetadata,
  validateUuid,
} from "../database";
import { NotFoundError } from "../errors";
import { buildShareUrl, getMeetingForShare, revokeMeetingShareLink } from "../sharing";

function asyncHandler(
  fn: (req: Request, res: Response, next: NextFunction) => Promise<void>
) {
  return (req: Request, res: Response, next: NextFunction): void => {
    void fn(req, res, next).catch(next);
  };
}

export function createMeetingsRouter(): Router {
  const router = Router();

  // GET /api/meetings (list meetings with optional search, platform, date filters)
  router.get(
    "/",
    asyncHandler(async (req, res) => {
      const search = typeof req.query.search === "string" ? req.query.search : undefined;
      const platform =
        typeof req.query.platform === "string" && req.query.platform.trim()
          ? (req.query.platform.trim() as MeetingPlatform)
          : undefined;
      const dateFrom = typeof req.query.dateFrom === "string" ? req.query.dateFrom : undefined;
      const dateTo = typeof req.query.dateTo === "string" ? req.query.dateTo : undefined;
      const identity = await resolveRequestIdentity(req);
      const userId =
        identity.userId ?? (typeof req.query.userId === "string" ? req.query.userId : undefined);
      const anonymousSessionId =
        identity.anonymousSessionId ??
        (typeof req.query.anonymousSessionId === "string"
          ? req.query.anonymousSessionId
          : undefined);

      const records = await listMeetings({
        search,
        platform,
        dateFrom,
        dateTo,
        userId,
        anonymousSessionId,
      });

      const meetings = records.map((m) => ({
        meetingId: m.meetingId,
        title: m.title,
        status: m.status,
        platform: m.platform,
        sourceMode: m.sourceMode,
        language: m.language,
        createdAt: m.createdAt,
        endedAt: m.endedAt,
        durationSeconds: m.durationSeconds,
        shareUrl: m.shareToken && !m.shareRevokedAt ? buildShareUrl(m.shareToken) : null,
        summaryPreview: m.notes?.summary ?? null,
        decisionCount: m.notes?.decisions.length ?? 0,
        actionItemCount: m.notes?.actionItems.length ?? 0,
      }));

      res.status(200).json({ meetings });
    })
  );

  // POST /api/meetings
  router.post(
    "/",
    asyncHandler(async (req, res) => {
      const body = (req.body ?? {}) as CreateMeetingRequest & {
        userId?: string | null;
        workspaceId?: string | null;
        anonymousSessionId?: string | null;
      };
      const identity = await resolveRequestIdentity(req);
      const created = await createMeeting({
        title: body.title,
        platform: body.platform,
        sourceMode: body.sourceMode,
        language: body.language,
        translationTargetLanguage: body.translationTargetLanguage,
        userId: body.userId ?? identity.userId ?? null,
        workspaceId: body.workspaceId ?? null,
        anonymousSessionId: body.anonymousSessionId ?? identity.anonymousSessionId ?? null,
      });
      const response: CreateMeetingResponse = {
        meetingId: created.meetingId,
        title: created.title,
        status: "created",
        ...(body.platform ? { platform: body.platform } : {}),
        ...(body.sourceMode ? { sourceMode: body.sourceMode } : {}),
        ...(body.language ? { language: body.language } : {}),
      };
      res.status(201).json(response);
    })
  );

  // GET /api/meetings/:meetingId
  router.get(
    "/:meetingId",
    asyncHandler(async (req, res) => {
      const meetingId = validateUuid(req.params.meetingId, "meetingId");
      const meeting = await getMeetingById(meetingId);
      if (!meeting) {
        throw new NotFoundError(`Meeting ${meetingId} not found.`);
      }

      const activeShareUrl =
        meeting.shareToken && !meeting.shareRevokedAt ? buildShareUrl(meeting.shareToken) : null;

      res.status(200).json({
        meetingId: meeting.meetingId,
        title: meeting.title,
        status: meeting.status,
        platform: meeting.platform,
        sourceMode: meeting.sourceMode,
        language: meeting.language,
        translationTargetLanguage: meeting.translationTargetLanguage,
        createdAt: meeting.createdAt,
        endedAt: meeting.endedAt,
        duration: meeting.durationSeconds,
        durationSeconds: meeting.durationSeconds,
        shareUrl: activeShareUrl,
      });
    })
  );

  // PATCH /api/meetings/:meetingId
  router.patch(
    "/:meetingId",
    asyncHandler(async (req, res) => {
      const meetingId = validateUuid(req.params.meetingId, "meetingId");
      const body = (req.body ?? {}) as Record<string, unknown>;
      const updated = await updateMeetingMetadata(meetingId, {
        ...(typeof body.title === "string" ? { title: body.title } : {}),
        ...(typeof body.language === "string" ? { language: body.language } : {}),
        ...(body.translationTargetLanguage === null ||
        typeof body.translationTargetLanguage === "string"
          ? { translationTargetLanguage: body.translationTargetLanguage }
          : {}),
      });
      res.status(200).json({
        meetingId: updated.meetingId,
        title: updated.title,
        status: updated.status,
        platform: updated.platform,
        sourceMode: updated.sourceMode,
        language: updated.language,
        translationTargetLanguage: updated.translationTargetLanguage,
      });
    })
  );

  // DELETE /api/meetings/:meetingId
  router.delete(
    "/:meetingId",
    asyncHandler(async (req, res) => {
      const meetingId = validateUuid(req.params.meetingId, "meetingId");
      await deleteMeeting(meetingId);
      res.status(200).json({ meetingId, deleted: true });
    })
  );

  // GET /api/meetings/:meetingId/transcript
  router.get(
    "/:meetingId/transcript",
    asyncHandler(async (req, res) => {
      const meetingId = validateUuid(req.params.meetingId, "meetingId");
      const { segments, speakers } = await getFinalTranscript(meetingId);

      res.status(200).json({
        meetingId,
        segments,
        speakers,
      });
    })
  );

  // GET /api/meetings/:meetingId/notes
  router.get(
    "/:meetingId/notes",
    asyncHandler(async (req, res) => {
      const meetingId = validateUuid(req.params.meetingId, "meetingId");
      const meeting = await getMeetingById(meetingId);
      if (!meeting) {
        throw new NotFoundError(`Meeting ${meetingId} not found.`);
      }

      const activeShareUrl =
        meeting.shareToken && !meeting.shareRevokedAt ? buildShareUrl(meeting.shareToken) : null;

      res.status(200).json({
        meetingId: meeting.meetingId,
        status: meeting.status,
        notes: meeting.notes ?? null,
        shareUrl: activeShareUrl,
      });
    })
  );

  // POST /api/meetings/:meetingId/notes/retry
  router.post(
    "/:meetingId/notes/retry",
    asyncHandler(async (req, res) => {
      const meetingId = validateUuid(req.params.meetingId, "meetingId");
      const { notes, shareUrl } = await generateAndSaveNotes(meetingId);

      res.status(200).json({
        meetingId,
        status: "completed",
        notes,
        shareUrl,
      });
    })
  );

  // POST /api/meetings/:meetingId/share/revoke
  router.post(
    "/:meetingId/share/revoke",
    asyncHandler(async (req, res) => {
      const meetingId = validateUuid(req.params.meetingId, "meetingId");
      await revokeMeetingShareLink(meetingId);

      res.status(200).json({
        meetingId,
        revoked: true,
      });
    })
  );

  return router;
}

export function createShareRouter(): Router {
  const router = Router();

  // GET /api/share/:token (read-only public endpoint)
  router.get(
    "/:token",
    asyncHandler(async (req, res) => {
      const rawToken = Array.isArray(req.params.token) ? req.params.token[0] : req.params.token;
      const payload = await getMeetingForShare(rawToken ?? "");
      if (!payload) {
        throw new NotFoundError("Shared meeting not found or link has expired.");
      }

      res.status(200).json(payload);
    })
  );

  return router;
}
