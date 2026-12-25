// Stop request of the Windows starter (ADR 0007). Exists only when the starter set a token, answers only to this PC
// itself and only with that token; the same-site check of every write still applies (app.ts).
import { timingSafeEqual } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { isLocalDirect } from './security.ts';

export type Control = { token: string; stop: () => void };
export const CONTROL_ROUTE = '/api/control/stop';

export function registerControlRoute(app: FastifyInstance, control: Control | undefined): void {
  if (!control || control.token.length < 32) return;
  const expected = Buffer.from(control.token);
  app.post(CONTROL_ROUTE, async (req, reply) => {
    const given = Buffer.from(String(req.headers['x-lernpilot-control'] ?? ''));
    const ok = given.length === expected.length && timingSafeEqual(given, expected);
    if (!ok || !isLocalDirect(req)) return reply.code(403).send({ error: 'Nicht erlaubt' });
    setImmediate(control.stop);
    return reply.code(202).send({ ok: true });
  });
}
