# Security Specification — AxiomLedger SoftwareHouse CMS

## 1. Data Invariants
1. **Master Gate & Verification**: Every read and write requires `request.auth != null` and `request.auth.token.email_verified == true`.
2. **RBAC Privilege Integrity**: Non-admin users cannot escalate privileges by writing to `/admins/{uid}` or changing their own `roleId`/`status` in `/staffUsers/{uid}`.
3. **Owner & Workspace Integrity**: Every operational document stores `ownerUid == request.auth.uid` on creation; `ownerUid` and `createdAt` are immutable on update.
4. **Relational Existence (No Orphaned Writes)**:
   - `milestones` and `allocations` verify `exists(/databases/$(database)/documents/projects/$(incoming().projectId))` on create.
   - `projects` and `subscriptions` and `invoices` verify `exists(/databases/$(database)/documents/customers/$(incoming().customerId))` on create.
   - `payments` verify both the parent `invoiceId` and `customerId` exist on create.
5. **Double-Entry Accounting Invariant**: Every `journalEntries` document enforces `totalDebit > 0 && totalDebit == totalCredit` and `lines.size() >= 2 && lines.size() <= 30`.
6. **Terminal State Locking**: Once an `invoice` reaches `status == 'Paid'` or a `payroll` reaches `status == 'Paid'` or a `journalEntry` reaches `status == 'Reversed'`, non-admin updates are blocked.
7. **PII Isolation & Query Enforcement**: No blanket `allow list: if isSignedIn();` rules. Every `allow list` validates `isAdminByEmail() || resource.data.ownerUid == request.auth.uid` (or `resource.data.uid == request.auth.uid` for `staffUsers`).
8. **HR Letter & Audit Log Immutability**: `hrLetters` and `auditLogs` forbid ALL `update` and `delete` operations (`allow update: if false; allow delete: if false;`), even for admins.
9. **Admin-Only Letter Configuration**: Only admins (`isAdmin()`) can create or modify `hrLetterConfig` (standard wording templates and authorized signer). `hrLetterCounters` only increments `nextNumber` by exactly `+1` and forbids deletion.
10. **Leave Relational Integrity**: `leaveAssignments` and `employeeLeaves` require valid existing `employeeId` and `leaveTypeId` references on create (`exists(/databases/$(database)/documents/...)`).
11. **Employee Self-Service Isolation**: Employees authenticated via Google (`mobileLoginEnabled == true && mobileLoginEmail == request.auth.token.email.lower()`) can only read their own employee profile, attendance, payslips, loans, leave quotas/requests, and claims, and can only submit new attendance punches, pending leaves, requested advances, or waiting claims targeting their own `employeeId`. Employees cannot approve their own leaves, loans, or claims.
12. **Admin-Only Mobile & Geofence Configuration**: Only admins (`isAdmin()`) can modify `hrMobileConfig` (company name, office coordinates, geofence radius).

## 2. The "Dirty Dozen" Attack Payloads (All Must Return PERMISSION_DENIED)
1. **Unauthenticated Customer Read**: `GET /customers/cust_1` with `auth == null` -> `PERMISSION_DENIED`.
2. **Unverified Email Spoof**: `POST /customers/cust_1` with `auth.token.email == 'mahmoodahmad786@gmail.com'` and `email_verified: false` -> `PERMISSION_DENIED`.
3. **Self-Admin Escalation**: Regular user attempts `SET /admins/{myUid}` -> `PERMISSION_DENIED`.
4. **Role Self-Upgrade**: Regular user updates `/staffUsers/{myUid}` changing `roleId` to `'role_super_admin'` -> `PERMISSION_DENIED`.
5. **Shadow Field Injection**: Create customer with valid fields + `isAdminOverride: true` -> `PERMISSION_DENIED` (`hasOnly` rejects unknown key).
6. **Path Variable Poisoning**: Create project at `/projects/` + 500-char invalid ID with spaces/symbols -> `PERMISSION_DENIED` (`isValidId` fails).
7. **Identity Spoofing on Create**: User A creates invoice with `ownerUid: 'user_B'` -> `PERMISSION_DENIED`.
8. **Immutability Violation**: User A updates invoice changing `createdAt` or `ownerUid` -> `PERMISSION_DENIED`.
9. **Unbalanced Journal Entry**: Post journal entry with `totalDebit: 5000, totalCredit: 4000` -> `PERMISSION_DENIED`.
10. **Orphaned Milestone**: Create milestone with non-existent `projectId: 'proj_fake_999'` -> `PERMISSION_DENIED`.
11. **Terminal State Bypass**: Non-admin attempts to edit a `Paid` invoice amount -> `PERMISSION_DENIED`.
12. **Blanket List Scraping**: Non-admin calls `list` on `staffUsers` without filtering to own UID -> `PERMISSION_DENIED`.
13. **Issued HR Letter Tampering / Deletion**: Admin or user attempts `UPDATE` or `DELETE` on `/hrLetters/lt_1` -> `PERMISSION_DENIED` (`allow update, delete: if false`).
14. **Non-Admin Wording/Signer Tampering**: Non-admin attempts `UPDATE` on `/hrLetterConfig/default` -> `PERMISSION_DENIED`.
15. **Orphaned Employee Leave**: Create `employeeLeaves` record referencing non-existent `employeeId` or `leaveTypeId` -> `PERMISSION_DENIED`.
16. **Invalid Leave Duration**: Create `employeeLeaves` with `daysCount <= 0` or `daysCount > 366` -> `PERMISSION_DENIED`.
17. **Cross-Employee Punch Spoofing**: Employee A creates `attendance` record specifying Employee B's `employeeId` -> `PERMISSION_DENIED`.
18. **Self-Approval on Claim or Leave**: Employee creates or updates `employeeClaims` / `employeeLeaves` with `status: 'Approved'` -> `PERMISSION_DENIED`.
19. **Non-Admin Geofence Tampering**: Regular employee updates `/hrMobileConfig/default` coordinates -> `PERMISSION_DENIED`.

