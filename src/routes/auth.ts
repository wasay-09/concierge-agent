import type { FastifyReply, FastifyRequest } from 'fastify';
import type { AppConfig } from '../config.js';

/**
 * Bearer-token guard for write and admin routes.
 *
 * When `ADMIN_TOKEN` is unset the guard is a no-op so a fresh clone is
 * immediately usable; DEPLOY.md makes setting it a required production step.
 */
export function requireAdmin(
  request: FastifyRequest,
  reply: FastifyReply,
  config: AppConfig,
): boolean {
  if (!config.adminToken) return true;

  const header = request.headers.authorization;
  const supplied = header?.startsWith('Bearer ') ? header.slice(7).trim() : undefined;

  if (!supplied || supplied !== config.adminToken) {
    reply.code(401).send({ error: 'unauthorized' });
    return false;
  }
  return true;
}
