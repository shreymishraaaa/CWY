import { Router } from 'express';
import { prisma } from '@cwy/db';
import { logger } from '@cwy/config';
import type { SseMessage } from '@cwy/config/contracts';
import { subscribeExamEvents } from '@cwy/utilities';
import { requireAuth, requireTenantContext } from '../middleware/tenant';
import { asyncHandler } from '../lib/asyncHandler';
import { param } from '../lib/params';
import { fail } from '../lib/envelope';

/**
 * Authenticated Server-Sent Events, replacing Socket.IO.
 *
 * Why SSE: the live channel only ever pushed two server→client events and never
 * carried client→server traffic, so a bidirectional socket was buying nothing.
 * SSE is plain HTTP, so it inherits the cookie session and needs no separate
 * handshake auth path.
 *
 * The fan-out matters more than the transport. The old Socket.IO server ran
 * without a Redis adapter, so events emitted from the worker process never
 * reached clients connected to an API process — grading progress only ever
 * arrived because the client was also polling. Here the worker publishes to Redis,
 * ONE subscriber per API process relays into memory, and every open response for
 * that paper gets the event.
 *
 * Clients that cannot hold a connection fall back to bounded polling of
 * `GET /jobs/:jobId`, which reads the same authoritative status from PostgreSQL.
 */
export const eventsRouter: Router = Router();
eventsRouter.use(requireAuth, requireTenantContext);

/** Comment frames keep intermediaries from closing an idle connection. */
const HEARTBEAT_MS = 15_000;

interface Client {
  studentPaperId: string;
  write: (chunk: string) => void;
}

const clients = new Set<Client>();

/**
 * One process-wide subscriber, started on first use.
 *
 * Opening one per request would be a connection leak, and Redis puts a
 * subscribed connection into a mode where it cannot serve normal commands.
 */
let unsubscribe: (() => void) | null = null;

function ensureSubscribed(): void {
  if (unsubscribe) return;
  unsubscribe = subscribeExamEvents((message: SseMessage) => {
    for (const client of clients) {
      if (client.studentPaperId !== message.studentPaperId) continue;
      client.write(`event: ${message.event}\ndata: ${JSON.stringify(message.payload)}\n\n`);
    }
  });
  logger.info('SSE relay subscribed');
}

/** Close the relay. For graceful shutdown. */
export function closeEventRelay(): void {
  unsubscribe?.();
  unsubscribe = null;
  clients.clear();
}

/** GET /api/v1/events/student-papers/:spId */
eventsRouter.get(
  '/student-papers/:spId',
  asyncHandler(async (req, res) => {
    const spId = param(req, 'spId');
    const user = req.user!;

    // Ownership: a student may only stream their own session. The tenant is part
    // of the lookup, so a session id from another workspace is not found at all.
    //
    // The old check ended `|| user.role === 'ADMIN'`, which let any admin
    // subscribe to any student's live grading stream anywhere on the platform.
    // There is no such role now, and an SSE stream is not a surface that needs
    // a support override — a platform operator investigating a stuck job reads
    // the Job row.
    const session = await prisma.studentPaper.findFirst({
      where: { id: spId, tenantId: req.tenant!.id },
      select: { studentId: true },
    });
    if (!session || session.studentId !== user.id) {
      fail(res, 404, 'Session not found.');
      return;
    }

    ensureSubscribed();

    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      // Defeats nginx response buffering, which otherwise holds events until the
      // buffer fills and makes the stream look broken.
      'X-Accel-Buffering': 'no',
    });
    res.flushHeaders();

    const client: Client = { studentPaperId: spId, write: (chunk) => res.write(chunk) };
    clients.add(client);

    // An initial comment opens the stream immediately, so the client's `onopen`
    // fires without waiting for the first real event.
    res.write(': connected\n\n');

    const heartbeat = setInterval(() => res.write(': ping\n\n'), HEARTBEAT_MS);

    req.on('close', () => {
      clearInterval(heartbeat);
      clients.delete(client);
    });
  }),
);
