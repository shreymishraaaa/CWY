import { describe, it, expect } from 'vitest';
import { can, capabilitiesFor, isPlatformOperator, type CapabilityContext } from './capabilities';

const base: CapabilityContext = {
  platformRole: 'USER',
  membershipRole: null,
  membershipActive: false,
};

const student = (over: Partial<CapabilityContext> = {}): CapabilityContext => ({
  ...base,
  membershipRole: 'STUDENT',
  membershipActive: true,
  ...over,
});

const teacher = (over: Partial<CapabilityContext> = {}): CapabilityContext => ({
  ...base,
  membershipRole: 'TEACHER',
  membershipActive: true,
  tenantPolicy: { teachersMayCreateStudents: false, teachersMayResetStudents: false },
  ...over,
});

const schoolAdmin = (over: Partial<CapabilityContext> = {}): CapabilityContext => ({
  ...base,
  membershipRole: 'SCHOOL_ADMIN',
  membershipActive: true,
  ...over,
});

describe('capabilities', () => {
  describe('students', () => {
    it('may submit assessments and read their own data', () => {
      expect(can(student(), 'submit:assessment')).toBe(true);
      expect(can(student(), 'read:own-data')).toBe(true);
    });

    it('may not read anyone else, author content or touch credentials', () => {
      expect(can(student(), 'read:tenant-students')).toBe(false);
      expect(can(student(), 'read:assigned-students')).toBe(false);
      expect(can(student(), 'author:content')).toBe(false);
      expect(can(student(), 'author:tenant-content')).toBe(false);
      expect(can(student(), 'reset:student-credential')).toBe(false);
      expect(can(student(), 'create:student')).toBe(false);
    });
  });

  describe('teachers', () => {
    it('read their assigned roster but never the whole tenant', () => {
      expect(can(teacher(), 'read:assigned-students')).toBe(true);
      expect(can(teacher(), 'read:tenant-students')).toBe(false);
    });

    it('cannot create students until the school opts in', () => {
      expect(can(teacher(), 'create:student')).toBe(false);
      expect(
        can(
          teacher({
            tenantPolicy: { teachersMayCreateStudents: true, teachersMayResetStudents: false },
          }),
          'create:student',
        ),
      ).toBe(true);
    });

    it('treats creation and reset as separate opt-ins', () => {
      const mayCreate = teacher({
        tenantPolicy: { teachersMayCreateStudents: true, teachersMayResetStudents: false },
      });
      expect(can(mayCreate, 'create:student')).toBe(true);
      expect(can(mayCreate, 'reset:student-credential')).toBe(false);
    });

    it('denies policy capabilities when no tenant policy is present at all', () => {
      expect(can({ ...teacher(), tenantPolicy: undefined }, 'create:student')).toBe(false);
    });

    it('may never manage tenant settings or staff', () => {
      expect(can(teacher(), 'manage:tenant-settings')).toBe(false);
      expect(can(teacher(), 'create:staff')).toBe(false);
      expect(can(teacher(), 'manage:memberships')).toBe(false);
    });

    it('may create papers in a school but author the reusable bank only in first-party', () => {
      expect(can(teacher(), 'create:paper')).toBe(true);
      expect(can(teacher(), 'publish:paper')).toBe(true);
      expect(can(teacher(), 'author:content')).toBe(false);
      expect(can(teacher({ tenantType: 'FIRST_PARTY' }), 'author:content')).toBe(true);
    });

    it("author into their own school's bank, in any workspace", () => {
      expect(can(teacher({ tenantType: 'SCHOOL' }), 'author:tenant-content')).toBe(true);
      expect(can(teacher({ tenantType: 'FIRST_PARTY' }), 'author:tenant-content')).toBe(true);
      // A suspended teacher keeps their questions, not the right to add more.
      expect(can(teacher({ membershipActive: false }), 'author:tenant-content')).toBe(false);
    });
  });

  describe('class teachers', () => {
    it('may look after a class roster whatever the school toggles say', () => {
      // The relationship (class teacher of THIS room) is the route's check;
      // the capability is held by every teacher, toggles off.
      expect(can(teacher(), 'manage:class-roster')).toBe(true);
      expect(can(teacher(), 'create:student')).toBe(false);
      expect(can(teacher(), 'reset:student-credential')).toBe(false);
    });

    it('is a teaching job — nobody else holds it', () => {
      expect(can(student(), 'manage:class-roster')).toBe(false);
      expect(can(schoolAdmin(), 'manage:class-roster')).toBe(false);
      expect(can(teacher({ membershipActive: false }), 'manage:class-roster')).toBe(false);
    });
  });

  describe('counsellors', () => {
    it('read the roster but author nothing and reset nothing', () => {
      const counsellor: CapabilityContext = {
        ...base,
        membershipRole: 'COUNSELLOR',
        membershipActive: true,
        tenantPolicy: { teachersMayCreateStudents: true, teachersMayResetStudents: true },
      };
      expect(can(counsellor, 'read:assigned-students')).toBe(true);
      expect(can(counsellor, 'author:content')).toBe(false);
      expect(can(counsellor, 'author:tenant-content')).toBe(false);
      // The tenant policy names TEACHERS. A counsellor must not inherit it.
      expect(can(counsellor, 'create:student')).toBe(false);
      expect(can(counsellor, 'reset:student-credential')).toBe(false);
    });
  });

  describe('school admins', () => {
    it('administer their own tenant', () => {
      expect(can(schoolAdmin(), 'manage:tenant-settings')).toBe(true);
      expect(can(schoolAdmin(), 'create:staff')).toBe(true);
      expect(can(schoolAdmin(), 'create:student')).toBe(true);
      expect(can(schoolAdmin(), 'reset:student-credential')).toBe(true);
      expect(can(schoolAdmin(), 'read:tenant-students')).toBe(true);
    });

    it('never reach the platform', () => {
      expect(can(schoolAdmin(), 'manage:platform')).toBe(false);
      expect(can(schoolAdmin(), 'manage:tenants')).toBe(false);
      expect(can(schoolAdmin(), 'manage:platform-staff')).toBe(false);
      expect(isPlatformOperator(schoolAdmin().platformRole)).toBe(false);
    });
  });

  describe('membership status', () => {
    it('authorizes nothing for a suspended membership', () => {
      const suspended = schoolAdmin({ membershipActive: false });
      expect(can(suspended, 'manage:tenant-settings')).toBe(false);
      expect(can(suspended, 'read:tenant-students')).toBe(false);
      expect(can(suspended, 'read:own-data')).toBe(false);
    });

    it('authorizes nothing when there is no membership', () => {
      expect(can(base, 'read:own-data')).toBe(false);
      expect(can(base, 'submit:assessment')).toBe(false);
    });
  });

  describe('platform operators', () => {
    const superAdmin: CapabilityContext = { ...base, platformRole: 'PLATFORM_SUPER_ADMIN' };

    it('manage the platform without a membership', () => {
      expect(can(superAdmin, 'manage:platform')).toBe(true);
      expect(can(superAdmin, 'manage:tenants')).toBe(true);
      expect(isPlatformOperator('PLATFORM_SUPER_ADMIN')).toBe(true);
      expect(isPlatformOperator('PLATFORM_ADMIN')).toBe(true);
      expect(isPlatformOperator('USER')).toBe(false);
    });

    // The rule the whole design turns on: platform authority is not tenant
    // authority. A super admin is not an implicit admin of every school.
    it('do NOT get tenant data access merely by being a super admin', () => {
      expect(can(superAdmin, 'read:tenant-students')).toBe(false);
      expect(can(superAdmin, 'create:student')).toBe(false);
      expect(can(superAdmin, 'reset:student-credential')).toBe(false);
      expect(can(superAdmin, 'manage:tenant-settings')).toBe(false);
    });

    it('reach tenant data only inside an audited support action', () => {
      const support = { ...superAdmin, supportAccess: true };
      expect(can(support, 'read:tenant-students')).toBe(true);
      expect(can(support, 'reset:student-credential')).toBe(true);
    });

    it('never let a platform admin create other platform staff', () => {
      const platformAdmin: CapabilityContext = { ...base, platformRole: 'PLATFORM_ADMIN' };
      expect(can(platformAdmin, 'manage:platform-staff')).toBe(false);
      expect(can(platformAdmin, 'manage:platform')).toBe(false);
      expect(can(platformAdmin, 'manage:tenants')).toBe(true);
    });

    it('do not gain assessment submission from any platform role', () => {
      expect(can({ ...superAdmin, supportAccess: true }, 'submit:assessment')).toBe(false);
    });
  });

  describe('capabilitiesFor', () => {
    it('lists only what actually resolves, not what the table mentions', () => {
      const list = capabilitiesFor(teacher({ tenantType: 'FIRST_PARTY' }));
      expect(list).toContain('read:assigned-students');
      expect(list).toContain('author:content');
      // Present in the table as `policy`, but the school has not opted in.
      expect(list).not.toContain('create:student');
    });

    it('is empty for a signed-in person with no membership', () => {
      expect(capabilitiesFor(base)).toEqual([]);
    });
  });
});
