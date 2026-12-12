-- Zeiterfassung (Kommen, Gehen, Pause) sowie Urlaub und Krank. Bucht kein Geld.
CREATE TABLE IF NOT EXISTS "TimeEntry" (
  "id" text PRIMARY KEY NOT NULL,
  "tenantId" text NOT NULL REFERENCES "Tenant"("id"),
  "companyId" text REFERENCES "Company"("id"),
  "employeeId" text NOT NULL REFERENCES "User"("id") ON DELETE CASCADE,
  "startAt" timestamp with time zone NOT NULL,
  "endAt" timestamp with time zone,
  "breakMinutes" integer NOT NULL DEFAULT 0,
  "breakStartedAt" timestamp with time zone,
  "origStartAt" timestamp with time zone,
  "origEndAt" timestamp with time zone,
  "note" text,
  "editedById" text REFERENCES "User"("id"),
  "editedAt" timestamp with time zone,
  "createdById" text NOT NULL REFERENCES "User"("id"),
  "createdAt" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "TimeEntry_end_after_start" CHECK ("endAt" IS NULL OR "endAt" >= "startAt"),
  CONSTRAINT "TimeEntry_break_nonneg" CHECK ("breakMinutes" >= 0)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "TimeEntry_tenant_emp_start_idx" ON "TimeEntry" ("tenantId", "employeeId", "startAt");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "Absence" (
  "id" text PRIMARY KEY NOT NULL,
  "tenantId" text NOT NULL REFERENCES "Tenant"("id"),
  "companyId" text REFERENCES "Company"("id"),
  "employeeId" text NOT NULL REFERENCES "User"("id") ON DELETE CASCADE,
  "kind" text NOT NULL,
  "fromDay" text NOT NULL,
  "toDay" text NOT NULL,
  "status" text NOT NULL DEFAULT 'APPROVED',
  "note" text,
  "decidedById" text REFERENCES "User"("id"),
  "decidedAt" timestamp with time zone,
  "createdById" text NOT NULL REFERENCES "User"("id"),
  "createdAt" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "Absence_kind" CHECK ("kind" IN ('VACATION', 'SICK')),
  CONSTRAINT "Absence_status" CHECK ("status" IN ('REQUESTED', 'APPROVED', 'REJECTED')),
  CONSTRAINT "Absence_range" CHECK ("toDay" >= "fromDay")
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "Absence_tenant_emp_from_idx" ON "Absence" ("tenantId", "employeeId", "fromDay");
--> statement-breakpoint
ALTER TABLE "TimeEntry" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "TimeEntry" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "Absence" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "Absence" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
DROP POLICY IF EXISTS tenant_isolation ON "TimeEntry";
--> statement-breakpoint
CREATE POLICY tenant_isolation ON "TimeEntry"
  USING ("tenantId" = app_tenant() OR app_role() = 'SUPER_ADMIN')
  WITH CHECK ("tenantId" = app_tenant());
--> statement-breakpoint
DROP POLICY IF EXISTS tenant_isolation ON "Absence";
--> statement-breakpoint
CREATE POLICY tenant_isolation ON "Absence"
  USING ("tenantId" = app_tenant() OR app_role() = 'SUPER_ADMIN')
  WITH CHECK ("tenantId" = app_tenant());
--> statement-breakpoint
-- Mitarbeiter sehen und stempeln nur die eigenen Zeilen
DROP POLICY IF EXISTS employee_own_time ON "TimeEntry";
--> statement-breakpoint
CREATE POLICY employee_own_time ON "TimeEntry" AS RESTRICTIVE
  USING (app_role() <> 'EMPLOYEE' OR "employeeId" = app_user());
--> statement-breakpoint
DROP POLICY IF EXISTS employee_own_absence ON "Absence";
--> statement-breakpoint
CREATE POLICY employee_own_absence ON "Absence" AS RESTRICTIVE
  USING (app_role() <> 'EMPLOYEE' OR "employeeId" = app_user());
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "TimeEntry" TO app_user_role;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "Absence" TO app_user_role;
--> statement-breakpoint
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'kmu_app') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON "TimeEntry" TO kmu_app;
    GRANT SELECT, INSERT, UPDATE, DELETE ON "Absence" TO kmu_app;
  END IF;
END $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION purge_tenant(p_tenant text) RETURNS void
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF app_role() IS DISTINCT FROM 'SUPER_ADMIN' THEN
    RAISE EXCEPTION 'only SUPER_ADMIN' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM "Tenant" WHERE id = p_tenant) THEN
    RAISE EXCEPTION 'tenant not found';
  END IF;

  DELETE FROM "TimeEntry" WHERE "tenantId" = p_tenant;
  DELETE FROM "Absence" WHERE "tenantId" = p_tenant;
  DELETE FROM "FixedCostMark" WHERE "tenantId" = p_tenant;
  DELETE FROM "FixedCost" WHERE "tenantId" = p_tenant;
  DELETE FROM "BankTransaction" WHERE "tenantId" = p_tenant;
  DELETE FROM "BankStatement" WHERE "tenantId" = p_tenant;
  DELETE FROM "PartnerOutlayRefund" WHERE "tenantId" = p_tenant;
  DELETE FROM "PartnerBooking" WHERE "tenantId" = p_tenant;
  DELETE FROM "LedgerCorrection" WHERE "tenantId" = p_tenant;
  DELETE FROM "LedgerAttachment" WHERE "tenantId" = p_tenant;
  DELETE FROM "IncomingBill" WHERE "tenantId" = p_tenant;
  DELETE FROM "Payslip" WHERE "tenantId" = p_tenant;
  DELETE FROM "HrDocument" WHERE "tenantId" = p_tenant;
  DELETE FROM "EmployeeProfile" WHERE "tenantId" = p_tenant;
  DELETE FROM "LedgerEntry" WHERE "tenantId" = p_tenant;
  DELETE FROM "PeriodClosing" WHERE "tenantId" = p_tenant;
  DELETE FROM "Receipt" WHERE "tenantId" = p_tenant;
  DELETE FROM "InvoiceItem" WHERE "invoiceId" IN (SELECT id FROM "Invoice" WHERE "tenantId" = p_tenant);
  DELETE FROM "Invoice" WHERE "tenantId" = p_tenant;
  DELETE FROM "InvoiceSequence" WHERE "tenantId" = p_tenant;
  DELETE FROM "Contact" WHERE "tenantId" = p_tenant;
  DELETE FROM "Membership" WHERE "tenantId" = p_tenant;
  DELETE FROM "Branch" WHERE "tenantId" = p_tenant;
  DELETE FROM "Company" WHERE "tenantId" = p_tenant;
  DELETE FROM "AuditLog" WHERE "tenantId" = p_tenant;
  DELETE FROM "PasswordResetToken" WHERE "userId" IN (SELECT id FROM "User" WHERE "tenantId" = p_tenant);
  DELETE FROM "User" WHERE "tenantId" = p_tenant;
  DELETE FROM "Tenant" WHERE id = p_tenant;
END;
$$;
