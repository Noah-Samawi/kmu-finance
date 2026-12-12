// =====================================================================
// Datenbankschema (Drizzle ORM / PostgreSQL)
// 1:1-Umsetzung des ursprünglichen Prisma-Modells.
//
// Grundprinzipien:
//  1. Jede fachliche Tabelle hat tenantId  -> Mandantentrennung
//  2. Geld immer als Integer in Cent       -> keine Rundungsfehler
//  3. Salden werden NIE gespeichert, sondern aus LedgerEntry summiert
//  4. Buchungen werden nie gelöscht/geändert, nur storniert (GoBD)
// =====================================================================
import {
  pgTable, pgEnum, text, integer, boolean, timestamp, jsonb, numeric,
  uniqueIndex, index, primaryKey, type AnyPgColumn,
} from "drizzle-orm/pg-core";
import { randomUUID } from "node:crypto";

const id = () => text("id").primaryKey().$defaultFn(() => randomUUID());
const createdAt = () => timestamp("createdAt", { withTimezone: true }).notNull().defaultNow();
const updatedAt = () =>
  timestamp("updatedAt", { withTimezone: true }).notNull().defaultNow().$onUpdate(() => new Date());

// ---------------------------------------------------------------------
// ENUMS
// ---------------------------------------------------------------------
export const roleEnum = pgEnum("Role", [
  "SUPER_ADMIN",
  "ADMIN", // legacy – nach Backfill → TENANT_OWNER
  "TENANT_OWNER",
  "COMPANY_ADMIN",
  "EMPLOYEE",
  "PARTNER",
]);
export const tenantStatusEnum = pgEnum("TenantStatus", ["ACTIVE", "SUSPENDED", "PENDING", "BLOCKED"]);
export const contactTypeEnum = pgEnum("ContactType", ["CUSTOMER", "SUPPLIER", "BOTH"]);
// "Überfällig" wird NICHT gespeichert: OPEN && dueDate < heute
export const invoiceStatusEnum = pgEnum("InvoiceStatus", ["DRAFT", "OPEN", "PAID", "CANCELED"]);
export const ledgerTypeEnum = pgEnum("LedgerType", [
  "INCOME_INVOICE", // Pool +            (bezahlte Rechnung)
  "INCOME_MANUAL",  // Pool +            (manuelle Einnahme)
  "ALLOCATION",     // Pool -, Wallet +  (Budget an Mitarbeiter)
  "RECEIPT",        // Wallet -          (Beleg eingereicht)
  "ADJUSTMENT",     // Wallet -          (Ausgabe ohne Beleg)
  "RETURN",         // Wallet -, Pool +  (Restgeld zurück)
  "REVERSAL",       // negierte Deltas einer anderen Buchung
  "CASH_WITHDRAWAL", // Bank -, Kasse +  (Geldautomat, kein Aufwand)
  "ACCOUNT_ADJUST", // manuelle Korrektur Kasse oder Bank
  "EMPLOYEE_OUTLAY", // Anspruch MA +   (privates Geld für Firma)
  "OUTLAY_REPAY",    // Anspruch MA -, Kasse/Bank - (Erstattung)
  "PARTNER_DEPOSIT", // Einlage Gesellschafter
  "PARTNER_DRAW",    // Entnahme Gesellschafter
  "PARTNER_PROFIT",  // Gewinnanteil
  "PARTNER_OUTLAY",        // Vorgelegtes Geld Gesellschafter + (eigene Tasche)
  "PARTNER_OUTLAY_REFUND", // Vorgelegtes Geld -, Kasse/Bank - (gezielte Erstattung)
  "PARTNER_EXPENSE",       // Kasse/Bank - (Gesellschafter zahlt mit Firmenmitteln)
  "EXPENSE",               // Betriebsausgabe mit Kategorie: Kasse/Bank -, Budget - oder Kapital -
]);
export const paymentMethodEnum = pgEnum("PaymentMethod", ["TRANSFER", "CASH"]);
export const accountKindEnum = pgEnum("AccountKind", ["CASH", "BANK"]);
export const hrDocKindEnum = pgEnum("HrDocKind", ["ID", "CONTRACT", "TIMESHEET", "TAX", "PAYSLIP", "OTHER"]);
export const reconcileStatusEnum = pgEnum("ReconcileStatus", ["GREEN", "RED", "CASH_WITHDRAWAL", "BOOKED"]);
export const churchTaxEnum = pgEnum("ChurchTax", ["NONE", "EIGHT", "NINE"]);
export const fundingSourceEnum = pgEnum("FundingSource", ["PRIVATE", "BANK", "CASH"]);
export const partnerBookingKindEnum = pgEnum("PartnerBookingKind", [
  "DEPOSIT", "OUTLAY", "DRAW", "PROFIT", "BUDGET", "BUDGET_RETURN", "BUDGET_SETTLED", "OUTLAY_REFUND",
  "PURCHASE_CAPITAL", "PURCHASE_BUDGET",
]);
export const receiptStatusEnum = pgEnum("ReceiptStatus", ["SUBMITTED", "APPROVED", "REJECTED"]);
/** DATEV-ähnliche Firmen-Belegablage (unabhängig von Mitarbeiter-Receipt) */
export const belegStatusEnum = pgEnum("BelegStatus", ["INBOX", "FILED", "TRASH"]);
export const belegDocTypeEnum = pgEnum("BelegDocType", ["CASH", "INCOMING_INVOICE", "OUTGOING_INVOICE", "OTHER"]);
export const belegOcrStatusEnum = pgEnum("BelegOcrStatus", ["PENDING", "DONE", "FAILED"]);
export const periodTypeEnum = pgEnum("PeriodType", ["DAY", "MONTH"]);

// ---------------------------------------------------------------------
// MANDANT & BENUTZER
// ---------------------------------------------------------------------
export const tenants = pgTable("Tenant", {
  id: id(),
  name: text("name").notNull(),
  slug: text("slug").notNull().unique(),
  status: tenantStatusEnum("status").notNull().default("ACTIVE"),
  // Pflichtangaben für Rechnungen (§ 14 UStG)
  legalName: text("legalName").notNull(),
  street: text("street").notNull(),
  zip: text("zip").notNull(),
  city: text("city").notNull(),
  country: text("country").notNull().default("DE"),
  taxNumber: text("taxNumber"),
  vatId: text("vatId"),
  iban: text("iban"),
  bic: text("bic"),
  smallBusiness: boolean("smallBusiness").notNull().default(false), // § 19 UStG
  invoicePrefix: text("invoicePrefix").notNull().default("RE"),
  defaultPaymentDays: integer("defaultPaymentDays").notNull().default(14),
  logoKey: text("logoKey"),
  invoiceFooter: text("invoiceFooter"),
  defaultPaymentMethod: paymentMethodEnum("defaultPaymentMethod").notNull().default("TRANSFER"),
  bankName: text("bankName"),
  invoiceEmail: text("invoiceEmail"),
  website: text("website"),
  invoiceTagline: text("invoiceTagline"),
  ownerName: text("ownerName"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const users = pgTable("User", {
  id: id(),
  tenantId: text("tenantId").references(() => tenants.id), // null nur bei SUPER_ADMIN
  email: text("email").notNull().unique(),
  passwordHash: text("passwordHash").notNull(),
  name: text("name").notNull(),
  role: roleEnum("role").notNull(),
  isActive: boolean("isActive").notNull().default(true),
  canEnterCashExpense: boolean("canEnterCashExpense").notNull().default(false),
  canEnterOutlay: boolean("canEnterOutlay").notNull().default(true),
  canViewReports: boolean("canViewReports").notNull().default(false),
  canViewBank: boolean("canViewBank").notNull().default(false),
  /** false = kein Login (z. B. Küchenhilfe nur für Lohn/Personalakte) */
  canLogin: boolean("canLogin").notNull().default(true),
  /** TOTP-Geheimnis (Base32); nur gesetzt wenn 2FA eingerichtet */
  totpSecret: text("totpSecret"),
  totpEnabled: boolean("totpEnabled").notNull().default(false),
  totpVerifiedAt: timestamp("totpVerifiedAt", { withTimezone: true }),
  lastLoginAt: timestamp("lastLoginAt", { withTimezone: true }),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [index("User_tenant_role_idx").on(t.tenantId, t.role)]);

export const sessions = pgTable("Session", {
  id: id(),
  userId: text("userId").notNull().references(() => users.id, { onDelete: "cascade" }),
  tokenHash: text("tokenHash").notNull().unique(), // nur Hash, nie den Token
  expiresAt: timestamp("expiresAt", { withTimezone: true }).notNull(),
  createdAt: createdAt(),
}, (t) => [index("Session_user_idx").on(t.userId)]);

export const passwordResetTokens = pgTable("PasswordResetToken", {
  id: id(),
  userId: text("userId").notNull().references(() => users.id, { onDelete: "cascade" }),
  tokenHash: text("tokenHash").notNull().unique(),
  expiresAt: timestamp("expiresAt", { withTimezone: true }).notNull(),
  usedAt: timestamp("usedAt", { withTimezone: true }),
  createdAt: createdAt(),
}, (t) => [index("PasswordResetToken_user_idx").on(t.userId)]);

/** Rechtliche Firma unter einem Tenant-Konto (Briefkopf, Steuernummern, …) */
export const companies = pgTable("Company", {
  id: id(),
  tenantId: text("tenantId").notNull().references(() => tenants.id),
  name: text("name").notNull(),
  slug: text("slug").notNull(),
  isActive: boolean("isActive").notNull().default(true),
  legalName: text("legalName").notNull(),
  street: text("street").notNull(),
  zip: text("zip").notNull(),
  city: text("city").notNull(),
  country: text("country").notNull().default("DE"),
  taxNumber: text("taxNumber"),
  vatId: text("vatId"),
  iban: text("iban"),
  bic: text("bic"),
  smallBusiness: boolean("smallBusiness").notNull().default(false),
  invoicePrefix: text("invoicePrefix").notNull().default("RE"),
  defaultPaymentDays: integer("defaultPaymentDays").notNull().default(14),
  logoKey: text("logoKey"),
  invoiceFooter: text("invoiceFooter"),
  defaultPaymentMethod: paymentMethodEnum("defaultPaymentMethod").notNull().default("TRANSFER"),
  bankName: text("bankName"),
  invoiceEmail: text("invoiceEmail"),
  website: text("website"),
  invoiceTagline: text("invoiceTagline"),
  ownerName: text("ownerName"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [
  uniqueIndex("Company_tenant_slug_key").on(t.tenantId, t.slug),
  index("Company_tenant_idx").on(t.tenantId),
]);

// Filialen / Standorte einer Firma (Konten laufen zentral, Auswertung je Filiale)
export const branches = pgTable("Branch", {
  id: id(),
  tenantId: text("tenantId").notNull().references(() => tenants.id),
  companyId: text("companyId").notNull().references(() => companies.id),
  name: text("name").notNull(),
  city: text("city"),
  isActive: boolean("isActive").notNull().default(true),
  createdAt: createdAt(),
});

/** Zuordnung User ↔ Tenant/Company/Branch */
export const memberships = pgTable("Membership", {
  id: id(),
  tenantId: text("tenantId").notNull().references(() => tenants.id),
  userId: text("userId").notNull().references(() => users.id, { onDelete: "cascade" }),
  companyId: text("companyId").references(() => companies.id, { onDelete: "cascade" }),
  branchId: text("branchId").references(() => branches.id, { onDelete: "set null" }),
  role: roleEnum("role").notNull(),
  isActive: boolean("isActive").notNull().default(true),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [
  index("Membership_tenant_user_idx").on(t.tenantId, t.userId),
  index("Membership_company_idx").on(t.companyId),
]);

// ---------------------------------------------------------------------
// MODUL A: KUNDEN & RECHNUNGEN
// ---------------------------------------------------------------------
export const contacts = pgTable("Contact", {
  id: id(),
  tenantId: text("tenantId").notNull().references(() => tenants.id),
  companyId: text("companyId").notNull().references(() => companies.id),
  type: contactTypeEnum("type").notNull().default("CUSTOMER"),
  name: text("name").notNull(),
  email: text("email"),
  street: text("street"),
  zip: text("zip"),
  city: text("city"),
  country: text("country").notNull().default("DE"),
  vatId: text("vatId"),
  notes: text("notes"),
  archived: boolean("archived").notNull().default(false),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [index("Contact_tenant_name_idx").on(t.tenantId, t.name)]);

// Fortlaufende Nummer je Mandant und Jahr (atomar per UPSERT ... RETURNING)
export const invoiceSequences = pgTable("InvoiceSequence", {
  tenantId: text("tenantId").notNull().references(() => tenants.id),
  companyId: text("companyId").references(() => companies.id),
  year: integer("year").notNull(),
  next: integer("next").notNull().default(1),
}, (t) => [primaryKey({ columns: [t.tenantId, t.year] })]);

export const invoices = pgTable("Invoice", {
  id: id(),
  tenantId: text("tenantId").notNull().references(() => tenants.id),
  companyId: text("companyId").notNull().references(() => companies.id),
  contactId: text("contactId").notNull().references(() => contacts.id),
  number: text("number"), // "RE-2026-0001", erst bei DRAFT -> OPEN
  status: invoiceStatusEnum("status").notNull().default("DRAFT"),
  issueDate: timestamp("issueDate", { withTimezone: true }),
  serviceDate: timestamp("serviceDate", { withTimezone: true }),
  dueDate: timestamp("dueDate", { withTimezone: true }),
  paidAt: timestamp("paidAt", { withTimezone: true }),
  recipientSnapshot: jsonb("recipientSnapshot"),
  netCents: integer("netCents").notNull().default(0),
  vatCents: integer("vatCents").notNull().default(0),
  grossCents: integer("grossCents").notNull().default(0),
  notes: text("notes"),
  paymentMethod: paymentMethodEnum("paymentMethod").notNull().default("TRANSFER"),
  pdfKey: text("pdfKey"),
  cancelsInvoiceId: text("cancelsInvoiceId").unique().references((): AnyPgColumn => invoices.id),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [
  uniqueIndex("Invoice_tenant_number_key").on(t.tenantId, t.number),
  index("Invoice_tenant_status_due_idx").on(t.tenantId, t.status, t.dueDate),
  index("Invoice_tenant_contact_idx").on(t.tenantId, t.contactId),
]);

export const invoiceItems = pgTable("InvoiceItem", {
  id: id(),
  invoiceId: text("invoiceId").notNull().references(() => invoices.id, { onDelete: "cascade" }),
  position: integer("position").notNull(),
  description: text("description").notNull(),
  quantity: numeric("quantity", { precision: 12, scale: 3 }).notNull(),
  unit: text("unit").notNull().default("Stk"),
  unitPriceCents: integer("unitPriceCents").notNull(), // netto
  vatRate: integer("vatRate").notNull(), // Basispunkte: 1900 = 19 %
  lineNetCents: integer("lineNetCents").notNull(),
  lineVatCents: integer("lineVatCents").notNull(),
}, (t) => [index("InvoiceItem_invoice_idx").on(t.invoiceId)]);

// ---------------------------------------------------------------------
// MODUL C: BELEGE
// ---------------------------------------------------------------------
export const receipts = pgTable("Receipt", {
  id: id(),
  tenantId: text("tenantId").notNull().references(() => tenants.id),
  companyId: text("companyId").notNull().references(() => companies.id),
  employeeId: text("employeeId").notNull().references(() => users.id),
  amountCents: integer("amountCents").notNull(),
  vatRate: integer("vatRate"),
  merchant: text("merchant").notNull(),
  description: text("description"),
  receiptDate: timestamp("receiptDate", { withTimezone: true }).notNull(),
  fileKey: text("fileKey").notNull(),
  fileMime: text("fileMime").notNull(),
  fileSha256: text("fileSha256").notNull(),
  status: receiptStatusEnum("status").notNull().default("SUBMITTED"),
  reviewedById: text("reviewedById").references(() => users.id),
  reviewedAt: timestamp("reviewedAt", { withTimezone: true }),
  rejectReason: text("rejectReason"),
  branchId: text("branchId").references(() => branches.id),
  createdAt: createdAt(),
}, (t) => [
  uniqueIndex("Receipt_tenant_sha_key").on(t.tenantId, t.fileSha256),
  index("Receipt_tenant_emp_date_idx").on(t.tenantId, t.employeeId, t.receiptDate),
  index("Receipt_tenant_status_idx").on(t.tenantId, t.status),
]);

// ---------------------------------------------------------------------
// MODUL D: ABSCHLÜSSE
// ---------------------------------------------------------------------
export const periodClosings = pgTable("PeriodClosing", {
  id: id(),
  tenantId: text("tenantId").notNull().references(() => tenants.id),
  companyId: text("companyId").references(() => companies.id),
  periodType: periodTypeEnum("periodType").notNull(),
  periodStart: timestamp("periodStart", { withTimezone: true }).notNull(),
  periodEnd: timestamp("periodEnd", { withTimezone: true }).notNull(),
  totals: jsonb("totals").notNull(),
  closedById: text("closedById").notNull().references(() => users.id),
  closedAt: timestamp("closedAt", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [uniqueIndex("PeriodClosing_unique").on(t.tenantId, t.periodType, t.periodStart)]);

// ---------------------------------------------------------------------
// MODUL B + C: HAUPTBUCH
// Saldo Pool   = SUM(poolDeltaCents)   je Mandant
// Saldo Wallet = SUM(walletDeltaCents) je Mitarbeiter
// ---------------------------------------------------------------------
export const ledgerEntries = pgTable("LedgerEntry", {
  id: id(),
  tenantId: text("tenantId").notNull().references(() => tenants.id),
  companyId: text("companyId").notNull().references(() => companies.id),
  type: ledgerTypeEnum("type").notNull(),
  poolDeltaCents: integer("poolDeltaCents").notNull().default(0),
  cashDeltaCents: integer("cashDeltaCents").notNull().default(0),
  bankDeltaCents: integer("bankDeltaCents").notNull().default(0),
  claimDeltaCents: integer("claimDeltaCents").notNull().default(0),
  partnerDeltaCents: integer("partnerDeltaCents").notNull().default(0),
  accountKind: accountKindEnum("accountKind"),
  walletDeltaCents: integer("walletDeltaCents").notNull().default(0),
  bookingDate: timestamp("bookingDate", { withTimezone: true }).notNull().defaultNow(),
  description: text("description"),
  employeeId: text("employeeId").references(() => users.id),
  createdById: text("createdById").notNull().references(() => users.id),
  // Herkunft – unique verhindert Doppelbuchung derselben Quelle
  invoiceId: text("invoiceId").unique().references(() => invoices.id),
  receiptId: text("receiptId").unique().references(() => receipts.id),
  reversalOfId: text("reversalOfId").unique().references((): AnyPgColumn => ledgerEntries.id),
  closingId: text("closingId").references(() => periodClosings.id),
  /** Ausgaben-Kategorie (EXPENSE_CATEGORIES) */
  category: text("category"),
  /** verbindet Teilbuchungen einer Bewegung (z. B. Tageseinnahme Kasse + Bank) */
  batchId: text("batchId"),
  /** Filiale / Standort (optional; null = zentrale Verwaltungskosten). Bestände je Filiale = SUM der Deltas. */
  branchId: text("branchId").references(() => branches.id),
  /** MwSt.-Satz in Basispunkten (1900 = 19 %), null = nicht erfasst */
  vatRate: integer("vatRate"),
  /**
   * MwSt.-Bewegung: Einnahme +, Ausgabe −.
   * Saldo = SUM(vatCents) ≈ Umsatzsteuer-Schuld (positiv) bzw. Vorsteuer-Überhang (negativ).
   * Kasse/Bank buchen immer den Brutto-Zahlungsbetrag – die MwSt. ist hier nur getrennt ausgewiesen.
   */
  vatCents: integer("vatCents").notNull().default(0),
  /** GROSS = Eingabe inkl. MwSt., NET = Eingabe zzgl. MwSt. */
  vatMode: text("vatMode").$type<"GROSS" | "NET">(),
  /**
   * Bei Zuordnung zu einem Gesellschafter:
   * FIRMA = Betriebsausgabe, GEWINN = Gewinnanteil-Auszahlung, PRIVAT = Kapitalrückzahlung,
   * LOHN = Lohn (Gesellschafter oder Mitarbeiter).
   */
  partnerRole: text("partnerRole").$type<"FIRMA" | "PRIVAT" | "GEWINN" | "LOHN">(),
  createdAt: createdAt(), // KEIN updatedAt: unveränderlich
}, (t) => [
  index("Ledger_tenant_date_idx").on(t.tenantId, t.bookingDate),
  index("Ledger_tenant_emp_date_idx").on(t.tenantId, t.employeeId, t.bookingDate),
  index("Ledger_tenant_type_idx").on(t.tenantId, t.type),
]);

/**
 * Firmen-Belege (DATEV-Prinzip): Upload → Posteingang → prüfen/buchen → Belegablage.
 * Unabhängig von Mitarbeiter-Receipt (Wallet). Kein automatischer Wallet-Abzug.
 */
export const belege = pgTable("Beleg", {
  id: id(),
  tenantId: text("tenantId").notNull().references(() => tenants.id),
  companyId: text("companyId").notNull().references(() => companies.id),
  status: belegStatusEnum("status").notNull().default("INBOX"),
  docType: belegDocTypeEnum("docType").notNull().default("OTHER"),
  branchId: text("branchId").references(() => branches.id),
  /** EXPENSE | INCOME – gesetzt spätestens beim Buchen */
  direction: text("direction").$type<"EXPENSE" | "INCOME">(),
  accountKind: accountKindEnum("accountKind"),
  amountCents: integer("amountCents"),
  vatRate: integer("vatRate"),
  vatCents: integer("vatCents").notNull().default(0),
  vatMode: text("vatMode").$type<"GROSS" | "NET">().default("GROSS"),
  merchant: text("merchant"),
  description: text("description"),
  receiptNumber: text("receiptNumber"),
  category: text("category"),
  bookingDate: timestamp("bookingDate", { withTimezone: true }),
  fileKey: text("fileKey").notNull(),
  fileMime: text("fileMime").notNull(),
  fileName: text("fileName"),
  fileSha256: text("fileSha256").notNull(),
  ocrStatus: belegOcrStatusEnum("ocrStatus").notNull().default("PENDING"),
  ocrJson: jsonb("ocrJson"),
  lines: jsonb("lines").$type<{ amountCents: number; vatRate: number; category?: string | null }[]>(),
  ledgerEntryId: text("ledgerEntryId").unique().references(() => ledgerEntries.id),
  batchId: text("batchId"),
  createdById: text("createdById").notNull().references(() => users.id),
  trashedAt: timestamp("trashedAt", { withTimezone: true }),
  filedAt: timestamp("filedAt", { withTimezone: true }),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [
  index("Beleg_tenant_status_idx").on(t.tenantId, t.status),
  index("Beleg_tenant_date_idx").on(t.tenantId, t.bookingDate),
  index("Beleg_tenant_branch_idx").on(t.tenantId, t.branchId),
  // SHA-Unique nur außerhalb Papierkorb (wie IncomingBill) – in SQL-Migration als Partial-Index
  index("Beleg_tenant_sha_idx").on(t.tenantId, t.fileSha256),
]);

// Beleg zu einer Hauptbuchzeile (z. B. Metro-Einkauf aus der Kasse) – unveränderlich
export const ledgerAttachments = pgTable("LedgerAttachment", {
  id: id(),
  tenantId: text("tenantId").notNull().references(() => tenants.id),
  companyId: text("companyId").references(() => companies.id),
  ledgerEntryId: text("ledgerEntryId").notNull().unique().references(() => ledgerEntries.id),
  fileKey: text("fileKey").notNull(),
  mime: text("mime").notNull(),
  name: text("name").notNull(),
  createdById: text("createdById").notNull().references(() => users.id),
  createdAt: createdAt(),
});

/**
 * "Löschen" und "Ändern" einer Buchung – GoBD-konform: das Original wird per Storno neutralisiert
 * (gleicher Buchungstag), beim Ändern folgt eine Ersatzbuchung. Original + Storno sind danach
 * aus den Ansichten ausgeblendet, bleiben aber im Hauptbuch und Protokoll erhalten.
 */
export const ledgerCorrections = pgTable("LedgerCorrection", {
  id: id(),
  tenantId: text("tenantId").notNull().references(() => tenants.id),
  companyId: text("companyId").references(() => companies.id),
  kind: text("kind").$type<"REMOVE" | "EDIT">().notNull(),
  originalId: text("originalId").notNull().unique().references(() => ledgerEntries.id),
  reversalId: text("reversalId").notNull().unique().references(() => ledgerEntries.id),
  replacementId: text("replacementId").unique().references(() => ledgerEntries.id),
  previousAmountCents: integer("previousAmountCents").notNull(),
  previousDescription: text("previousDescription"),
  reason: text("reason").notNull(),
  createdById: text("createdById").notNull().references(() => users.id),
  createdAt: createdAt(),
});

/** Lieferantenrechnung / Quittung: Zahlungskanal ist Pflicht, Status aus Betrag vs. gezahlt. */
export const incomingBills = pgTable("IncomingBill", {
  id: id(),
  tenantId: text("tenantId").notNull().references(() => tenants.id),
  companyId: text("companyId").notNull().references(() => companies.id),
  supplier: text("supplier").notNull(),
  amountCents: integer("amountCents").notNull(),
  paidCents: integer("paidCents").notNull().default(0),
  /** CASH | BANK | UNPAID – wie die Rechnung bezahlt wurde (nie implizit) */
  payKind: text("payKind").notNull(),
  /** gebuchtes Herkunftskonto, null solange unbezahlt */
  fund: accountKindEnum("fund"),
  category: text("category"),
  purpose: text("purpose"),
  bookingDate: timestamp("bookingDate", { withTimezone: true }).notNull(),
  branchId: text("branchId").references(() => branches.id),
  fileKey: text("fileKey"),
  fileMime: text("fileMime"),
  fileName: text("fileName"),
  fileSha256: text("fileSha256"),
  ledgerEntryId: text("ledgerEntryId").unique().references(() => ledgerEntries.id),
  canceledAt: timestamp("canceledAt", { withTimezone: true }),
  cancelReason: text("cancelReason"),
  createdById: text("createdById").notNull().references(() => users.id),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [
  index("IncomingBill_tenant_date_idx").on(t.tenantId, t.bookingDate),
  index("IncomingBill_tenant_supplier_idx").on(t.tenantId, t.supplier),
]);

// Gesellschafter-Vorgänge mit Mittelherkunft und Begründung (unveränderlich, 1:1 zum Hauptbuch)
export const partnerBookings = pgTable("PartnerBooking", {
  id: id(),
  tenantId: text("tenantId").notNull().references(() => tenants.id),
  companyId: text("companyId").notNull().references(() => companies.id),
  partnerId: text("partnerId").notNull().references(() => users.id),
  kind: partnerBookingKindEnum("kind").notNull(),
  source: fundingSourceEnum("source"),
  amountCents: integer("amountCents").notNull(),
  purpose: text("purpose").notNull(),
  receiptKey: text("receiptKey"),
  receiptMime: text("receiptMime"),
  receiptName: text("receiptName"),
  bookingDate: timestamp("bookingDate", { withTimezone: true }).notNull().defaultNow(),
  ledgerEntryId: text("ledgerEntryId").notNull().unique().references(() => ledgerEntries.id),
  createdById: text("createdById").notNull().references(() => users.id),
  createdAt: createdAt(),
}, (t) => [index("PartnerBooking_tenant_partner_idx").on(t.tenantId, t.partnerId, t.bookingDate)]);

// Explizite Zuordnung: welche Erstattung tilgt welche Auslage mit welchem Betrag
export const partnerOutlayRefunds = pgTable("PartnerOutlayRefund", {
  id: id(),
  tenantId: text("tenantId").notNull().references(() => tenants.id),
  companyId: text("companyId").references(() => companies.id),
  outlayBookingId: text("outlayBookingId").notNull().references(() => partnerBookings.id),
  refundBookingId: text("refundBookingId").notNull().references(() => partnerBookings.id),
  amountCents: integer("amountCents").notNull(),
  createdAt: createdAt(),
}, (t) => [
  index("PartnerOutlayRefund_outlay_idx").on(t.outlayBookingId),
  uniqueIndex("PartnerOutlayRefund_pair_unique").on(t.outlayBookingId, t.refundBookingId),
]);

export const auditLogs = pgTable("AuditLog", {
  id: id(),
  tenantId: text("tenantId").references(() => tenants.id),
  actorId: text("actorId"),
  action: text("action").notNull(),
  entity: text("entity").notNull(),
  entityId: text("entityId").notNull(),
  meta: jsonb("meta"),
  createdAt: createdAt(),
}, (t) => [
  index("Audit_tenant_date_idx").on(t.tenantId, t.createdAt),
  index("Audit_entity_idx").on(t.entity, t.entityId),
]);

export const employeeProfiles = pgTable("EmployeeProfile", {
  id: id(),
  tenantId: text("tenantId").notNull().references(() => tenants.id),
  companyId: text("companyId").references(() => companies.id),
  userId: text("userId").notNull().unique().references(() => users.id, { onDelete: "cascade" }),
  dateOfBirth: timestamp("dateOfBirth", { withTimezone: true }),
  nationality: text("nationality"),
  street: text("street"),
  zip: text("zip"),
  city: text("city"),
  taxId: text("taxId"),
  socialSecurityNumber: text("socialSecurityNumber"),
  taxClass: integer("taxClass").notNull().default(1),
  childAllowances: integer("childAllowances").notNull().default(0),
  churchTax: churchTaxEnum("churchTax").notNull().default("NONE"),
  healthInsuranceName: text("healthInsuranceName"),
  kvAdditionalBp: integer("kvAdditionalBp").notNull().default(250),
  iban: text("iban"),
  bic: text("bic"),
  jobTitle: text("jobTitle"),
  startDate: timestamp("startDate", { withTimezone: true }),
  weeklyHours: numeric("weeklyHours", { precision: 5, scale: 2 }),
  hourlyRateCents: integer("hourlyRateCents").notNull().default(0),
  hoursPerMonth: numeric("hoursPerMonth", { precision: 8, scale: 2 }),
  monthlyGrossCents: integer("monthlyGrossCents").notNull().default(0),
  notes: text("notes"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [index("EmployeeProfile_tenant_idx").on(t.tenantId)]);

export const hrDocuments = pgTable("HrDocument", {
  id: id(),
  tenantId: text("tenantId").notNull().references(() => tenants.id),
  companyId: text("companyId").references(() => companies.id),
  employeeId: text("employeeId").notNull().references(() => users.id, { onDelete: "cascade" }),
  kind: hrDocKindEnum("kind").notNull().default("OTHER"),
  title: text("title").notNull(),
  fileKey: text("fileKey").notNull(),
  fileMime: text("fileMime").notNull(),
  notes: text("notes"),
  createdById: text("createdById").notNull().references(() => users.id),
  createdAt: createdAt(),
}, (t) => [index("HrDocument_tenant_emp_idx").on(t.tenantId, t.employeeId)]);

export const payslips = pgTable("Payslip", {
  id: id(),
  tenantId: text("tenantId").notNull().references(() => tenants.id),
  companyId: text("companyId").references(() => companies.id),
  employeeId: text("employeeId").notNull().references(() => users.id),
  year: integer("year").notNull(),
  month: integer("month").notNull(),
  grossCents: integer("grossCents").notNull(),
  hoursWorked: numeric("hoursWorked", { precision: 8, scale: 2 }),
  hourlyRateCents: integer("hourlyRateCents").notNull().default(0),
  taxClass: integer("taxClass").notNull(),
  childAllowances: integer("childAllowances").notNull().default(0),
  churchTax: churchTaxEnum("churchTax").notNull().default("NONE"),
  rvCents: integer("rvCents").notNull().default(0),
  avCents: integer("avCents").notNull().default(0),
  kvCents: integer("kvCents").notNull().default(0),
  pvCents: integer("pvCents").notNull().default(0),
  wageTaxCents: integer("wageTaxCents").notNull().default(0),
  soliCents: integer("soliCents").notNull().default(0),
  churchTaxCents: integer("churchTaxCents").notNull().default(0),
  netCents: integer("netCents").notNull(),
  pdfKey: text("pdfKey"),
  createdById: text("createdById").notNull().references(() => users.id),
  createdAt: createdAt(),
}, (t) => [
  uniqueIndex("Payslip_emp_period_key").on(t.tenantId, t.employeeId, t.year, t.month),
]);

export const bankStatements = pgTable("BankStatement", {
  id: id(),
  tenantId: text("tenantId").notNull().references(() => tenants.id),
  companyId: text("companyId").notNull().references(() => companies.id),
  periodMonth: text("periodMonth").notNull(),
  fileName: text("fileName").notNull(),
  fileMime: text("fileMime").notNull(),
  fileKey: text("fileKey").notNull(),
  /** SHA-256 der Originaldatei – verhindert Doppel-Import desselben Auszugs */
  fileSha256: text("fileSha256"),
  openingCents: integer("openingCents"),
  closingCents: integer("closingCents"),
  branchId: text("branchId").references(() => branches.id),
  createdById: text("createdById").notNull().references(() => users.id),
  createdAt: createdAt(),
}, (t) => [
  index("BankStatement_tenant_month_idx").on(t.tenantId, t.periodMonth),
  index("BankStatement_tenant_sha_idx").on(t.tenantId, t.fileSha256),
]);

export const bankTransactions = pgTable("BankTransaction", {
  id: id(),
  tenantId: text("tenantId").notNull().references(() => tenants.id),
  companyId: text("companyId").notNull().references(() => companies.id),
  statementId: text("statementId").notNull().references(() => bankStatements.id, { onDelete: "cascade" }),
  bookingDate: timestamp("bookingDate", { withTimezone: true }).notNull(),
  amountCents: integer("amountCents").notNull(),
  payee: text("payee"),
  purpose: text("purpose"),
  iban: text("iban"),
  status: reconcileStatusEnum("status").notNull().default("RED"),
  matchedInvoiceId: text("matchedInvoiceId").references(() => invoices.id),
  matchedReceiptId: text("matchedReceiptId").references(() => receipts.id),
  postedLedgerId: text("postedLedgerId").references(() => ledgerEntries.id),
  /** vorhandene Hauptbuchzeile, die zu diesem Umsatz passt (keine Doppelbuchung) */
  matchedLedgerId: text("matchedLedgerId").references(() => ledgerEntries.id),
  createdAt: createdAt(),
}, (t) => [index("BankTx_tenant_date_idx").on(t.tenantId, t.bookingDate)]);

/** Monatliche Fixkosten-Liste (einmal angelegt, jeden Monat erneut). Lohn: eine Zeile pro Person. */
export const fixedCosts = pgTable("FixedCost", {
  id: id(),
  tenantId: text("tenantId").notNull().references(() => tenants.id),
  companyId: text("companyId").notNull().references(() => companies.id),
  name: text("name").notNull(),
  expectedCents: integer("expectedCents"),
  category: text("category"),
  /** gesetzt = Lohnzeile dieser Person */
  employeeId: text("employeeId").references(() => users.id),
  /** Herkunft: Filiale. Leer = zentral, ohne Filiale. */
  branchId: text("branchId").references(() => branches.id, { onDelete: "set null" }),
  /** Herkunft: Land, frei eingegeben. Leer = keins. */
  country: text("country"),
  active: boolean("active").notNull().default(true),
  createdById: text("createdById").notNull().references(() => users.id),
  createdAt: createdAt(),
}, (t) => [
  index("FixedCost_tenant_idx").on(t.tenantId, t.active),
]);

/** Manuell abgehakt für einen Monat (YYYY-MM). Ohne Zeile zählt nur eine passende Buchung. */
export const fixedCostMarks = pgTable("FixedCostMark", {
  id: id(),
  tenantId: text("tenantId").notNull().references(() => tenants.id),
  fixedCostId: text("fixedCostId").notNull().references(() => fixedCosts.id, { onDelete: "cascade" }),
  periodMonth: text("periodMonth").notNull(),
  /** true = Haken für diesen Monat zurückgenommen, Zeile bleibt rot */
  dismissed: boolean("dismissed").notNull().default(false),
  createdById: text("createdById").notNull().references(() => users.id),
  createdAt: createdAt(),
}, (t) => [
  uniqueIndex("FixedCostMark_cost_month_key").on(t.fixedCostId, t.periodMonth),
]);

// ---------------------------------------------------------------------
// ZEITERFASSUNG, URLAUB, KRANK
// ---------------------------------------------------------------------
/** Eine Schicht: Kommen, Gehen, Pause. Zeiten sind auf volle Minuten gekürzt. */
export const timeEntries = pgTable("TimeEntry", {
  id: id(),
  tenantId: text("tenantId").notNull().references(() => tenants.id),
  companyId: text("companyId").references(() => companies.id),
  employeeId: text("employeeId").notNull().references(() => users.id, { onDelete: "cascade" }),
  startAt: timestamp("startAt", { withTimezone: true }).notNull(),
  /** null = noch da (oder Gehen vergessen) */
  endAt: timestamp("endAt", { withTimezone: true }),
  breakMinutes: integer("breakMinutes").notNull().default(0),
  /** gesetzt = Pause läuft gerade */
  breakStartedAt: timestamp("breakStartedAt", { withTimezone: true }),
  /** Gestempelte Zeit, bleibt nach einer Korrektur stehen. null = von Hand eingetragen. */
  origStartAt: timestamp("origStartAt", { withTimezone: true }),
  origEndAt: timestamp("origEndAt", { withTimezone: true }),
  note: text("note"),
  editedById: text("editedById").references(() => users.id),
  editedAt: timestamp("editedAt", { withTimezone: true }),
  createdById: text("createdById").notNull().references(() => users.id),
  createdAt: createdAt(),
}, (t) => [
  index("TimeEntry_tenant_emp_start_idx").on(t.tenantId, t.employeeId, t.startAt),
]);

/** Urlaub oder Krank, von Tag bis Tag (JJJJ-MM-TT, beide inklusive). */
export const absences = pgTable("Absence", {
  id: id(),
  tenantId: text("tenantId").notNull().references(() => tenants.id),
  companyId: text("companyId").references(() => companies.id),
  employeeId: text("employeeId").notNull().references(() => users.id, { onDelete: "cascade" }),
  /** VACATION | SICK */
  kind: text("kind").notNull(),
  fromDay: text("fromDay").notNull(),
  toDay: text("toDay").notNull(),
  /** REQUESTED (vom Mitarbeiter gemeldet) | APPROVED | REJECTED */
  status: text("status").notNull().default("APPROVED"),
  note: text("note"),
  decidedById: text("decidedById").references(() => users.id),
  decidedAt: timestamp("decidedAt", { withTimezone: true }),
  createdById: text("createdById").notNull().references(() => users.id),
  createdAt: createdAt(),
}, (t) => [
  index("Absence_tenant_emp_from_idx").on(t.tenantId, t.employeeId, t.fromDay),
]);

export type Role = (typeof roleEnum.enumValues)[number];
export type LedgerType = (typeof ledgerTypeEnum.enumValues)[number];
export type InvoiceStatus = (typeof invoiceStatusEnum.enumValues)[number];
export type AccountKind = (typeof accountKindEnum.enumValues)[number];
export type FundingSourceDb = (typeof fundingSourceEnum.enumValues)[number];
export type PartnerBookingKindDb = (typeof partnerBookingKindEnum.enumValues)[number];
