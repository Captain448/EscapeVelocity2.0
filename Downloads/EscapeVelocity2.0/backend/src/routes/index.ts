import { Router, type NextFunction, type Request, type Response } from "express";
import { AppError } from "../errors";
import { createMeetingsRouter, createShareRouter } from "./meetingsRoutes";
import { createVoxoraRouter } from "./voxoraRoutes";

export function createApiRouter(): Router {
  const router = Router();
  router.use("/meetings", createMeetingsRouter());
  router.use("/share", createShareRouter());
  router.use("/", createVoxoraRouter());
  return router;
}

export function apiErrorHandler(
  err: unknown,
  _req: Request,
  res: Response,
  _next: NextFunction
): void {
  if (err instanceof AppError) {
    res.status(err.statusCode).json({
      error: err.message,
      code: err.code,
    });
    return;
  }

  if (err instanceof SyntaxError && "body" in err) {
    res.status(400).json({
      error: "Malformed JSON request body.",
      code: "INVALID_JSON",
    });
    return;
  }

  const message = err instanceof Error ? err.message : "Internal server error";
  console.error(`[http] Unhandled API error: ${message}`);
  res.status(500).json({
    error: "Internal server error",
    code: "INTERNAL_ERROR",
  });
}

export { createMeetingsRouter, createShareRouter } from "./meetingsRoutes";
