import type { FastifyReply, FastifyRequest } from 'fastify';
import { ZodError } from 'zod';

/** An error whose message is safe to show to the client. */
export class HttpError extends Error {
  constructor(
    readonly statusCode: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

export function handleError(error: unknown, request: FastifyRequest, reply: FastifyReply) {
  if (error instanceof ZodError) {
    const issues = error.issues.map(({ path, message }) => ({ path: path.join('.'), message }));
    return reply
      .code(400)
      .send({ error: { code: 'invalid_request', message: 'The request is not valid', issues } });
  }

  if (isClientError(error)) {
    const { statusCode, code, message } = error;
    return reply.code(statusCode).send({ error: { code: code.toLowerCase(), message } });
  }

  request.log.error({ err: error }, 'request failed');
  return reply
    .code(500)
    .send({ error: { code: 'internal_error', message: 'Something went wrong' } });
}

/** Matches HttpError and Fastify's own errors, such as malformed JSON or a body that is too big. */
function isClientError(error: unknown): error is Error & { statusCode: number; code: string } {
  return (
    error instanceof Error &&
    'statusCode' in error &&
    typeof error.statusCode === 'number' &&
    error.statusCode >= 400 &&
    error.statusCode < 500 &&
    'code' in error &&
    typeof error.code === 'string'
  );
}
