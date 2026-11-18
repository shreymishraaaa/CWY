import { beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({
  tenantLoginIdentifier: { findUnique: vi.fn() },
  $queryRaw: vi.fn(),
  classroom: { findFirst: vi.fn() },
  tenantMembership: { findFirst: vi.fn() },
  studentMembershipProfile: { update: vi.fn(), findUnique: vi.fn() },
  studentScopePeriod: { updateMany: vi.fn(), create: vi.fn() },
  classroomEnrollment: { upsert: vi.fn(), findMany: vi.fn(), updateMany: vi.fn() },
}));
const create = vi.hoisted(() => vi.fn());
const audit = vi.hoisted(() => vi.fn());
vi.mock('@cwy/db', () => ({
  prisma: { ...db, $transaction: (fn: (tx: typeof db) => unknown) => fn(db) },
  academicYearOfTenant: async () => ({ id: 'new-year' }),
}));
// The real placement: the profile, scope-period and enrolment writes asserted
// below are its, run against this file's mock transaction.
vi.mock('@cwy/core', async () => {
  const { placeStudentInClassroom } = await vi.importActual<
    typeof import('../../../../packages/core/src/tenancy/enrolment')
  >('../../../../packages/core/src/tenancy/enrolment');
  return { writeAudit: audit, placeStudentInClassroom };
});
vi.mock('@cwy/config', () => ({
  normalizeLoginIdentifier: (id: string) => id.trim().toLowerCase(),
}));
vi.mock('./provisioning', () => ({
  createStudent: create,
  ProvisioningError: class extends Error {},
}));
import { importStudent } from './importStudent';

const input = {
  tenantId: 'school',
  actor: { userId: 'admin' },
  name: 'Aarav Sharma',
  loginId: 'S001',
  classroomId: 'new-class',
  board: 'CBSE',
  grade: 'TWELVE',
  password: 'IgnoredPassword123!',
};
const member = () => ({
  id: 'member',
  user: { name: 'Aarav Sharma' },
  studentProfile: { board: 'CBSE', grade: 'TEN' },
  classroomEnrollment: [
    { classroomId: 'old-class', leftAt: new Date(), classroom: { archivedAt: new Date() } },
  ],
});

beforeEach(() => {
  vi.resetAllMocks();
  db.tenantLoginIdentifier.findUnique.mockResolvedValue({
    userId: 'original-user',
    displayIdentifier: 'S001',
    active: true,
  });
  db.classroom.findFirst.mockResolvedValue({
    id: 'new-class',
    board: 'CBSE',
    grade: 'TWELVE',
    section: 'A',
  });
  db.tenantMembership.findFirst.mockResolvedValue(member());
  db.classroomEnrollment.findMany.mockResolvedValue([]);
  db.studentMembershipProfile.findUnique.mockResolvedValue({
    board: 'CBSE',
    grade: 'TEN',
    section: null,
  });
});

describe('returning student imports', () => {
  it('preserves identity and credentials while progressing the existing membership', async () => {
    expect(await importStudent(input, true)).toEqual({
      userId: 'original-user',
      loginId: 'S001',
      existing: true,
    });
    expect(create).not.toHaveBeenCalled();
    expect(db.studentMembershipProfile.update).toHaveBeenCalledWith(
      expect.objectContaining({ where: { membershipId: 'member' } }),
    );
    expect(db.studentScopePeriod.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          membershipId: 'member',
          reason: 'PROGRESSION',
          grade: 'TWELVE',
        }),
      }),
    );
    expect(db.classroomEnrollment.upsert).toHaveBeenCalledOnce();
    expect(audit).toHaveBeenCalledOnce();
    expect(db.tenantMembership.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { tenantId: 'school', userId: 'original-user', role: 'STUDENT', status: 'ACTIVE' },
      }),
    );
  });
  it('uses normal provisioning for an ID new to this tenant', async () => {
    db.tenantLoginIdentifier.findUnique.mockResolvedValue(null);
    create.mockResolvedValue({ userId: 'new-user', loginId: 'S001' });
    expect((await importStudent(input, false)).existing).toBe(false);
    expect(create).toHaveBeenCalledWith(input);
    expect(db.tenantLoginIdentifier.findUnique).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          tenantId_identifierNormalized: { tenantId: 'school', identifierNormalized: 's001' },
        },
      }),
    );
  });
  it('makes retries in the same class a no-op', async () => {
    const existing = member();
    existing.classroomEnrollment.push({
      classroomId: 'new-class',
      leftAt: null!,
      classroom: { archivedAt: null! },
    });
    db.tenantMembership.findFirst.mockResolvedValue(existing);
    expect((await importStudent(input, true)).existing).toBe(true);
    expect(db.classroomEnrollment.upsert).not.toHaveBeenCalled();
    expect(db.studentScopePeriod.create).not.toHaveBeenCalled();
    expect(audit).not.toHaveBeenCalled();
  });
  it('refuses a teacher claiming an existing account by its ID', async () => {
    await expect(importStudent(input, false)).rejects.toThrow('school admin');
    expect(db.tenantMembership.findFirst).not.toHaveBeenCalled();
  });
  it('refuses a reused ID with a different name', async () => {
    await expect(importStudent({ ...input, name: 'Different Student' }, true)).rejects.toThrow(
      'different or inactive',
    );
    expect(db.classroomEnrollment.upsert).not.toHaveBeenCalled();
  });
  it('does not restore a suspended student or an inactive login', async () => {
    db.tenantMembership.findFirst.mockResolvedValue(null);
    await expect(importStudent(input, true)).rejects.toThrow('inactive');
    db.tenantLoginIdentifier.findUnique.mockResolvedValue({ active: false });
    await expect(importStudent(input, true)).rejects.toThrow('inactive');
    expect(db.classroomEnrollment.upsert).not.toHaveBeenCalled();
  });
  it('refuses moving a student out of another current class', async () => {
    const existing = member();
    existing.classroomEnrollment.push({
      classroomId: 'other-class',
      leftAt: null!,
      classroom: { archivedAt: null! },
    });
    db.tenantMembership.findFirst.mockResolvedValue(existing);
    await expect(importStudent(input, true)).rejects.toThrow('another current class');
    expect(db.classroomEnrollment.upsert).not.toHaveBeenCalled();
  });
  it('refuses a class outside the current tenant/year', async () => {
    db.classroom.findFirst.mockResolvedValue(null);
    await expect(importStudent(input, true)).rejects.toThrow('current school year');
    expect(db.classroom.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: 'new-class',
          tenantId: 'school',
          academicYearId: 'new-year',
          archivedAt: null,
        },
      }),
    );
  });
  it('does not silently reclaim an account without a closed historical enrolment', async () => {
    db.tenantMembership.findFirst.mockResolvedValue({ ...member(), classroomEnrollment: [] });
    await expect(importStudent(input, true)).rejects.toThrow('archived class');
  });
});
