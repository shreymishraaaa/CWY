# Multi-tenant architecture

Implementation blueprint for supporting both CWY's direct-to-consumer product and
school-managed deployments without weakening ownership, authentication or assessment
integrity.

This document describes the target architecture and rollout order. It is not a record of the
current implementation. Until the migration is complete, `User.role`, `User.school` and the
existing school-slug checks remain the live behaviour.

**Two things below have since shipped differently. Follow `AGENTS.md`, not this file, on
either:**

- **Login entrances collapsed to two.** The tables and surface lists below give each console
  its own sign-in URL (`/teacher`, `/admin`). What shipped is `/login` for students and
  `/staff` for everyone else — teachers, school admins and platform operators alike. `/teacher`
  and `/admin` are consoles only; signed out they redirect to `/staff`. The split is the
  identifier (school-issued ID vs email), not the role. `LoginSurface` still has three values
  because it names the CONSOLE, which did not change.
- **`COUNSELLOR` is not creatable.** Where this file says school admins invite counsellors, or
  names a "school teacher/counsellor login", no console can create one. The enum value remains
  for existing memberships.

## Outcomes

The completed system must support all of these entry points:

| URL | Resolved scope | Default audience |
|---|---|---|
| `domain.com/` | First-party CWY tenant | B2C student |
| `domain.com/teacher` | First-party CWY tenant | CWY-employed teacher |
| `domain.com/admin` | Platform, not a tenant | Super admin |
| `domain.com/school/:slug` | School tenant | School student |
| `domain.com/school/:slug/teacher` | School tenant | Teacher or counsellor |
| `domain.com/school/:slug/admin` | School tenant | School admin |
| `:slug.domain.com/` | The same school tenant | School student |
| `:slug.domain.com/teacher` | The same school tenant | Teacher or counsellor |
| `:slug.domain.com/admin` | The same school tenant | School admin |

The path and subdomain forms are aliases. They must resolve to the same `Tenant.id`, use the
same data and enforce the same authorization. A URL selects a login surface and tenant hint;
it never grants a role.

The product must support:

- email/password B2C students with personal account recovery;
- CWY-employed teachers operating in the first-party tenant;
- school admins creating staff and students;
- authorized teachers creating students within their assigned scope;
- students using school-local IDs such as admission or roll numbers without email addresses;
- tenant-scoped content, reports and student data;
- one person having memberships in more than one tenant when their credential is self-managed;
- safe conversion of a school-managed identity into a self-managed identity;
- global curriculum and seeded content shared across tenants;
- platform-wide administration that is separate from school administration.

Boards and grades are rows in `CurriculumBoard` / `CurriculumGrade` (they were enums,
with named CHECK constraints, until `curriculum_boards_and_grades_as_data`). CBSE and
ICSE run Grades 6 to 12; a grade is offered to a school once CWY's tree has a
syllabus for it. Multi-tenancy must not loosen the foreign keys that enforce them.

## Non-negotiable design decisions

1. **The root product is a tenant.** Seed exactly one `FIRST_PARTY` tenant for CWY. B2C
   students and company teachers are members of it. This avoids a second, special set of
   teacher and assessment rules for the root domain.
2. **The bootstrap super admin is platform-wide and environment-controlled.** Its credentials
   come from `PLATFORM_SUPER_ADMIN_EMAIL` and `PLATFORM_SUPER_ADMIN_PASSWORD`; API startup
   reconciles that identity into Better Auth/PostgreSQL. School admins are tenant members and
   can never receive Better Auth's global admin role.
3. **Platform admins are database-managed.** Additional CWY staff created through the platform
   UI use `PLATFORM_ADMIN`; they are not additional environment-backed super admins.
4. **Roles belong to memberships.** A person's role, academic scope and institutional profile
   are contextual to a tenant, not global properties of `User`.
5. **Tenant ownership uses foreign keys.** A school name or URL slug is display/routing data,
   never an authorization boundary.
6. **Every request has one explicit context.** A request is either platform-scoped or carries
   one resolved tenant. There is no implicit "all tenants" fallback.
7. **Every mutable product record has a tenant owner.** It either stores `tenantId` directly or
   is a child of a row that does. Global curriculum/content is explicitly marked global.
8. **Account management and membership are separate.** A school may manage a student's
   credential without owning the underlying `User` forever. A school cannot reset a
   self-managed password.
9. **Role routes are presentation only.** Signing in through `/teacher` does not make someone
   a teacher. The resolved membership must carry an allowed role.
10. **One rule has one implementation.** Tenant resolution, capability checks, S3 ownership,
   cache keys and job context each get a single shared implementation rather than per-router
   copies.

## Terminology

- **Platform**: the whole CWY installation. The bootstrap super admin and authorized platform
  admins operate at this level.
- **Platform admin**: a database-managed CWY operator with `PLATFORM_ADMIN`.
- **Tenant**: an organization/workspace that owns memberships and product data.
- **First-party tenant**: CWY's own B2C workspace at the root domain.
- **School tenant**: a school workspace reachable by path and optionally subdomain.
- **Membership**: a user's role and status inside one tenant.
- **Request context**: the resolved tenant plus the caller's membership for one request.
- **Self-managed credential**: the user controls recovery, normally through verified email.
- **Tenant-managed credential**: one tenant controls provisioning and recovery for a student
  who may not have email.

## Target data model

Names below are the intended domain names. The implementing migration may adapt relation names
to Prisma constraints, but must preserve the invariants.

### Enums

```text
TenantType             FIRST_PARTY | SCHOOL
TenantStatus           ACTIVE | SUSPENDED | ARCHIVED
PlatformRole           USER | PLATFORM_ADMIN | PLATFORM_SUPER_ADMIN
MembershipRole         SCHOOL_ADMIN | COUNSELLOR | TEACHER | STUDENT
MembershipStatus       INVITED | ACTIVE | SUSPENDED | LEFT
CredentialMode         SELF_MANAGED | TENANT_MANAGED
SignupPolicy           CLOSED | ROSTER_ACTIVATION | INVITE_CODE | OPEN_APPROVAL
ContentVisibility      GLOBAL | TENANT
LoginIdentifierType    EMAIL | USERNAME | ADMISSION_NUMBER | ROLL_NUMBER
```

Do not overload `MembershipRole` with platform roles. Do not keep the current `ADMIN` value as a
shortcut for both platform and tenant administration.

### Tenant and routing models

`Tenant`

- `id`, immutable primary key;
- `type`, `status`, `name`, immutable unique `slug`;
- `signupPolicy`;
- typed policy fields such as whether teachers may create students and which student profile
  fields are editable;
- branding fields only when the UI actually consumes them;
- timestamps.

Seed one `FIRST_PARTY` tenant. Enforce that there is only one first-party tenant with a partial
unique index in the migration. Resolve it by a single configured/seeded slug; do not duplicate
its identity in multiple constants.

`TenantDomain`

- `id`, `tenantId`, normalized lowercase `hostname`;
- `verifiedAt`, `isPrimary`, timestamps;
- unique `hostname`.

The platform-owned `:slug.domain.com` form may be derived from an active tenant slug. Custom
hostnames must use `TenantDomain` and must not be accepted until verified. Slugs should not be
renamed after activation; change the display name instead. If slug changes become necessary,
add an alias/redirect model rather than reassigning an old slug.

### Identity and membership models

`User` remains Better Auth's identity row. Move contextual application fields away from it.

Target `User` additions:

- `platformRole PlatformRole @default(USER)`;
- `credentialMode CredentialMode`;
- `credentialManagerTenantId String?`;
- `mustChangePassword Boolean`;
- optional credential lifecycle fields such as `passwordChangedAt`.

### Environment-backed bootstrap super admin

The initial platform super admin is the one exception to normal UI/database provisioning. The
deployment environment provides:

```text
PLATFORM_SUPER_ADMIN_EMAIL
PLATFORM_SUPER_ADMIN_PASSWORD
```

The password is stored in the deployment secret manager/environment, never committed to the
repository. It is not compared as plaintext with a database value. On every API startup, before
the service reports ready, run one idempotent `ensureBootstrapSuperAdmin()` operation:

1. Validate both variables and the normal password policy.
2. Find the reserved bootstrap user by the configured email.
3. Create the `User`, Better Auth `Account` and `PLATFORM_SUPER_ADMIN` role if they do not exist.
4. Reconcile the Better Auth password from the environment on every startup. Use Better Auth's
   supported server/admin credential API; never write a hash by hand.
5. Ensure the account is active, verified as an operational account, and not accidentally
   downgraded by a UI role change.
6. If the password changed, revoke existing sessions for the bootstrap user so the new secret is
   the only valid credential.
7. Emit a safe startup audit/log event containing the user ID and whether the row was created or
   the credential was rotated—never the password or its hash.

The environment is authoritative; the database row is a materialized Better Auth identity
needed for sessions, foreign keys and audit attribution. No manual seed command is required.
Changing the environment secret takes effect after the API is restarted/reloaded. The UI must
not delete, demote or edit this reserved identity. If the configured email is already attached
to a different user, fail startup rather than silently taking over that account.

If the installed Better Auth API cannot tell whether a password matches without exposing its
hashing internals, the implementation may set the credential on every startup and revoke the
bootstrap user's sessions as part of reconciliation. The coding agent must document that restart
consequence and use the supported Better Auth API.

All other platform staff are `PLATFORM_ADMIN` users stored and managed in the database through
the super-admin UI. They use ordinary Better Auth credentials and can be disabled or rotated
without changing the environment.

### Development-only universal bypass

For the current development phase, implement a temporary troubleshooting bypass behind explicit
environment flags:

```text
PLATFORM_BYPASS_ENABLED=false
PLATFORM_BYPASS_PASSWORD
```

When enabled, a login request may use `PLATFORM_BYPASS_PASSWORD` instead of the target account's
normal password after the tenant and target identifier have been resolved. It authenticates as
that target account; it does not elevate the target to an admin or skip tenant membership,
role-surface, account-status or resource authorization checks. It must work for root and school
login identifiers so development staff can troubleshoot a student, teacher or admin account.

This mechanism is explicitly temporary and dangerous. Enforce all of these controls:

- refuse API startup if `PLATFORM_BYPASS_ENABLED=true` in production;
- default the flag to false in every environment;
- keep the bypass secret in the environment/secret manager, never in source control or the
  database;
- apply a dedicated rate limit and never echo the secret in errors/logs;
- write an audit event with target user, tenant, login surface, source IP/request ID and
  `authenticationMethod=DEVELOPMENT_BYPASS`, without recording the password;
- do not accept the bypass for password reset, account creation, bearer-token minting or any
  non-login endpoint;
- show a visible development-only bypass banner in the resulting session/UI;
- keep the flag and password separate so the feature can be disabled without a schema change.

Before production launch, remove this login path and use the audited, time-limited impersonation
flow described below for support access. A bypass password must never be enabled in a production
deployment.

Target `User` removals after contract migration:

- `role`;
- `board`, `grade`, `school`, `teacherSubject`;
- any onboarding rule that assumes all profile data is global.

`TenantMembership`

- `id`, `tenantId`, `userId`;
- `role`, `status`;
- `createdByMembershipId` where applicable;
- `joinedAt`, `leftAt`, timestamps;
- unique `(tenantId, userId)`;
- indexes on `(tenantId, role, status)` and `(userId, status)`.

A suspended/left membership does not delete its history. All tenant authorization requires an
`ACTIVE` membership. Platform super admins may enter a tenant only through an explicit audited
support/impersonation flow; normal tenant queries must not treat them as an unscoped wildcard.

`StudentMembershipProfile`

- one-to-one with a membership whose role is `STUDENT`;
- `board`, `grade`, optional `section`, `admissionNumber`, `rollNumber`;
- tenant-controlled name/display fields only if they differ from the person's global profile;
- onboarding/activation timestamps;
- appropriate tenant-local unique indexes for admission and roll numbers.

Move `StudentScopePeriod` from `studentId`-only ownership to membership/tenant ownership. A
student can have a different academic history in a school tenant and the first-party tenant.
Keep the existing one-open-period invariant, but enforce it per membership.

`ClassroomTeacherScope`

- `classroomId`, `membershipId`, `subjectId`, nullable `unitId`;
- a null `unitId` means the whole subject, and is not the same as a row per unit;
- unique on the four together, which constrains the per-unit rows only — Postgres
  treats the null as distinct, so single-ing the whole-subject row is the
  route's job.

This superseded a tenant-wide `TeacherAssignment(membership, subject)`. That
could say "Priya teaches Mathematics somewhere in this school" and no more,
which does not answer who may set a paper for 10-A or read its results.

The current `teacherSubject` string becomes a real assignment to `Subject`. A teacher may have
more than one subject or grade assignment without changing their identity row.

`Classroom`

- `id`, `tenantId`, `name`, `board`, `grade`, optional academic year/section;
- status and timestamps.

`ClassroomEnrollment`

- `classroomId`, student `membershipId`, status and dates;
- unique active enrollment according to the school's rules.

Classroom assignment replaces `teacherTeachesStudent()`, which currently infers a relationship
from whether a student sat a teacher's paper. Paper history is not a valid roster or
authorization model.

### Login identifiers and credential ownership

`TenantLoginIdentifier`

- `id`, `tenantId`, `userId`, `type`;
- `identifierNormalized`, `displayIdentifier`;
- `active`, timestamps;
- unique `(tenantId, identifierNormalized)`;
- index `(userId, active)`.

Normalization must be defined once in `packages/config` and shared by creation and login. At a
minimum: Unicode normalize, trim, case-fold where appropriate and reject invisible/control
characters. Preserve the original value separately for display.

School-local identifiers are unique only inside a tenant. Thus `1234` may identify different
students at two schools. Login resolution is:

```text
resolved tenant + normalized local identifier -> User -> Better Auth credential
```

Better Auth 1.6.28 currently owns the required unique `User.email` and password hash in
`Account`. Implement school login through one application-owned boundary instead of spreading
synthetic-email handling across routes:

1. Resolve and validate the school tenant.
2. Look up `TenantLoginIdentifier` by `(tenantId, identifierNormalized)`.
3. Authenticate the mapped Better Auth credential through a server-side auth service.
4. Return the same generic error for unknown identifier, wrong password, inactive membership
   and suspended tenant.

If Better Auth still requires an email when creating a username-only account, generate an
opaque, non-routable internal address under the reserved `.invalid` domain. Mark it verified,
never expose it as the student's email, and never invoke email verification/reset for it. This
is an authentication-adapter detail, not the domain identifier. Keep it behind one helper so a
future native username credential can replace it.

Do not write password hashes directly. Use Better Auth's supported server/admin credential API.
Confirm the exact Better Auth API and generated Prisma fields against the installed version
before implementing the first credential migration.

### Credential-mode invariants

`SELF_MANAGED`

- requires a real verified recovery email before relying on email recovery;
- may hold active memberships in multiple tenants;
- password can be changed/reset only by the user or a platform super admin through an audited
  break-glass flow;
- school staff can edit institutional membership fields but cannot reset the password.

`TENANT_MANAGED`

- requires `credentialManagerTenantId`;
- requires an active student membership in that tenant;
- uses a tenant-local identifier and does not require a real email;
- may change its own password after activation;
- an authorized school admin or teacher may issue a new temporary password;
- cannot be silently linked to a personal B2C identity while the school retains password-reset
  authority.

Initially permit only the managing tenant membership for a tenant-managed identity. To use the
same person across tenants, either convert the credential to `SELF_MANAGED` after verifying a
personal email or keep distinct user identities. Automatic account merging is out of scope.

Conversion from tenant-managed to self-managed must be an explicit workflow:

1. Verify a real email controlled by the student/guardian as policy permits.
2. Atomically change `credentialMode` and clear `credentialManagerTenantId`.
3. Revoke existing sessions and require a new password.
4. Preserve tenant memberships and learning history.
5. Audit the conversion.

After conversion, school staff can no longer reset the credential.

### Audit model

`TenantAuditLog` is append-only and contains:

- `tenantId` where applicable;
- actor user and membership IDs;
- target user/membership/resource IDs;
- action enum/string, safe structured metadata, timestamp and request correlation ID.

Audit at least tenant creation/suspension, admin/staff/student creation, role/status changes,
classroom assignment, identifier changes, password reset issuance, session revocation,
credential-mode conversion and super-admin support access. Never record passwords, reset tokens,
answer keys or raw sensitive request bodies.

## Authorization model

Centralize capabilities in one module. Routers ask capabilities; they must not reproduce role
comparisons.

| Capability | Bootstrap super admin | Platform admin | School admin | Teacher | Counsellor | Student |
|---|---:|---:|---:|---:|---:|---:|
| Manage platform/tenants | Yes | Policy | No | No | No | No |
| Manage own tenant settings | Support only | Policy | Yes | No | No | No |
| Create school staff | Support only | Policy | Yes | No | No | No |
| Create students | Support only | Policy | Yes | Policy + assigned scope | No by default | No |
| Reset tenant-managed student credential | Break-glass | Policy | Yes | Policy + assigned scope | No by default | Own change only |
| Assign classrooms/subjects | Support only | Policy | Yes | No | No | No |
| Author/publish tenant content | Support only | Policy | Policy | Assigned scope | No | No |
| View student learning data | Audited support | Tenant scope | Tenant scope | Assigned roster | Assigned roster | Own only |
| Submit assessment | No | No | No | No | No | Own only |

"Support only" means an explicit audited platform action, not automatic access merely because
the caller is a super admin.

Every resource check requires all applicable dimensions:

1. authenticated user;
2. active tenant;
3. active membership in that tenant, unless this is a platform endpoint;
4. required capability;
5. resource `tenantId` match;
6. ownership/roster/subject relationship;
7. board and grade scope where content is involved.

Return `404` for another tenant's resource when acknowledging its existence would leak data.
Never accept `tenantId`, role, school, board, grade or classroom scope from a request body as
authority. IDs in a request select candidates; server-side relations determine access.

Replace these current shortcuts:

- `user.role === 'ADMIN'` as an all-data bypass;
- `User.school` string equality;
- `teacherTeachesStudent()` based on paper history;
- an unassigned teacher or absent tenant being treated as unscoped;
- teacher paper ownership checks that do not also verify tenant and assignment.

## Request-context and URL resolution

Implement one `TenantContext` type, approximately:

```text
tenant: { id, type, slug, status }
membership: { id, role, status } | null
user: authenticated user | null
surface: STUDENT | TEACHER | ADMIN
```

Resolution order:

1. `/admin` at the primary root hostname is the platform surface and requires
   `PLATFORM_SUPER_ADMIN` or `PLATFORM_ADMIN` according to the endpoint capability.
2. A verified `TenantDomain.hostname` resolves its tenant.
3. A platform-controlled `:slug.domain.com` resolves the active tenant by slug.
4. `/school/:slug` on the primary hostname resolves the active tenant by slug.
5. The primary hostname with no school path resolves the seeded first-party tenant.
6. Conflicting host and path tenants are rejected; never choose one silently.

The browser and API may be on separate origins, so API requests need an explicit tenant hint.
Use one header or API prefix consistently (for example `X-CWY-Tenant-Slug`). Treat it only as a
lookup hint: middleware resolves the tenant and then validates the caller's membership and each
resource's tenant foreign key. Do not persist a single active tenant into the global session;
request-scoped context allows two tenants to be open safely in separate tabs.

Expose a public, rate-limited tenant-resolution endpoint returning only safe login-page data:
name, slug, logo/theme if supported, signup policy and enabled login methods. It must not expose
roster, staff, subscription or internal IDs unnecessarily.

For subdomains/custom domains:

- issue TLS certificates and configure DNS before marking domains active;
- allow CORS/trusted origins only for the primary domain, controlled subdomains and verified
  custom domains;
- prevent dangling DNS/custom-domain takeover;
- keep the auth API on a stable origin where possible;
- test `Secure`, `HttpOnly`, `SameSite` and CSRF behaviour from both URL forms;
- never use a broad cookie domain to make an untrusted custom domain share cookies.

## Login and provisioning flows

### Root B2C student

- `domain.com/` offers public email/password sign-up and sign-in.
- Sign-up creates a self-managed `User`, an active student membership in the first-party
  tenant, and its student profile/scope period.
- Existing email verification and recovery remain.
- Board and grade may be selected during onboarding; the school field is removed from B2C
  authorization.

### Root CWY teacher

- `domain.com/teacher` offers sign-in only.
- Super admin invites/provisions the teacher into the first-party tenant.
- Teacher uses a self-managed verified email credential.
- Subject/classroom assignments determine access.

### Platform super admin

- `domain.com/admin` offers sign-in only; there is no public super-admin signup.
- The initial super admin is reconciled from environment variables during every API startup;
  there is no separate seed command for that account.
- Require MFA before production launch and audit all tenant support actions.
- Super admin suspension and credential recovery must not depend on a school admin.

### School admin and staff

- The first school admin is created/invited by a super admin as part of tenant provisioning.
- School admins invite additional admins, teachers and counsellors.
- Staff should normally use self-managed, verified email credentials.
- A successful login must still find an active membership with the role allowed by the current
  surface. A mismatched surface returns a generic denial or redirects to the correct surface
  without revealing additional tenant data.

### School student

The tenant's `signupPolicy` controls what appears at the student URL:

- `CLOSED`: sign-in only; staff create all accounts.
- `ROSTER_ACTIVATION`: staff imports/creates a roster; student activates a matching record with
  an issued code and then chooses a password.
- `INVITE_CODE`: student may register only with a valid, bounded, single-use invitation.
- `OPEN_APPROVAL`: student requests membership; no learning data is accessible until approved.

Do not ship unrestricted open school signup by default. Knowing a school URL is not proof of
membership.

Staff-created student flow:

1. Authorize actor capability and classroom scope.
2. Validate/normalize admission or roll number and enforce tenant-local uniqueness.
3. Create user, membership, student profile and identifier transactionally.
4. Create a cryptographically random temporary password or single-use activation token.
5. Show/print the temporary secret once; never persist plaintext.
6. Set `mustChangePassword` and revoke any prior sessions on reset.
7. Write an audit event.

Bulk roster imports must use the same domain service as single creation, return per-row errors,
be idempotent on a tenant-local natural key and never partially create a row's identity graph.

### Password reset for tenant-managed students

The reset endpoint must verify:

- target credential is `TENANT_MANAGED` by the active tenant;
- target has an active student membership in that tenant;
- actor is an active admin or a teacher with reset permission and an assigned relationship to
  the student;
- target is not staff, self-managed or platform-admin;
- rate limits and audit requirements pass.

Issue a new temporary password/activation token, set `mustChangePassword`, revoke every existing
session for the target and return the secret only once. Never let staff choose a common default
password. Do not provide an endpoint that reveals whether an arbitrary login ID exists.

### Production support access after bypass removal

Once the development bypass is removed, troubleshooting uses Better Auth's audited impersonation
capability rather than a shared password:

1. A platform operator signs in with their own account and required MFA.
2. They select a target user and enter a support reason.
3. The server creates a short-lived impersonation session tied to the operator (`impersonatedBy`)
   and target user.
4. The UI shows a persistent impersonation banner and prevents irreversible account actions
   unless separately confirmed.
5. Every read/write records both the operator and target identity.
6. The session expires quickly and can be revoked by the operator or another platform admin.

Impersonation changes the acting context for support; it does not grant the target additional
role or tenant membership.

## Profile ownership and restrictions

| Field/action | B2C self-managed student | School-managed student | School staff |
|---|---|---|---|
| Change own password | Yes | Yes, after activation | Yes |
| Email/recovery | User controlled | Absent or school-policy conversion flow | User controlled |
| Name | User controlled | School policy; request correction if locked | User controlled |
| Board/grade | User controlled through existing scope-change flow | School admin/authorized staff | Assignment-controlled |
| School/tenant | Join/leave workflow | Not directly editable | Membership-controlled |
| Admission/roll number | N/A | School controlled | N/A |
| Section/classroom | N/A | School controlled | Assignment-controlled |
| Delete/leave | B2C policy | School offboarding/data-retention workflow | School offboarding |

School management must not disable ordinary learning features. Feature access is governed by
tenant plan/settings and membership capability, not credential mode.

## Data ownership changes

### Global records

Keep board/grade curriculum global: `AcademicYear`, `Subject`, `Unit`, `Topic`
(the chapter), `SubTopic`, global `ScaffoldLevel`, and seeded/platform questions
and papers. They remain filtered by board and grade.

A tenant SELECTS from that tree rather than owning any of it —
`TenantGradeOffering` and `TenantChapterOffering` are what every tenant-facing
dropdown reads. Subject and unit selection are derived: a subject is offered when
any chapter beneath it is. Every node already carries `visibility` +
`ownerTenantId` (always GLOBAL/null today), so school-authored curriculum later
is a policy change and not a migration.

For content that can be either global or tenant-created, add `visibility` plus nullable
`ownerTenantId`, with a database CHECK:

```text
GLOBAL  -> ownerTenantId IS NULL
TENANT  -> ownerTenantId IS NOT NULL
```

Apply this to `Question` where teachers can materialize questions and to `Paper`. Replace
`Paper.school` and `CustomPaper.school` with tenant foreign keys. Keep `createdBy` as an audit
stamp where existing seeded content requires a non-user creator, but never use it as the only
tenant boundary.

### Tenant-root records

Add `tenantId` directly to roots whose queries commonly begin without another tenant-owned
parent:

- `StudentPaper`;
- `TaskCard`;
- `ConfidenceBand`;
- `PracticeResult`;
- `Job`;
- `Notification`;
- `GardenState`;
- `DailyStudyPlan`;
- `WeeklySheet`;
- `PeerPair`;
- `Homework`;
- `PTMReport`;
- `CustomPaper`;
- `QuestionReport`.

`Attempt`, `QuestionResult`, `QuestionTiming` and `IntegrityEvent` may derive tenant ownership
through `StudentPaper`; all access must join through that parent. If a child is queried by ID in
a hot path without its parent, add `tenantId` rather than depending on error-prone caller logic.

Prefer foreign keys to `TenantMembership` for contextual student/teacher ownership where
practical. A bare `User.id` does not tell which workspace produced a result. At minimum, roots
must store both `tenantId` and the actor/user IDs and validate that the referenced membership
belongs to that tenant.

### Unique keys and idempotency

Review every current natural key. Tenant context must be included wherever the same student can
perform the same activity in more than one workspace:

- `TaskCard(tenantId, studentId, questionId)`;
- `GardenState(tenantId, studentId)`;
- `DailyStudyPlan(tenantId, studentId, dayKey)`;
- `WeeklySheet(tenantId, studentId, weekKey)`;
- notification dedupe keys begin with tenant identity;
- BullMQ job IDs and database job IDs include tenant identity when their other root ID does not
  already uniquely and immutably imply it.

Keep existing assessment retry guarantees. Introducing tenancy must not create a second task
card, reset SM-2 schedules or allow a replayed worker job to finalize twice.

## API changes

Create shared middleware/services before migrating routers:

- tenant resolver;
- `requirePlatformRole()`;
- `requireTenantContext()`;
- `requireTenantCapability()`;
- resource loaders that include tenant, ownership and assignment in the query;
- school login/credential service;
- roster/provisioning service;
- audit writer.

Add contracts under `packages/config/src/contracts`, then APIs for:

- public tenant resolution;
- super-admin tenant create/read/update/suspend and initial-admin provisioning;
- school settings/signup policy;
- staff invite/create, role/status and assignments;
- student create, bulk import/activation, status and classroom enrollment;
- tenant-local sign-in and school-managed password reset;
- credential conversion to self-managed;
- current request context/membership switch discovery;
- audit-log reads for authorized admins.

Migrate every existing router. The highest-risk files are:

- `apps/api/src/auth.ts` and `middleware/auth.ts`;
- `lib/access.ts`;
- teacher, content, questions, exam, reports, dashboard, events, jobs, uploads and profile
  routers;
- any route containing `role === 'ADMIN'`, `User.school`, `Paper.school`, `createdBy` ownership
  or `teacherTeachesStudent()`.

Every API response retains the `{ success, data?, error? }` envelope. Continue to strip answer
keys and learning-support fields exactly as today; tenancy does not change content-redaction
rules.

## Web changes

Add one route-level tenant bootstrap that:

1. parses the host and path;
2. resolves safe tenant metadata from the API;
3. determines the requested surface;
4. renders the appropriate login/sign-up policy;
5. attaches the tenant hint to API requests through one client interceptor;
6. redirects authenticated users only after the API returns their membership context.

Required surfaces:

- root B2C signup/login/onboarding;
- root teacher login;
- root super-admin login and tenant console;
- school student login/activation/request flow;
- school teacher/counsellor login and workspace;
- school-admin staff, roster, classroom, policy and audit screens;
- forced-password-change screen that blocks all other managed-account routes;
- membership/workspace chooser for self-managed users with multiple memberships.

Do not write account creation, activation or membership switching from `useEffect`. Use explicit
form submissions/mutations so React StrictMode cannot duplicate writes.

## Worker, Redis, SSE and cache changes

- Put `tenantId` in every job payload contract and authoritative `Job` row unless it is
  unambiguously loaded through a tenant-owned root ID.
- On consumption, load the root record and compare its tenant with the payload before doing paid
  or destructive work. Reject mismatches without processing.
- Preserve the current already-finalized short-circuit before `finalizeAttempt`.
- Include tenant identity in Redis caches, rate limits, dedupe keys, pub/sub channels and SSE
  subscription authorization.
- Migrate `getOrSetTeacherOverview` and report cache keys; no cache entry may be reusable across
  tenants merely because user/paper IDs were omitted.
- Notification batches iterate active tenant memberships and honor credential mode: an internal
  `.invalid` address is never an email-delivery target.

## Storage changes

Change new keys to a tenant-rooted form generated by the single storage helper:

```text
{S3_ENV}/tenants/{tenantId}/{category}/{userId}/{objectId}
```

The API still chooses keys and validates category, content type and size. Update
`isKeyOwnedBy()` once to validate environment, tenant, category and user. Do not introduce
router-specific key parsing.

During migration, readers may temporarily accept explicitly recognized legacy keys after
checking their database row and user ownership. New writes use only tenant-rooted keys. Remove
the legacy branch in the contract phase.

## Migration and rollout

Use separate expand/backfill/switch/contract releases. Do not rename/drop current fields in the
first migration.

### Phase 0 — characterization and decisions

- Add authorization tests around every current admin/teacher bypass.
- Inventory all `school`, role and user-owned queries with `rg`.
- Confirm Better Auth 1.6.28's supported server APIs for username sign-in, setting passwords,
  session revocation and custom user/session fields.
- Decide the production primary domain, API origin, wildcard DNS/TLS and custom-domain support.
- Define the initial capability table and teacher student-creation/reset policy.

### Phase 1 — expand schema

- Add enums and tenant, domain, membership, profile, assignment, classroom, identifier and audit
  models.
- Add nullable tenant/membership ownership columns and indexes to existing tables.
- Add content visibility/owner columns.
- Add credential mode fields without removing Better Auth fields.
- Generate Prisma migrations only; add required CHECK/partial unique constraints in migration
  SQL following repository precedent.

### Phase 2 — seed and dual-write

- Seed the one first-party tenant idempotently.
- Do not seed the bootstrap super-admin; `ensureBootstrapSuperAdmin()` creates/reconciles it on
  every API startup from the environment variables.
- Update development seeds to create memberships and assignments.
- Create shared tenant context and dual-write services.
- All newly created rows write both legacy scope fields and new tenant foreign keys while old
  code is still deployed.
- Add metrics/logging for missing or conflicting tenant ownership.

### Phase 3 — backfill

- Place existing B2C students and CWY teachers in the first-party tenant.
- Convert the intended current global admin account(s) to `PLATFORM_ADMIN` or the reserved
  environment-backed `PLATFORM_SUPER_ADMIN`; never convert every current `ADMIN` blindly.
- Do not turn arbitrary self-reported `User.school` strings into authoritative schools.
- Build a reviewed mapping for verified existing school slugs. Create tenants/memberships only
  from that mapping; unmatched accounts remain first-party until manually classified.
- Backfill each product root's tenant through its authoritative relations and produce an
  exception report for ambiguous rows.
- Backfill tenant-created papers/custom papers and preserve global seeded content explicitly.
- Verify row counts, ownership, unique-key collisions and orphan counts before switching reads.

Backfill scripts must be idempotent, resumable, batched and safe to run while dual-write code is
live. Store scripts and their validation queries in the repository.

### Phase 4 — switch authorization and reads

- Enable tenant resolution on path-based URLs first.
- Switch session/request types from global role/school to platform role plus membership context.
- Replace admin bypasses and relationship helpers with capability/resource loaders.
- Switch every query, job, cache, event and storage write to tenant ownership.
- Launch super-admin and school-admin provisioning before enabling school student login.
- Launch tenant-managed credential and activation/reset flows behind a feature flag.

### Phase 5 — subdomains

- Configure wildcard DNS/TLS for controlled school subdomains.
- Enable hostname resolution and verified-origin CORS.
- Run the same end-to-end suite against path and subdomain aliases.
- Redirect to a canonical URL only after both forms are confirmed to preserve auth and tenant
  context.

### Phase 6 — contract

- Make required tenant foreign keys non-null after exception counts reach zero.
- Add/validate composite foreign keys or CHECK constraints that prevent cross-tenant relation
  mismatches.
- Remove legacy `User.role`, school, board/grade/teacher-subject scope fields as appropriate.
- Remove `Paper.school`, `CustomPaper.school`, slug-comparison authorization and the old
  `teacherTeachesStudent()` path.
- Remove legacy S3-key acceptance and dual-write code.
- Update `docs/ARCHITECTURE.md`, `docs/SETUP.md` and `docs/MIGRATION.md` to describe the live
  architecture only after the switch.

## Verification matrix

The change is not complete until automated tests and a seeded live walkthrough cover:

### Tenant isolation

- The same local student ID can exist in two schools and resolves correctly by URL.
- Changing the tenant header/slug cannot read another tenant's student, paper, job, SSE stream,
  upload, report or cache entry.
- A school admin cannot administer another school.
- A teacher cannot access an unassigned classroom/student, even after learning an ID.
- First-party teachers can work at `/teacher` without receiving platform authority.
- Super-admin access occurs only on platform endpoints or an audited support action.

### Authentication and recovery

- API startup creates the environment-backed bootstrap super-admin when absent and reconciles
  its password/active status on every restart.
- Rotating `PLATFORM_SUPER_ADMIN_PASSWORD` invalidates the old bootstrap credential and does not
  require a manual database edit or seed command.
- Root email signup, verification, login and reset continue to work.
- School-managed student creation/activation works without a real email.
- Duplicate local login IDs are rejected inside one tenant and accepted across two tenants.
- Temporary passwords are single-use in effect through forced change and session revocation.
- Teachers can reset only tenant-managed students allowed by policy and assignment.
- Teachers/admins cannot reset self-managed students or any staff/super-admin credential.
- Converting to self-managed permanently removes school password-reset authority.
- Suspended tenant/membership and wrong-role-surface logins fail generically.
- Development bypass works only when explicitly enabled, never starts in production, does not
  elevate the target role, and produces an audit event without logging the secret.

### Routing and browser security

- Root, path-school and subdomain-school routes resolve correctly after refresh/deep link.
- Path and subdomain aliases resolve to the same tenant ID.
- Conflicting host/path hints are rejected.
- Two tenants can remain open in separate tabs without context bleeding.
- Cookie, CORS, CSRF and trusted-origin behaviour works on every supported origin.
- Unverified custom domains are rejected.

### Domain behaviour

- Global curriculum remains visible only for the student's board/grade.
- Tenant-created papers are visible only inside the owner tenant.
- Answer keys and pre-submission learning-support fields remain redacted.
- Assessment retries preserve all current idempotency guarantees.
- Worker redelivery cannot re-finalize an attempt or reset an SM-2 task card.
- Homework, PTM reports, notifications, daily plans and weekly sheets stay in the originating
  tenant.
- Upload keys and presigned access enforce both tenant and user ownership.

### Migration

- Backfill is repeatable and reports zero ambiguous/orphan rows before contract.
- Existing B2C accounts retain history and can log in.
- Existing seeded/global papers remain available.
- Rollback during expand/dual-write leaves the previous application functional.

Run the repository parity gate (`pnpm typecheck && pnpm test && pnpm lint`) at every phase and a
seeded end-to-end walkthrough before declaring the feature complete.

## Implementation sequence for coding agents

Each item should be a separately reviewable change; do not attempt the migration in one PR.

1. Characterization tests and tenant-sensitive query inventory.
2. Tenant/membership/classroom/identifier/audit schema expansion.
3. First-party tenant and membership-aware seeds.
4. Shared tenant resolver, request context and capability module.
5. Dual-write/backfill tooling with validation reports.
6. Platform super-admin tenant-management APIs and UI.
7. School-admin staff, roster, assignment and policy APIs/UI.
8. Replace global admin and inferred teacher/student authorization.
9. Add root and path-based route bootstrap in the web app.
10. Add school-managed provisioning, activation, forced-change and reset flows.
11. Tenant-scope assessment/content/report routes and database roots.
12. Tenant-scope workers, jobs, Redis, SSE, caches, notifications and S3.
13. Enable subdomain routing, DNS/TLS and origin security.
14. Execute production backfill and switch reads behind rollout controls.
15. Contract schema and delete every replaced legacy path.
16. Update live architecture/setup/migration documentation.

For each change, load the matching repository skill. Schema changes use `change-db-schema`, API
and authorization work uses `add-api-endpoint`, web work uses `add-web-feature`, job changes use
`add-background-job`, AI changes use `work-on-ai`, and every completed slice uses
`verify-changes`.

## Completion definition

Multi-tenancy is complete only when tenant ownership is enforced in persisted data and shared
authorization—not when the new URLs render. No production path may depend on the old school
string, global `ADMIN` bypass or paper-history teacher relationship. Both B2C and school users
must use the same assessment engine while their identities, recovery authority, content and
learning history remain correctly scoped.
