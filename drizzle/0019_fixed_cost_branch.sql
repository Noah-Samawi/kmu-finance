-- Herkunft (Filiale) an Fixkosten, und Storno des Monatshakens ohne Geldbuchung.
ALTER TABLE "FixedCost" ADD COLUMN IF NOT EXISTS "branchId" text REFERENCES "Branch"("id") ON DELETE SET NULL;
--> statement-breakpoint
ALTER TABLE "FixedCostMark" ADD COLUMN IF NOT EXISTS "dismissed" boolean NOT NULL DEFAULT false;
