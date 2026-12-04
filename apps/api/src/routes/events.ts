import { Router } from 'express';
import { prisma } from '@cwy/db';
import { logger } from '@cwy/config';
import type { SseMessage } from '@cwy/config/contracts';
import { subscribeExamEvents } from '@cwy/utilities';
import { requireAuth, requireTenantContext } from '../middleware/tenant';
import { asyncHandler } from '../lib/asyncHandler';
import { param } from '../lib/params';
import { fail } from '../lib/envelope';

export const eventsRouter: Router = Router();
eventsRouter.use(requireAuth, requireTenantContext);

const HEARTBEAT_MS = 15_000;

interface Client {
  studentPaperId: string;
  write: (chunk: string) => void;
}

const clients = new Set<Client>();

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

export function closeEventRelay(): void {
  unsubscribe?.();
  unsubscribe = null;
  clients.clear();
}

eventsRouter.get(
  '/student-papers/:spId',
  asyncHandler(async (req, res) => {
    const spId = param(req, 'spId');
    const user = req.user!;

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
      'X-Accel-Buffering': 'no',
    });
    res.flushHeaders();

    const client: Client = { studentPaperId: spId, write: (chunk) => res.write(chunk) };
    clients.add(client);

    res.write(': connected\n\n');

    const heartbeat = setInterval(() => res.write(': ping\n\n'), HEARTBEAT_MS);

    req.on('close', () => {
      clearInterval(heartbeat);
      clients.delete(client);
    });
  }),
);
