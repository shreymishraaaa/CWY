import express, { type RequestHandler } from 'express';
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  upload: vi.fn(),
  deleteUpload: vi.fn(),
  paper: vi.fn(),
  withdraw: vi.fn(),
  withdrawOne: vi.fn(),
  room: vi.fn(),
}));
vi.mock('@cwy/db', () => {
  const tx = {
    customPaper: { deleteMany: mocks.deleteUpload },
    paper: { updateMany: mocks.withdraw },
  };
  return {
    prisma: {
      customPaper: { findFirst: mocks.upload },
      paper: { findFirst: mocks.paper, update: mocks.withdrawOne },
      classroom: { findFirst: mocks.room },
      $transaction: (run: (t: typeof tx) => unknown) => run(tx),
    },
  };
});
vi.mock('@cwy/config', () => ({ logger: { info: vi.fn() } }));
vi.mock('@cwy/core', () => ({ ARCHIVED_CLASS: 'Archived classrooms are read-only.' }));
vi.mock('../middleware/tenant', () => ({
  requireCapability: () => (_req: unknown, _res: unknown, next: () => void) => next(),
  requireVerified: (_req: unknown, _res: unknown, next: () => void) => next(),
}));
import { teacherPaperRemovalRouter } from './teacherPaperRemoval';

const app = express();
app.use(((req, _res, next) => {
  req.tenant = { id: 'school' } as NonNullable<typeof req.tenant>;
  req.user = { id: 'teacher' } as NonNullable<typeof req.user>;
  next();
}) satisfies RequestHandler);
app.use(teacherPaperRemovalRouter);

beforeEach(() => {
  vi.resetAllMocks();
  mocks.room.mockResolvedValue({ archivedAt: null });
  mocks.withdraw.mockResolvedValue({ count: 1 });
});

describe('removing a paper from My papers (temporary)', () => {
  it('deletes an upload never published, and withdraws nothing', async () => {
    mocks.upload.mockResolvedValue({
      id: 'upload',
      status: 'failed',
      publishedPaperId: null,
      classroomId: 'class',
    });
    const response = await request(app).delete('/papers/upload');
    expect(response.body).toEqual({ success: true, data: { removed: true, withdrawn: false } });
    // Only the caller's own, in this workspace.
    expect(mocks.upload).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'upload', tenantId: 'school', teacherId: 'teacher' },
      }),
    );
    expect(mocks.deleteUpload).toHaveBeenCalledWith({
      where: { id: 'upload', tenantId: 'school', teacherId: 'teacher' },
    });
    expect(mocks.withdraw).not.toHaveBeenCalled();
  });

  it('withdraws a published paper, never deleting it, and takes its upload off the list', async () => {
    mocks.upload.mockResolvedValue({
      id: 'upload',
      status: 'published',
      publishedPaperId: 'paper',
      classroomId: 'class',
    });
    const response = await request(app).delete('/papers/upload');
    expect(response.body.data).toEqual({ removed: true, withdrawn: true });
    expect(mocks.withdraw).toHaveBeenCalledWith({
      where: { id: 'paper', ownerTenantId: 'school', withdrawnAt: null },
      data: { withdrawnAt: expect.any(Date) },
    });
    expect(mocks.deleteUpload).toHaveBeenCalled();
  });

  it('withdraws a published paper that has no upload row', async () => {
    mocks.upload.mockResolvedValue(null);
    mocks.paper.mockResolvedValue({ id: 'old', classroomId: null, withdrawnAt: null });
    const response = await request(app).delete('/papers/old');
    expect(response.body.data).toEqual({ removed: true, withdrawn: true });
    expect(mocks.paper).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'old', createdBy: 'teacher', visibility: 'TENANT', ownerTenantId: 'school' },
      }),
    );
    expect(mocks.withdrawOne).toHaveBeenCalledWith({
      where: { id: 'old' },
      data: { withdrawnAt: expect.any(Date) },
    });
  });

  it('finds nothing of another teacher or workspace', async () => {
    mocks.upload.mockResolvedValue(null);
    mocks.paper.mockResolvedValue(null);
    expect((await request(app).delete('/papers/theirs')).status).toBe(404);
    expect(mocks.deleteUpload).not.toHaveBeenCalled();
    expect(mocks.withdrawOne).not.toHaveBeenCalled();
  });

  it('leaves a previous year’s paper, and one being published, alone', async () => {
    mocks.upload.mockResolvedValue({
      id: 'upload',
      status: 'published',
      publishedPaperId: 'paper',
      classroomId: 'class',
    });
    mocks.room.mockResolvedValue({ archivedAt: new Date() });
    expect((await request(app).delete('/papers/upload')).status).toBe(409);

    mocks.room.mockResolvedValue({ archivedAt: null });
    mocks.upload.mockResolvedValue({
      id: 'upload',
      status: 'publishing',
      publishedPaperId: null,
      classroomId: 'class',
    });
    expect((await request(app).delete('/papers/upload')).status).toBe(409);
    expect(mocks.deleteUpload).not.toHaveBeenCalled();
    expect(mocks.withdraw).not.toHaveBeenCalled();
  });
});
