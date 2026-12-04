import { Router, type NextFunction, type Request, type Response } from "express";
import type {
  DashboardOverview,
  EmailTone,
  TaskStatus,
  TrackedDecisionStatus,
} from "../../../shared/contracts/voxora";
import { askMeetingQuestion, getMeetingChatHistory } from "../ai/askMeetingService";
import {
  claimAnonymousSession,
  createAnonymousSession,
  getPreferences,
  loginUser,
  registerUser,
  resolveRequestIdentity,
  updatePreferences,
} from "../auth/authService";
import { getFinalTranscript, getMeetingById, listMeetings, validateUuid } from "../database";
import {
  generateFollowUpEmail,
  listFollowUpEmails,
  updateFollowUpEmail,
} from "../email/emailService";
import { NotFoundError, ValidationError } from "../errors";
import {
  formatTasksCsv,
  formatTasksIcs,
  formatTranscriptTxt,
  generateBriefPdf,
  generateMeetingSummaryPdf,
  generateQrCodeDataUrl,
  generateQrCodePngBuffer,
  generateTranscriptPdf,
} from "../exports/exportService";
import { generateMeetingBrief, listMeetingBriefs, queryMeetingMemory } from "../memory/memoryService";
import { buildShareUrl } from "../sharing";
import {
  createDecision,
  createTask,
  listDecisions,
  listTasks,
  updateDecision,
  updateTask,
} from "../tasks";
import { getMeetingTranslations, translateMeetingTranscript } from "../translation/translationService";
import { createRateLimiter } from "./rateLimit";

function asyncHandler(
  fn: (req: Request, res: Response, next: NextFunction) => Promise<void>,
) {
  return (req: Request, res: Response, next: NextFunction): void => {
    void fn(req, res, next).catch(next);
  };
}

export function createVoxoraRouter(): Router {
  const router = Router();

  const authLimiter = createRateLimiter({
    windowMs: 60_000,
    maxRequests: 40,
    keyPrefix: "auth",
  });
  const aiLimiter = createRateLimiter({
    windowMs: 60_000,
    maxRequests: 30,
    keyPrefix: "ai",
  });

  // --- Dashboard Overview ---
  router.get(
    "/dashboard/overview",
    asyncHandler(async (req, res) => {
      const identity = await resolveRequestIdentity(req);
      const [meetings, tasks, decisions] = await Promise.all([
        listMeetings({
          userId: identity.userId,
          anonymousSessionId: identity.anonymousSessionId,
        }),
        listTasks({
          userId: identity.userId,
          anonymousSessionId: identity.anonymousSessionId,
        }),
        listDecisions({
          userId: identity.userId,
          anonymousSessionId: identity.anonymousSessionId,
        }),
      ]);

      const overview: DashboardOverview = {
        totalMeetings: meetings.length,
        totalDurationSeconds: meetings.reduce(
          (acc, m) => acc + (m.durationSeconds ?? 0),
          0,
        ),
        pendingActionItems: tasks.filter(
          (t) => t.status === "pending" || t.status === "in_progress",
        ).length,
        completedActionItems: tasks.filter((t) => t.status === "completed").length,
        totalDecisions: decisions.length,
        confirmedDecisions: decisions.filter((d) => d.status === "confirmed").length,
      };

      res.status(200).json(overview);
    }),
  );

  // --- Auth & Anonymous Quick Mode ---
  router.post(
    "/auth/anonymous",
    authLimiter,
    asyncHandler(async (_req, res) => {
      const created = await createAnonymousSession();
      res.status(201).json(created);
    }),
  );

  router.post(
    "/auth/register",
    authLimiter,
    asyncHandler(async (req, res) => {
      const body = (req.body ?? {}) as {
        email: string;
        password: string;
        fullName?: string;
        anonymousSessionId?: string;
      };
      const result = await registerUser(body);
      let claimedMeetings = 0;
      if (body.anonymousSessionId) {
        const claimed = await claimAnonymousSession({
          anonymousSessionId: body.anonymousSessionId,
          userId: result.user.id,
        });
        claimedMeetings = claimed.claimedMeetings;
      }
      res.status(201).json({ ...result, claimedMeetings });
    }),
  );

  router.post(
    "/auth/login",
    authLimiter,
    asyncHandler(async (req, res) => {
      const body = (req.body ?? {}) as {
        email: string;
        password: string;
        anonymousSessionId?: string;
      };
      const result = await loginUser(body);
      let claimedMeetings = 0;
      if (body.anonymousSessionId) {
        const claimed = await claimAnonymousSession({
          anonymousSessionId: body.anonymousSessionId,
          userId: result.user.id,
        });
        claimedMeetings = claimed.claimedMeetings;
      }
      res.status(200).json({ ...result, claimedMeetings });
    }),
  );

  router.post(
    "/auth/claim",
    authLimiter,
    asyncHandler(async (req, res) => {
      const identity = await resolveRequestIdentity(req);
      if (!identity.userId) {
        throw new ValidationError("Sign in first to claim an anonymous session.");
      }
      const body = (req.body ?? {}) as { anonymousSessionId: string };
      const claimed = await claimAnonymousSession({
        anonymousSessionId: body.anonymousSessionId,
        userId: identity.userId,
      });
      res.status(200).json(claimed);
    }),
  );

  router.get(
    "/auth/preferences",
    asyncHandler(async (req, res) => {
      const identity = await resolveRequestIdentity(req);
      const preferences = await getPreferences(identity);
      res.status(200).json({ preferences });
    }),
  );

  router.put(
    "/auth/preferences",
    asyncHandler(async (req, res) => {
      const identity = await resolveRequestIdentity(req);
      const preferences = await updatePreferences(identity, req.body ?? {});
      res.status(200).json({ preferences });
    }),
  );

  // --- Tasks ---
  router.get(
    "/tasks",
    asyncHandler(async (req, res) => {
      const identity = await resolveRequestIdentity(req);
      const meetingId = typeof req.query.meetingId === "string" ? req.query.meetingId : undefined;
      const status = typeof req.query.status === "string" ? (req.query.status as TaskStatus) : undefined;
      const tasks = await listTasks({
        meetingId,
        status,
        userId: identity.userId,
        anonymousSessionId: identity.anonymousSessionId,
      });
      res.status(200).json({ tasks });
    }),
  );

  router.post(
    "/tasks",
    asyncHandler(async (req, res) => {
      const task = await createTask(req.body ?? {});
      res.status(201).json({ task });
    }),
  );

  router.patch(
    "/tasks/:taskId",
    asyncHandler(async (req, res) => {
      const task = await updateTask(String(req.params.taskId ?? ""), req.body ?? {});
      res.status(200).json({ task });
    }),
  );

  router.get(
    "/tasks/export.csv",
    asyncHandler(async (req, res) => {
      const identity = await resolveRequestIdentity(req);
      const tasks = await listTasks({
        userId: identity.userId,
        anonymousSessionId: identity.anonymousSessionId,
      });
      res.setHeader("Content-Type", "text/csv; charset=utf-8");
      res.setHeader("Content-Disposition", 'attachment; filename="voxora-tasks.csv"');
      res.status(200).send(formatTasksCsv(tasks));
    }),
  );

  router.get(
    "/tasks/export.ics",
    asyncHandler(async (req, res) => {
      const identity = await resolveRequestIdentity(req);
      const tasks = await listTasks({
        userId: identity.userId,
        anonymousSessionId: identity.anonymousSessionId,
      });
      const { ics } = formatTasksIcs(tasks);
      res.setHeader("Content-Type", "text/calendar; charset=utf-8");
      res.setHeader("Content-Disposition", 'attachment; filename="voxora-tasks.ics"');
      res.status(200).send(ics);
    }),
  );

  // --- Decisions ---
  router.get(
    "/decisions",
    asyncHandler(async (req, res) => {
      const identity = await resolveRequestIdentity(req);
      const meetingId = typeof req.query.meetingId === "string" ? req.query.meetingId : undefined;
      const status =
        typeof req.query.status === "string"
          ? (req.query.status as TrackedDecisionStatus)
          : undefined;
      const decisions = await listDecisions({
        meetingId,
        status,
        userId: identity.userId,
        anonymousSessionId: identity.anonymousSessionId,
      });
      res.status(200).json({ decisions });
    }),
  );

  router.post(
    "/decisions",
    asyncHandler(async (req, res) => {
      const decision = await createDecision(req.body ?? {});
      res.status(201).json({ decision });
    }),
  );

  router.patch(
    "/decisions/:decisionId",
    asyncHandler(async (req, res) => {
      const decision = await updateDecision(String(req.params.decisionId ?? ""), req.body ?? {});
      res.status(200).json({ decision });
    }),
  );

  // --- Ask Your Meeting AI ---
  router.get(
    "/meetings/:meetingId/chat",
    asyncHandler(async (req, res) => {
      const messages = await getMeetingChatHistory(String(req.params.meetingId ?? ""));
      res.status(200).json({ messages });
    }),
  );

  router.post(
    "/meetings/:meetingId/ask",
    aiLimiter,
    asyncHandler(async (req, res) => {
      const body = (req.body ?? {}) as { question?: string };
      const result = await askMeetingQuestion(
        String(req.params.meetingId ?? ""),
        body.question ?? "",
      );
      res.status(200).json(result);
    }),
  );

  // --- Live / Post-Meeting Translation ---
  router.get(
    "/meetings/:meetingId/translations",
    asyncHandler(async (req, res) => {
      const targetLanguage =
        typeof req.query.targetLanguage === "string" ? req.query.targetLanguage : undefined;
      const translations = await getMeetingTranslations(
        String(req.params.meetingId ?? ""),
        targetLanguage,
      );
      res.status(200).json({ translations });
    }),
  );

  router.post(
    "/meetings/:meetingId/translate",
    aiLimiter,
    asyncHandler(async (req, res) => {
      const body = (req.body ?? {}) as { targetLanguage?: string };
      const translations = await translateMeetingTranscript(
        String(req.params.meetingId ?? ""),
        body.targetLanguage ?? "",
      );
      res.status(200).json({ translations });
    }),
  );

  // --- Smart Follow-Up Email ---
  router.get(
    "/meetings/:meetingId/emails",
    asyncHandler(async (req, res) => {
      const emails = await listFollowUpEmails(String(req.params.meetingId ?? ""));
      res.status(200).json({ emails });
    }),
  );

  router.post(
    "/meetings/:meetingId/email",
    aiLimiter,
    asyncHandler(async (req, res) => {
      const body = (req.body ?? {}) as { tone?: EmailTone };
      const email = await generateFollowUpEmail(
        String(req.params.meetingId ?? ""),
        body.tone ?? "professional",
      );
      res.status(201).json({ email });
    }),
  );

  router.patch(
    "/emails/:emailId",
    asyncHandler(async (req, res) => {
      const email = await updateFollowUpEmail(String(req.params.emailId ?? ""), req.body ?? {});
      res.status(200).json({ email });
    }),
  );

  router.get(
    "/emails/:emailId/export.txt",
    asyncHandler(async (req, res) => {
      const validId = validateUuid(req.params.emailId, "emailId");
      const meetingId = typeof req.query.meetingId === "string" ? req.query.meetingId : "";
      if (!meetingId) {
        throw new ValidationError("meetingId query parameter is required.");
      }
      const emails = await listFollowUpEmails(meetingId);
      const found = emails.find((e) => e.id === validId);
      if (!found) {
        throw new NotFoundError(`Email ${validId} not found.`);
      }
      const txt = `Subject: ${found.subject}\r\nTone: ${found.tone}\r\n\r\n${found.body}`;
      res.setHeader("Content-Type", "text/plain; charset=utf-8");
      res.setHeader("Content-Disposition", `attachment; filename="voxora-followup-${validId}.txt"`);
      res.status(200).send(txt);
    }),
  );

  // --- Cross-Meeting Memory & Briefs ---
  router.post(
    "/memory/query",
    aiLimiter,
    asyncHandler(async (req, res) => {
      const identity = await resolveRequestIdentity(req);
      const body = (req.body ?? {}) as { question?: string };
      const result = await queryMeetingMemory({
        question: body.question ?? "",
        userId: identity.userId,
        anonymousSessionId: identity.anonymousSessionId,
      });
      res.status(200).json(result);
    }),
  );

  router.get(
    "/briefs",
    asyncHandler(async (req, res) => {
      const identity = await resolveRequestIdentity(req);
      const briefs = await listMeetingBriefs({
        userId: identity.userId,
        anonymousSessionId: identity.anonymousSessionId,
      });
      res.status(200).json({ briefs });
    }),
  );

  router.post(
    "/briefs",
    aiLimiter,
    asyncHandler(async (req, res) => {
      const identity = await resolveRequestIdentity(req);
      const body = (req.body ?? {}) as { topic?: string; meetingId?: string };
      const brief = await generateMeetingBrief({
        topic: body.topic ?? "",
        meetingId: body.meetingId ?? null,
        userId: identity.userId,
        anonymousSessionId: identity.anonymousSessionId,
      });
      res.status(201).json({ brief });
    }),
  );

  router.get(
    "/briefs/:briefId/export.pdf",
    asyncHandler(async (req, res) => {
      const identity = await resolveRequestIdentity(req);
      const briefId = validateUuid(req.params.briefId, "briefId");
      const briefs = await listMeetingBriefs({
        userId: identity.userId,
        anonymousSessionId: identity.anonymousSessionId,
      });
      const found = briefs.find((b) => b.id === briefId);
      if (!found) {
        throw new NotFoundError(`Brief ${briefId} not found.`);
      }
      const pdf = await generateBriefPdf(found);
      res.setHeader("Content-Type", "application/pdf");
      res.setHeader("Content-Disposition", `attachment; filename="voxora-brief-${briefId}.pdf"`);
      res.status(200).send(pdf);
    }),
  );

  // --- QR Code & Meeting Exports ---
  router.get(
    "/meetings/:meetingId/qr",
    asyncHandler(async (req, res) => {
      const meetingId = validateUuid(req.params.meetingId, "meetingId");
      const meeting = await getMeetingById(meetingId);
      if (!meeting || !meeting.shareToken || meeting.shareRevokedAt) {
        throw new NotFoundError("No active share link exists for this meeting.");
      }
      const shareUrl = buildShareUrl(meeting.shareToken);
      const fullUrl = shareUrl.startsWith("http")
        ? shareUrl
        : `${process.env.PUBLIC_APP_URL?.trim() || "http://localhost:3000"}${shareUrl}`;

      if (req.query.format === "png") {
        const png = await generateQrCodePngBuffer(fullUrl);
        res.setHeader("Content-Type", "image/png");
        res.setHeader("Content-Disposition", `attachment; filename="voxora-qr-${meetingId}.png"`);
        res.status(200).send(png);
        return;
      }

      const qrDataUrl = await generateQrCodeDataUrl(fullUrl);
      res.status(200).json({ shareUrl: fullUrl, qrDataUrl });
    }),
  );

  router.get(
    "/meetings/:meetingId/export/summary.pdf",
    asyncHandler(async (req, res) => {
      const meetingId = validateUuid(req.params.meetingId, "meetingId");
      const meeting = await getMeetingById(meetingId);
      if (!meeting) throw new NotFoundError(`Meeting ${meetingId} not found.`);
      const pdf = await generateMeetingSummaryPdf(meeting);
      res.setHeader("Content-Type", "application/pdf");
      res.setHeader(
        "Content-Disposition",
        `attachment; filename="voxora-summary-${meetingId}.pdf"`,
      );
      res.status(200).send(pdf);
    }),
  );

  router.get(
    "/meetings/:meetingId/export/transcript.txt",
    asyncHandler(async (req, res) => {
      const meetingId = validateUuid(req.params.meetingId, "meetingId");
      const meeting = await getMeetingById(meetingId);
      if (!meeting) throw new NotFoundError(`Meeting ${meetingId} not found.`);
      const { segments, speakers } = await getFinalTranscript(meetingId);
      const txt = formatTranscriptTxt(meeting, segments, speakers);
      res.setHeader("Content-Type", "text/plain; charset=utf-8");
      res.setHeader(
        "Content-Disposition",
        `attachment; filename="voxora-transcript-${meetingId}.txt"`,
      );
      res.status(200).send(txt);
    }),
  );

  router.get(
    "/meetings/:meetingId/export/transcript.pdf",
    asyncHandler(async (req, res) => {
      const meetingId = validateUuid(req.params.meetingId, "meetingId");
      const meeting = await getMeetingById(meetingId);
      if (!meeting) throw new NotFoundError(`Meeting ${meetingId} not found.`);
      const { segments, speakers } = await getFinalTranscript(meetingId);
      const pdf = await generateTranscriptPdf(meeting, segments, speakers);
      res.setHeader("Content-Type", "application/pdf");
      res.setHeader(
        "Content-Disposition",
        `attachment; filename="voxora-transcript-${meetingId}.pdf"`,
      );
      res.status(200).send(pdf);
    }),
  );

  router.get(
    "/meetings/:meetingId/export/tasks.csv",
    asyncHandler(async (req, res) => {
      const meetingId = validateUuid(req.params.meetingId, "meetingId");
      const tasks = await listTasks({ meetingId });
      res.setHeader("Content-Type", "text/csv; charset=utf-8");
      res.setHeader("Content-Disposition", `attachment; filename="voxora-tasks-${meetingId}.csv"`);
      res.status(200).send(formatTasksCsv(tasks));
    }),
  );

  router.get(
    "/meetings/:meetingId/export/tasks.ics",
    asyncHandler(async (req, res) => {
      const meetingId = validateUuid(req.params.meetingId, "meetingId");
      const tasks = await listTasks({ meetingId });
      const { ics } = formatTasksIcs(tasks);
      res.setHeader("Content-Type", "text/calendar; charset=utf-8");
      res.setHeader("Content-Disposition", `attachment; filename="voxora-tasks-${meetingId}.ics"`);
      res.status(200).send(ics);
    }),
  );

  return router;
}
