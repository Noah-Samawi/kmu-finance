// Monatliche Fixkosten auf der Übersicht: Liste einmal anlegen, Status je Monat.
// Abhaken ist nur eine Erinnerung und erzeugt keine Buchung.
import { aliasedTable, and, eq, gte, isNull, lt, ne } from "drizzle-orm";
import { z } from "zod";
import { withTenant } from "@/infrastructure/db/tenant-tx";
import { branches, fixedCostMarks, fixedCosts, ledgerEntries, users } from "@/infrastructure/db/schema";
import { conflict, notFound, rule } from "@/domain/errors";
import { fixedCostPaidByBooking, type FixedCostMonthRow, type FixedCostPayment } from "@/domain/fixed-costs";
import { normalizeCategory } from "@/domain/cash";
import { parseEuroToCents } from "@/domain/money";
import { monthKey, monthRange } from "@/domain/period";
import { requireRole, tid, type Ctx } from "./context";
import { audit } from "./ledger-service";
import { defaultCompanyId } from "./companies/resolve-company";
import { assertBranch } from "./branches/assert-branch";
import { notHidden } from "./reports/reports";

export const fixedCostCreateSchema = z.object({
  name: z.string().trim().min(2, "Name fehlt (mind. 2 Zeichen)").max(80),
  expectedCents: z.union([z.number(), z.string(), z.null()]).optional().transform((v, ctx) => {
    if (v === undefined || v === null || v === "") return null;
    try {
      const n = typeof v === "number" ? v : parseEuroToCents(String(v));
      if (n <= 0) throw new Error("Betrag");
      return n;
    } catch {
      ctx.addIssue({ code: "custom", message: "Betrag ungültig" });
      return z.NEVER;
    }
  }),
  category: z.string().trim().max(40).optional().nullable().transform((v) => v || null),
  employeeId: z.string().trim().max(64).optional().nullable().transform((v) => v || null),
  branchId: z.string().trim().max(64).optional().nullable().transform((v) => v || null),
  country: z.string().trim().max(40).optional().nullable().transform((v) => v || null),
});

export const fixedCostMarkSchema = z.object({
  month: z.string().regex(/^\d{4}-\d{2}$/).optional(),
  done: z.boolean(),
});

export async function listFixedCosts(ctx: Ctx, month = monthKey()) {
  requireRole(ctx, "ADMIN");
  if (!/^\d{4}-\d{2}$/.test(month)) throw rule("Monat im Format JJJJ-MM");
  const tenantId = tid(ctx);
  const range = monthRange(month);
  return withTenant(ctx, async (tx) => {
    const items = await tx.select({
      id: fixedCosts.id,
      name: fixedCosts.name,
      expectedCents: fixedCosts.expectedCents,
      category: fixedCosts.category,
      employeeId: fixedCosts.employeeId,
      personName: users.name,
      branchId: fixedCosts.branchId,
      branchName: branches.name,
      country: fixedCosts.country,
    }).from(fixedCosts)
      .leftJoin(users, eq(users.id, fixedCosts.employeeId))
      .leftJoin(branches, eq(branches.id, fixedCosts.branchId))
      .where(and(eq(fixedCosts.tenantId, tenantId), eq(fixedCosts.active, true)))
      .orderBy(fixedCosts.createdAt);

    const marks = await tx.select({
      fixedCostId: fixedCostMarks.fixedCostId,
      dismissed: fixedCostMarks.dismissed,
    }).from(fixedCostMarks)
      .where(and(eq(fixedCostMarks.tenantId, tenantId), eq(fixedCostMarks.periodMonth, month)));
    const markById = new Map(marks.map((m) => [m.fixedCostId, m.dismissed]));
    const paidRows = await loadPayments(tx, tenantId, range);

    const refs = items.map((i) => ({ name: i.name, category: i.category, employeeId: i.employeeId, branchId: i.branchId }));
    const rows: FixedCostMonthRow[] = items.map((i) => {
      const auto = fixedCostPaidByBooking(i, paidRows, refs);
      const dismissed = markById.get(i.id) === true;
      const manual = markById.has(i.id) && !dismissed;
      return { ...i, paid: !dismissed && (manual || auto), manual, auto, dismissed };
    });
    rows.sort((a, b) => Number(a.paid) - Number(b.paid) || a.name.localeCompare(b.name, "de"));
    const openExpectedCents = rows.filter((r) => !r.paid).reduce((s, r) => s + (r.expectedCents ?? 0), 0);
    return { month, rows, openExpectedCents, done: rows.filter((r) => r.paid).length, total: rows.length };
  });
}

async function loadPayments(
  tx: Parameters<Parameters<typeof withTenant>[1]>[0],
  tenantId: string,
  range: { start: Date; end: Date },
): Promise<FixedCostPayment[]> {
  const rev = aliasedTable(ledgerEntries, "fixed_cost_rev");
  return tx.select({
    employeeId: ledgerEntries.employeeId,
    category: ledgerEntries.category,
    partnerRole: ledgerEntries.partnerRole,
    description: ledgerEntries.description,
    cashDeltaCents: ledgerEntries.cashDeltaCents,
    bankDeltaCents: ledgerEntries.bankDeltaCents,
    branchId: ledgerEntries.branchId,
  }).from(ledgerEntries)
    .leftJoin(rev, eq(rev.reversalOfId, ledgerEntries.id))
    .where(and(
      eq(ledgerEntries.tenantId, tenantId),
      gte(ledgerEntries.bookingDate, range.start),
      lt(ledgerEntries.bookingDate, range.end),
      ne(ledgerEntries.type, "REVERSAL"),
      isNull(rev.id),
      notHidden(),
    ));
}

export async function createFixedCost(ctx: Ctx, input: z.infer<typeof fixedCostCreateSchema>) {
  requireRole(ctx, "ADMIN");
  const tenantId = tid(ctx);
  const category = input.employeeId ? "LOHN" : normalizeCategory(input.category);
  return withTenant(ctx, async (tx) => {
    const branchId = await assertBranch(tx, tenantId, input.branchId);
    if (input.employeeId) await assertWagePerson(tx, tenantId, input.employeeId);
    const companyId = await defaultCompanyId(tx, tenantId);
    const [row] = await tx.insert(fixedCosts).values({
      tenantId, companyId, name: input.name, expectedCents: input.expectedCents,
      category, employeeId: input.employeeId, branchId, country: input.country, createdById: ctx.userId,
    }).returning();
    await audit(tx, ctx, "fixed-cost.create", "FixedCost", row.id, { name: row.name, employeeId: row.employeeId, branchId });
    return row;
  });
}

async function assertWagePerson(
  tx: Parameters<Parameters<typeof withTenant>[1]>[0],
  tenantId: string,
  employeeId: string,
  exceptId?: string,
) {
  const person = await tx.query.users.findFirst({
    where: and(eq(users.id, employeeId), eq(users.tenantId, tenantId)),
    columns: { id: true, role: true },
  });
  if (!person || (person.role !== "EMPLOYEE" && person.role !== "PARTNER")) throw notFound("Person");
  const dup = await tx.query.fixedCosts.findFirst({
    where: and(eq(fixedCosts.tenantId, tenantId), eq(fixedCosts.employeeId, employeeId), eq(fixedCosts.active, true)),
    columns: { id: true },
  });
  if (dup && dup.id !== exceptId) throw conflict("Für diese Person gibt es schon eine Lohn-Zeile");
}

export async function updateFixedCost(ctx: Ctx, id: string, input: z.infer<typeof fixedCostCreateSchema>) {
  requireRole(ctx, "ADMIN");
  const tenantId = tid(ctx);
  const category = input.employeeId ? "LOHN" : normalizeCategory(input.category);
  return withTenant(ctx, async (tx) => {
    const branchId = await assertBranch(tx, tenantId, input.branchId);
    if (input.employeeId) await assertWagePerson(tx, tenantId, input.employeeId, id);
    const [row] = await tx.update(fixedCosts).set({
      name: input.name, expectedCents: input.expectedCents, category,
      employeeId: input.employeeId, branchId, country: input.country,
    }).where(and(eq(fixedCosts.id, id), eq(fixedCosts.tenantId, tenantId), eq(fixedCosts.active, true)))
      .returning({ id: fixedCosts.id });
    if (!row) throw notFound("Fixkosten");
    await audit(tx, ctx, "fixed-cost.update", "FixedCost", id, { name: input.name, branchId, employeeId: input.employeeId });
    return { id };
  });
}

export async function setFixedCostMark(ctx: Ctx, id: string, month: string, done: boolean) {
  requireRole(ctx, "ADMIN");
  const tenantId = tid(ctx);
  return withTenant(ctx, async (tx) => {
    const item = await tx.query.fixedCosts.findFirst({
      where: and(eq(fixedCosts.id, id), eq(fixedCosts.tenantId, tenantId), eq(fixedCosts.active, true)),
      columns: { id: true },
    });
    if (!item) throw notFound("Fixkosten");
    if (done) {
      await tx.insert(fixedCostMarks).values({
        tenantId, fixedCostId: id, periodMonth: month, createdById: ctx.userId, dismissed: false,
      }).onConflictDoUpdate({
        target: [fixedCostMarks.fixedCostId, fixedCostMarks.periodMonth],
        set: { dismissed: false },
      });
    } else {
      await tx.delete(fixedCostMarks).where(and(
        eq(fixedCostMarks.tenantId, tenantId),
        eq(fixedCostMarks.fixedCostId, id),
        eq(fixedCostMarks.periodMonth, month),
      ));
    }
    await audit(tx, ctx, done ? "fixed-cost.check" : "fixed-cost.uncheck", "FixedCost", id, { month });
    return { id, month, done };
  });
}

/** Haken dieses Monats zurücknehmen. Die Zeile bleibt, es wird kein Geld storniert. */
export async function dismissFixedCostMonth(ctx: Ctx, id: string, month: string) {
  requireRole(ctx, "ADMIN");
  if (!/^\d{4}-\d{2}$/.test(month)) throw rule("Monat im Format JJJJ-MM");
  const tenantId = tid(ctx);
  return withTenant(ctx, async (tx) => {
    const item = await tx.query.fixedCosts.findFirst({
      where: and(eq(fixedCosts.id, id), eq(fixedCosts.tenantId, tenantId), eq(fixedCosts.active, true)),
      columns: { id: true },
    });
    if (!item) throw notFound("Fixkosten");
    await tx.insert(fixedCostMarks).values({
      tenantId, fixedCostId: id, periodMonth: month, createdById: ctx.userId, dismissed: true,
    }).onConflictDoUpdate({
      target: [fixedCostMarks.fixedCostId, fixedCostMarks.periodMonth],
      set: { dismissed: true },
    });
    await audit(tx, ctx, "fixed-cost.dismiss", "FixedCost", id, { month });
    return { id, month, dismissed: true };
  });
}

export async function deactivateFixedCost(ctx: Ctx, id: string) {
  requireRole(ctx, "ADMIN");
  const tenantId = tid(ctx);
  return withTenant(ctx, async (tx) => {
    const [row] = await tx.update(fixedCosts).set({ active: false })
      .where(and(eq(fixedCosts.id, id), eq(fixedCosts.tenantId, tenantId), eq(fixedCosts.active, true)))
      .returning({ id: fixedCosts.id });
    if (!row) throw notFound("Fixkosten");
    await audit(tx, ctx, "fixed-cost.remove", "FixedCost", id, {});
    return { id };
  });
}
