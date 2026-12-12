-- Monatliche Fixkosten (Erinnerung auf der Übersicht). Abhaken bucht kein Geld.
CREATE TABLE IF NOT EXISTS "FixedCost" (
  "id" text PRIMARY KEY NOT NULL,
  "tenantId" text NOT NULL REFERENCES "Tenant"("id"),
  "companyId" text NOT NULL REFERENCES "Company"("id"),
  "name" text NOT NULL,
  "expectedCents" integer,
  "category" text,
  "employeeId" text REFERENCES "User"("id"),
  "active" boolean NOT NULL DEFAULT true,
  "createdById" text NOT NULL REFERENCES "User"("id"),
  "createdAt" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "FixedCost_tenant_idx" ON "FixedCost" ("tenantId", "active");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "FixedCostMark" (
  "id" text PRIMARY KEY NOT NULL,
  "tenantId" text NOT NULL REFERENCES "Tenant"("id"),
  "fixedCostId" text NOT NULL REFERENCES "FixedCost"("id") ON DELETE CASCADE,
  "periodMonth" text NOT NULL,
  "createdById" text NOT NULL REFERENCES "User"("id"),
  "createdAt" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "FixedCostMark_cost_month_key" ON "FixedCostMark" ("fixedCostId", "periodMonth");
--> statement-breakpoint
ALTER TABLE "FixedCost" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "FixedCost" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "FixedCostMark" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "FixedCostMark" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
DROP POLICY IF EXISTS tenant_isolation ON "FixedCost";
--> statement-breakpoint
CREATE POLICY tenant_isolation ON "FixedCost"
  USING ("tenantId" = app_tenant() OR app_role() = 'SUPER_ADMIN')
  WITH CHECK ("tenantId" = app_tenant());
--> statement-breakpoint
DROP POLICY IF EXISTS tenant_isolation ON "FixedCostMark";
--> statement-breakpoint
CREATE POLICY tenant_isolation ON "FixedCostMark"
  USING ("tenantId" = app_tenant() OR app_role() = 'SUPER_ADMIN')
  WITH CHECK ("tenantId" = app_tenant());
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "FixedCost" TO app_user_role;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "FixedCostMark" TO app_user_role;
--> statement-breakpoint
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'kmu_app') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON "FixedCost" TO kmu_app;
    GRANT SELECT, INSERT, UPDATE, DELETE ON "FixedCostMark" TO kmu_app;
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
