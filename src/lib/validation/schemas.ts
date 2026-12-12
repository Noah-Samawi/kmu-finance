import { z } from "zod";
import { parseEuroToCents } from "@/domain/money";
import { parseVatRate } from "@/domain/invoice";
import { normalizeCategory } from "@/domain/cash";

// Gemeinsame Zod-Schemas für Client und Server.

/** Betrag als Euro-Eingabe ("12,50") ODER als Cent-Integer -> immer Cent */
export const amountCents = z
  .union([z.number().int(), z.string()])
  .transform((v, ctx) => {
    try {
      return typeof v === "number" ? v : parseEuroToCents(v);
    } catch (e) {
      ctx.addIssue({ code: "custom", message: (e as Error).message });
      return z.NEVER;
    }
  });

export const positiveAmount = amountCents.refine((v) => v > 0, "Betrag muss größer als 0 sein")
  .refine((v) => v <= 1_000_000_000, "Betrag zu hoch (max. 10 Mio. €)");

export const dateStr = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Datum im Format JJJJ-MM-TT");
const optStr = (max = 200) => z.string().trim().max(max).optional().nullable().transform((v) => v || null);

export const loginSchema = z.object({
  email: z.string().trim().toLowerCase().email(),
  password: z.string().min(1).max(200),
});

export const passwordSchema = z.string().min(8, "Passwort: mindestens 8 Zeichen").max(200);

export const tenantCreateSchema = z.object({
  name: z.string().trim().min(2).max(120),
  slug: z.string().trim().toLowerCase().regex(/^[a-z0-9-]{3,50}$/, "Slug: 3–50 Zeichen a-z, 0-9, -"),
  legalName: z.string().trim().min(2).max(200),
  street: z.string().trim().min(2).max(200),
  zip: z.string().trim().min(4).max(10),
  city: z.string().trim().min(2).max(100),
  taxNumber: optStr(),
  vatId: optStr(),
  iban: optStr(),
  bic: optStr(),
  smallBusiness: z.boolean().default(false),
  invoicePrefix: z.string().trim().regex(/^[A-Z0-9]{1,6}$/, "Präfix: 1–6 Großbuchstaben/Ziffern").default("RE"),
  defaultPaymentDays: z.number().int().min(0).max(120).default(14),
  admin: z.object({
    name: z.string().trim().min(2).max(120),
    email: z.string().trim().toLowerCase().email(),
    password: passwordSchema,
  }),
});

export const tenantUpdateSchema = tenantCreateSchema
  .omit({ admin: true, slug: true })
  .partial()
  .extend({ status: z.enum(["ACTIVE", "SUSPENDED", "PENDING", "BLOCKED"]).optional() });

/** Super-Admin: Passwort des ersten Firmen-Admins setzen (leer = zufällig erzeugen) */
export const tenantAdminPasswordSchema = z.object({ password: passwordSchema.optional() });

/** Super-Admin: Firma löschen – Kurzname oder LÖSCHEN zur Bestätigung */
export const tenantDeleteSchema = z.object({ confirm: z.string().trim().min(1, "Bestätigung fehlt").max(80) });

/** Mitarbeiter anlegen: Login nur optional (für Außendienst mit Budget) */
export const employeeCreateSchema = z.object({
  name: z.string().trim().min(2).max(120),
  email: z.string().trim().toLowerCase().email().optional().or(z.literal("")).transform((v) => v || undefined),
  password: passwordSchema.optional(),
  withLogin: z.union([z.boolean(), z.literal("on"), z.literal("true"), z.literal("1")]).optional()
    .transform((v) => v === true || v === "on" || v === "true" || v === "1"),
  // Stammdaten (optional, werden in EmployeeProfile gespeichert)
  phone: optStr(40),
  street: optStr(),
  zip: optStr(10),
  city: optStr(100),
  dateOfBirth: dateStr.optional().nullable(),
  taxId: optStr(20),
  socialSecurityNumber: optStr(20),
  iban: optStr(34),
  jobTitle: optStr(120),
  startDate: dateStr.optional().nullable(),
  monthlyGrossCents: z.preprocess((v) => (v === "" || v == null ? undefined : v), amountCents.optional()),
  branchId: z.string().trim().max(64).optional().nullable().transform((v) => v || null),
}).superRefine((v, ctx) => {
  if (v.withLogin) {
    if (!v.email) ctx.addIssue({ code: "custom", message: "E-Mail für Login fehlt", path: ["email"] });
    if (!v.password) ctx.addIssue({ code: "custom", message: "Passwort für Login fehlt", path: ["password"] });
  }
});

export const employeeUpdateSchema = z.object({
  name: z.string().trim().min(2).max(120).optional(),
  isActive: z.boolean().optional(),
  password: passwordSchema.optional(),
  canEnterCashExpense: z.boolean().optional(),
  canEnterOutlay: z.boolean().optional(),
  canLogin: z.boolean().optional(),
  email: z.string().trim().toLowerCase().email().optional(),
});

/** Lohn auszahlen / überweisen */
export const wagePayoutSchema = z.object({
  amountCents: positiveAmount,
  fund: z.enum(["CASH", "BANK"]),
  bookingDate: dateStr.optional(),
  description: z.string().trim().min(3).max(300).optional(),
  branchId: z.string().trim().max(64).optional().nullable().transform((v) => v || null),
});

export const partnerCreateSchema = z.object({
  name: z.string().trim().min(2).max(120),
  email: z.string().trim().toLowerCase().email(),
  password: passwordSchema,
  canViewReports: z.boolean().default(false),
  canViewBank: z.boolean().default(false),
});

export const partnerUpdateSchema = z.object({
  name: z.string().trim().min(2).max(120).optional(),
  isActive: z.boolean().optional(),
  password: passwordSchema.optional(),
  canViewReports: z.boolean().optional(),
  canViewBank: z.boolean().optional(),
});

const fundingSource = z.enum(["PRIVATE", "BANK", "CASH"], {
  errorMap: () => ({ message: "Bitte Mittelherkunft / Konto auswählen" }),
});
const purpose = z.string().trim().min(3, "Wofür? / Begründung fehlt").max(500);

/** Admin: Gesellschafter-Vorgang buchen (Erstattung läuft separat über partnerRefundSchema) */
/** feste Kategorie (Schlüssel) oder eigene Freitext-Kategorie */
export const expenseCategory = z.string({ required_error: "Bitte Kategorie auswählen" }).transform((v, ctx) => {
  try {
    const c = normalizeCategory(v);
    if (!c) throw new Error("Bitte Kategorie auswählen oder eigene Kategorie eingeben");
    return c;
  } catch (e) {
    ctx.addIssue({ code: "custom", message: (e as Error).message });
    return z.NEVER;
  }
});
/** optionale Filiale / Standort */
export const branchId = z.string().trim().max(64).optional().nullable().transform((v) => v || null);

export const partnerBookSchema = z.object({
  kind: z.enum([
    "DEPOSIT", "OUTLAY", "PURCHASE_CAPITAL", "PURCHASE_BUDGET", "DRAW", "PROFIT", "BUDGET", "BUDGET_RETURN", "BUDGET_SETTLED",
  ]),
  source: fundingSource.optional().nullable(),
  amountCents: positiveAmount,
  purpose,
  bookingDate: dateStr.optional(),
  /** Pflicht bei Einkäufen für die Firma */
  category: expenseCategory.optional().nullable(),
  branchId,
});

/** Gesellschafter: eigene Einlage, Auslage oder Entnahme (Mittelherkunft Pflicht) */
export const partnerSelfBookSchema = z.object({
  kind: z.enum(["DEPOSIT", "OUTLAY", "DRAW"], { errorMap: () => ({ message: "Bitte Vorgang auswählen" }) }),
  source: fundingSource,
  amountCents: positiveAmount,
  purpose,
  bookingDate: dateStr.optional(),
});

/** Admin: Auslagen-Erstattung, explizit einzelnen offenen Auslagen zugeordnet */
export const partnerRefundSchema = z.object({
  source: z.enum(["BANK", "CASH"], { errorMap: () => ({ message: "Bitte Konto für die Auszahlung wählen" }) }),
  purpose,
  items: z.array(z.object({ outlayId: z.string().min(1), amountCents: positiveAmount })).min(1, "Bitte mindestens eine offene Auslage auswählen"),
});

export const outlaySchema = z.object({
  amountCents: positiveAmount,
  description: z.string().trim().min(3, "Wofür?").max(300),
  bookingDate: dateStr.optional(),
});

export const outlayRepaySchema = z.object({
  amountCents: positiveAmount.optional(),
  all: z.boolean().default(false),
  accountKind: z.enum(["CASH", "BANK"]).default("CASH"),
  description: z.string().trim().min(3).max(300),
}).refine((v) => v.all || v.amountCents !== undefined, "Betrag oder 'alles' angeben");

export const letterheadSchema = z.object({
  legalName: z.string().trim().min(2).max(200).optional(),
  street: z.string().trim().min(2).max(200).optional(),
  zip: z.string().trim().min(4).max(10).optional(),
  city: z.string().trim().min(2).max(100).optional(),
  taxNumber: optStr(),
  vatId: optStr(),
  iban: optStr(),
  bic: optStr(),
  invoicePrefix: z.string().trim().regex(/^[A-Z0-9]{1,6}$/).optional(),
  defaultPaymentDays: z.coerce.number().int().min(0).max(120).optional(),
  invoiceFooter: optStr(2000),
  defaultPaymentMethod: z.enum(["TRANSFER", "CASH"]).optional(),
  bankName: optStr(120),
  invoiceEmail: optStr(200),
  website: optStr(200),
  smallBusiness: z.boolean().optional(),
  invoiceTagline: optStr(120),
  ownerName: optStr(120),
  logoDataUrl: z.string().max(2_000_000).optional().nullable(),
});

export const cashExpenseSchema = z.object({
  amountCents: positiveAmount,
  description: z.string().trim().min(3, "Begründung (Wofür?) erforderlich").max(300),
  bookingDate: dateStr.optional(),
});

export const contactSchema = z.object({
  type: z.enum(["CUSTOMER", "SUPPLIER", "BOTH"]).default("CUSTOMER"),
  name: z.string().trim().min(2).max(200),
  email: z.string().trim().toLowerCase().email().optional().nullable().or(z.literal("")).transform((v) => v || null),
  street: optStr(),
  zip: optStr(10),
  city: optStr(100),
  vatId: optStr(30),
  notes: optStr(2000),
});
export const contactUpdateSchema = contactSchema.partial().extend({ archived: z.boolean().optional() });

export const invoiceItemSchema = z.object({
  description: z.string().trim().min(1).max(500),
  quantity: z.union([z.string(), z.number()]).transform((v) => String(v).replace(",", "."))
    .refine((v) => /^\d+(\.\d{1,3})?$/.test(v) && Number(v) > 0, "Menge > 0, max. 3 Nachkommastellen"),
  unit: z.string().trim().min(1).max(20).default("Stk"),
  unitPriceCents: positiveAmount,
  vatRate: z.any().transform((v, ctx) => {
    try {
      return parseVatRate(v);
    } catch (e) {
      ctx.addIssue({ code: "custom", message: (e as Error).message });
      return z.NEVER;
    }
  }),
});

export const invoiceDraftSchema = z.object({
  contactId: z.string().min(1),
  serviceDate: dateStr.optional().nullable(),
  dueDate: dateStr.optional().nullable(),
  notes: optStr(2000),
  paymentMethod: z.enum(["TRANSFER", "CASH"]).optional(),
  items: z.array(invoiceItemSchema).max(200).default([]),
});
export const invoiceDraftUpdateSchema = invoiceDraftSchema.partial();

export const markPaidSchema = z.object({ paidAt: dateStr.optional() });
export const cancelInvoiceSchema = z.object({ reason: z.string().trim().min(3).max(500) });

const accountKind = z.enum(["CASH", "BANK"]).default("CASH");

export const incomeSchema = z.object({
  amountCents: positiveAmount,
  description: z.string().trim().min(2).max(300),
  bookingDate: dateStr.optional(),
  accountKind,
});

/** leere Eingabe = kein Betrag */
const optionalAmount = z.union([z.number().int(), z.string(), z.null()]).optional().transform((v, ctx) => {
  if (v === undefined || v === null || (typeof v === "string" && v.trim() === "")) return null;
  try {
    const n = typeof v === "number" ? v : parseEuroToCents(v);
    if (n < 0) throw new Error("Betrag darf nicht negativ sein");
    if (n > 1_000_000_000) throw new Error("Betrag zu hoch (max. 10 Mio. €)");
    return n;
  } catch (e) {
    ctx.addIssue({ code: "custom", message: (e as Error).message });
    return z.NEVER;
  }
});
const personId = z.string().trim().optional().nullable().transform((v) => v || null);

const vatRateField = z.union([z.number(), z.string(), z.null(), z.undefined()]).optional()
  .transform((v) => {
    if (v === "" || v == null || v === undefined) return 0;
    return parseVatRate(v);
  });
const vatModeField = z.enum(["GROSS", "NET"]).default("GROSS");
const partnerRoleField = z.enum(["FIRMA", "PRIVAT", "GEWINN", "LOHN"]).optional().nullable().transform((v) => v || null);

const percent0to20 = z.union([z.number(), z.string()]).transform((v, ctx) => {
  const n = typeof v === "number" ? v : Number(String(v).replace(",", ".").replace("%", "").trim());
  if (!Number.isFinite(n)) {
    ctx.addIssue({ code: "custom", message: "MwSt.-Satz ungültig" });
    return z.NEVER;
  }
  const p = Math.round(n);
  if (p < 0 || p > 20) {
    ctx.addIssue({ code: "custom", message: "MwSt.-Satz: 0–20 %" });
    return z.NEVER;
  }
  return p;
});

/** Tageseinnahme: zwei freie MwSt.-Sätze × Kasse/Bank, ohne Personenzuordnung */
export const dailyIncomeSchema = z.object({
  bookingDate: dateStr,
  rateAPercent: percent0to20.default(7),
  rateBPercent: percent0to20.default(19),
  cashACents: optionalAmount,
  cashBCents: optionalAmount,
  bankACents: optionalAmount,
  bankBCents: optionalAmount,
  description: z.string().trim().min(2, "Wofür? fehlt").max(300),
  /** optional, wird an den Buchungstext gehängt und ist so suchbar */
  receiptNumber: z.string().trim().max(80).optional().nullable().transform((v) => v || null),
  branchId,
  vatMode: vatModeField,
});

/** Betriebsausgabe (Gastro): Herkunft Kasse/Bank oder Budget; zwei MwSt.-Spalten (0–20 %) */
export const expenseSchema = z.object({
  fund: z.enum(["CASH", "BANK", "BUDGET"], { errorMap: () => ({ message: "Bitte Herkunftskonto wählen" }) }),
  category: expenseCategory,
  rateAPercent: percent0to20.default(7),
  rateBPercent: percent0to20.default(19),
  amountACents: optionalAmount,
  amountBCents: optionalAmount,
  /** Legacy: einzelner Betrag + Satz */
  amountCents: optionalAmount,
  purpose: z.string().trim().min(3, "Wofür? / Begründung fehlt").max(500),
  /** optional, wird an den Buchungstext gehängt und ist so suchbar */
  receiptNumber: z.string().trim().max(80).optional().nullable().transform((v) => v || null),
  bookingDate: dateStr.optional(),
  personId,
  branchId,
  vatRate: vatRateField,
  vatMode: vatModeField,
  partnerRole: partnerRoleField,
}).superRefine((v, ctx) => {
  const hasDual = (v.amountACents != null && v.amountACents > 0) || (v.amountBCents != null && v.amountBCents > 0);
  const hasLegacy = v.amountCents != null && v.amountCents > 0;
  if (!hasDual && !hasLegacy) {
    ctx.addIssue({ code: "custom", message: "Bitte mindestens einen Betrag eingeben", path: ["amountACents"] });
  }
});

/** Buchung löschen (aus allen Ansichten entfernen, Kontostand neu) */
export const removeEntrySchema = z.object({ reason: z.string().trim().min(3, "Grund fehlt (mind. 3 Zeichen)").max(300) });

/** Buchung ändern: Betrag, Zweck, Datum, Filiale, Person und/oder Gesellschafter-Art */
export const editEntrySchema = z.object({
  amountCents: optionalAmount,
  description: z.string().trim().min(2).max(300).optional().nullable().transform((v) => v || null),
  /** nur mitschicken, wenn das Buchungsdatum korrigiert wird */
  bookingDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Datum im Format JJJJ-MM-TT").optional(),
  reason: z.string().trim().min(3, "Grund der Änderung fehlt (mind. 3 Zeichen)").max(300),
  branchId: z.string().trim().max(64).optional().nullable(),
  personId: z.string().trim().max(64).optional().nullable(),
  /** undefined = nicht anfassen; null = Rolle löschen; FIRMA/PRIVAT/GEWINN/LOHN = setzen */
  partnerRole: z.enum(["FIRMA", "PRIVAT", "GEWINN", "LOHN"]).nullish(),
  vatRate: vatRateField.optional(),
  vatMode: z.enum(["GROSS", "NET"]).optional(),
}).refine(
  (v) => v.amountCents !== null || v.description !== null || v.bookingDate !== undefined || v.branchId !== undefined
    || v.personId !== undefined || v.partnerRole !== undefined || v.vatRate !== undefined,
  "Bitte Betrag, Verwendungszweck, Datum, Filiale, Person oder MwSt. ändern",
);

export const branchSchema = z.object({
  name: z.string().trim().min(2, "Name der Filiale (mind. 2 Zeichen)").max(60),
  city: z.string().trim().max(80).optional().nullable().transform((v) => v || null),
});
export const branchUpdateSchema = branchSchema.partial().extend({ isActive: z.boolean().optional() });

/** Bestandskorrektur zum Stichtag: neuer Ist-Bestand statt Differenz */
export const balanceCorrectionSchema = z.object({
  accountKind: z.enum(["CASH", "BANK"]),
  date: dateStr,
  actualCents: z.union([z.number().int(), z.string()]).transform((v, ctx) => {
    try {
      return typeof v === "number" ? v : parseEuroToCents(v);
    } catch (e) {
      ctx.addIssue({ code: "custom", message: (e as Error).message });
      return z.NEVER;
    }
  }),
  description: z.string().trim().min(10, "Begründung Pflicht (mindestens 10 Zeichen)").max(500),
});

export const allocationSchema = z.object({
  employeeId: z.string().min(1),
  amountCents: positiveAmount,
  description: z.string({ required_error: "Verwendungszweck (Wofür?) erforderlich" })
    .trim().min(3, "Verwendungszweck (Wofür?) erforderlich").max(300),
  accountKind,
});

export const accountAdjustSchema = z.object({
  accountKind,
  amountCents: z.union([z.number().int(), z.string()]).transform((v, ctx) => {
    try {
      const n = typeof v === "number" ? v : parseEuroToCents(v);
      if (n === 0) {
        ctx.addIssue({ code: "custom", message: "Betrag darf nicht 0 sein" });
        return z.NEVER;
      }
      return n;
    } catch (e) {
      ctx.addIssue({ code: "custom", message: (e as Error).message });
      return z.NEVER;
    }
  }),
  description: z.string().trim().min(3, "Begründung (Wofür?) erforderlich").max(300),
});

export const adjustSchema = z.object({
  toZero: z.boolean().default(false),
  amountCents: positiveAmount.optional(),
  description: z.string().trim().min(3, "Begründung (Wofür?) erforderlich").max(300),
}).refine((v) => v.toZero || v.amountCents !== undefined, "Betrag oder 'auf 0 setzen' angeben");

export const resetBudgetSchema = z.object({
  description: z.string().trim().min(3, "Begründung (Wofür?) erforderlich").max(300),
});

export const returnSchema = z.object({
  all: z.boolean().default(false),
  amountCents: positiveAmount.optional(),
  description: z.string().trim().min(3, "Begründung (Wofür?) erforderlich").max(300),
  accountKind,
}).refine((v) => v.all || v.amountCents !== undefined, "Betrag oder 'alles' angeben");

export const reverseSchema = z.object({ reason: z.string().trim().min(3).max(300) });

const payKind = z.enum(["CASH", "BANK", "UNPAID"], {
  errorMap: () => ({ message: "Bitte wählen, wie die Rechnung bezahlt wurde: Bar (Kasse), Karte/Überweisung (Bankkonto) oder noch nicht bezahlt" }),
});

/** Eingangsrechnung / Quittung: Lieferant, Betrag, Zahlungskanal (Pflicht), Filiale */
export const incomingBillSchema = z.object({
  supplier: z.string().trim().min(2, "Lieferant / Rechnungsherkunft fehlt").max(120),
  amountCents: positiveAmount,
  paidCents: optionalAmount,
  payKind,
  category: expenseCategory,
  purpose: z.string().trim().max(500).optional().nullable().transform((v) => v?.trim() || null),
  bookingDate: dateStr.optional(),
  branchId,
});

export const payIncomingBillSchema = z.object({
  payKind: z.enum(["CASH", "BANK"], {
    errorMap: () => ({ message: "Bitte Zahlungskanal wählen: Bar (Kasse) oder Karte/Überweisung (Bankkonto)" }),
  }),
  paidCents: optionalAmount,
  bookingDate: dateStr.optional(),
  branchId,
});

export const cancelIncomingBillSchema = z.object({
  reason: z.string().trim().min(3, "Grund fehlt (mind. 3 Zeichen)").max(300),
});

export const receiptFieldsSchema = z.object({
  amountCents: positiveAmount,
  merchant: z.string().trim().min(1).max(200),
  description: optStr(500),
  receiptDate: dateStr,
  branchId,
  asOutlay: z.union([z.boolean(), z.string()]).optional()
    .transform((v) => v === true || v === "true" || v === "1" || v === "on"),
  vatRate: z.any().optional().nullable()
    .transform((v, ctx) => {
      if (v == null || v === "" || Number.isNaN(v)) return null;
      try {
        return parseVatRate(v);
      } catch (e) {
        ctx.addIssue({ code: "custom", message: (e as Error).message });
        return z.NEVER;
      }
    }),
});

export const reviewSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("approve") }),
  z.object({ action: z.literal("reject"), reason: z.string().trim().min(3).max(300) }),
]);

export const rangeSchema = z.object({
  from: dateStr,
  to: dateStr, // inklusive
  employeeId: z.string().optional(),
  /** Filial-ID oder "none" (ohne Filiale). Leer = alle Filialen. */
  branch: z.string().max(64).optional().transform((v) => v?.trim() || undefined),
});

export const closingSchema = z.object({
  periodType: z.enum(["DAY", "MONTH"]),
  period: z.string(), // "2026-10-06" oder "2026-10"
});

export const hrProfileSchema = z.object({
  dateOfBirth: dateStr.optional().nullable(),
  nationality: optStr(80),
  street: optStr(),
  zip: optStr(10),
  city: optStr(100),
  taxId: optStr(20),
  socialSecurityNumber: optStr(20),
  taxClass: z.coerce.number().int().min(1).max(6).default(1),
  childAllowances: z.coerce.number().int().min(0).max(10).default(0),
  churchTax: z.enum(["NONE", "EIGHT", "NINE"]).default("NONE"),
  healthInsuranceName: optStr(120),
  kvAdditionalBp: z.coerce.number().int().min(0).max(3000).default(250),
  iban: optStr(34),
  bic: optStr(11),
  jobTitle: optStr(120),
  startDate: dateStr.optional().nullable(),
  weeklyHours: z.string().trim().max(8).optional().nullable(),
  hourlyRateCents: z.preprocess((v) => (v === "" || v == null ? undefined : v), amountCents.optional()),
  hoursPerMonth: z.string().trim().max(12).optional().nullable(),
  monthlyGrossCents: z.preprocess((v) => (v === "" || v == null ? undefined : v), amountCents.optional()),
  notes: optStr(4000),
});

export const payslipCreateSchema = z.object({
  year: z.coerce.number().int().min(2020).max(2100),
  month: z.coerce.number().int().min(1).max(12),
  hoursWorked: z.preprocess((v) => (v === "" || v == null ? undefined : v), z.coerce.number().min(0).max(744).optional()),
  hourlyRateCents: z.preprocess((v) => (v === "" || v == null ? undefined : v), amountCents.optional()),
  grossCents: positiveAmount.optional(),
});
