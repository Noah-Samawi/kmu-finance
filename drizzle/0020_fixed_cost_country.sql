-- Optionales Land an der Fixkosten-Zeile. Keine Buchung.
ALTER TABLE "FixedCost" ADD COLUMN IF NOT EXISTS "country" text;
