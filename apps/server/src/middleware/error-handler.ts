import type { FastifyError, FastifyReply, FastifyRequest } from "fastify";
import { ZodError } from "zod";

export class AppError extends Error {
  public readonly statusCode: number;
  public readonly code: string;
  public readonly details?: Record<string, unknown>;
  public readonly extraPayload?: Record<string, unknown>;

  constructor(
    statusCode: number,
    code: string,
    message: string,
    details?: Record<string, unknown>,
    extraPayload?: Record<string, unknown>,
  ) {
    super(message);
    this.name = "AppError";
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
    this.extraPayload = extraPayload;
  }
}

export function formatErrorBody(
  code: string,
  message: string,
  requestId: string,
  details?: Record<string, unknown>,
  extraPayload?: Record<string, unknown>,
) {
  return {
    error: {
      code,
      message,
      ...(details ? { details } : {}),
      requestId,
    },
    ...(extraPayload ?? {}),
  };
}

export function errorHandler(
  error: FastifyError | AppError | ZodError | Error,
  request: FastifyRequest,
  reply: FastifyReply,
) {
  const requestId = request.id;

  if (error instanceof AppError) {
    return reply
      .status(error.statusCode)
      .send(
        formatErrorBody(error.code, error.message, requestId, error.details, error.extraPayload),
      );
  }

  if (error instanceof ZodError) {
    return reply.status(400).send(
      formatErrorBody("VALIDATION_ERROR", "Request validation failed.", requestId, {
        issues: error.issues.map((issue) => ({
          path: issue.path.join("."),
          message: issue.message,
        })),
      }),
    );
  }

  const fastifyErr = error as FastifyError & {
    validation?: unknown;
    statusCode?: number;
    code?: string;
  };

  if (fastifyErr.validation || fastifyErr.code === "FST_ERR_VALIDATION") {
    return reply.status(400).send(
      formatErrorBody("VALIDATION_ERROR", "Request validation failed.", requestId, {
        message: fastifyErr.message,
      }),
    );
  }

  if (fastifyErr.statusCode === 429) {
    return reply
      .status(429)
      .send(
        formatErrorBody("RATE_LIMITED", "Too many requests. Please try again later.", requestId),
      );
  }

  if (fastifyErr.statusCode && fastifyErr.statusCode >= 400 && fastifyErr.statusCode < 500) {
    return reply
      .status(fastifyErr.statusCode)
      .send(
        formatErrorBody(
          fastifyErr.code ?? "BAD_REQUEST",
          fastifyErr.message || "Bad request.",
          requestId,
        ),
      );
  }

  request.log.error({ err: error, requestId }, "Unhandled server error");
  return reply
    .status(500)
    .send(formatErrorBody("INTERNAL_ERROR", "An unexpected internal error occurred.", requestId));
}
