// Zeiterfassung, Urlaub, Krank.
// Mitarbeiter stempeln nur selbst und ändern nichts. Der Admin darf alles korrigieren;
// die gestempelte Zeit bleibt in origStartAt / origEndAt stehen. Nichts hiervon bucht Geld.
import { and, asc, desc, eq, gte, isNull, lt, lte, ne, or, sql } from "drizzle-orm";
import { z } from "zod";
import type { Tx } from "@/infrastructure/db/client";
import { withTenant } from "@/infrastructure/db/tenant-tx";
import { absences, timeEntries, users } from "@/infrastructure/db/schema";
import { conflict, notFound, rule } from "@/domain/errors";
import { dayRange, fmtDate, monthKey, monthRange, todayKey } from "@/domain/period";
import {
  ABSENCE_LABEL, MAX_SHIFT_MINUTES, absenceDays, absenceDaysInMonth, applyClock, breakTotal, clockState,
  daysWithin, floorMinute, hhmm, isForgotten, missingBreakMinutes, rangeLabel, rangesOverlap, shiftDay, shiftFromInput,
  workedMinutes,
  type AbsenceKind, type AbsenceRow, type AbsenceStatus, type PendingAbsence, type TimeMonth, type TimeRow, type TodayRow,
} from "@/domain/time-tracking";
import { requireRole, tid, type Ctx } from "../context";
import { audit, loadEmployee } from "../ledger-service";
import { defaultCompanyId } from "../companies/resolve-company";

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const optText = (max: number) => z.string().trim().max(max).optional().nullable().transform((v) => v || null);

export const clockSchema = z.object({
  action: z.enum(["IN", "BREAK_START", "BREAK_END", "OUT"]),
  /** nur für den Admin; Mitarbeiter stempeln immer sich selbst */
  employeeId: z.string().trim().max(64).optional().nullable().transform((v) => v || null),
});

export const timeEntrySchema = z.object({
  day: z.string().regex(DAY, "Datum fehlt"),
  start: z.string().regex(TIME, "Kommen im Format HH:MM"),
  end: z.union([z.string().regex(TIME, "Gehen im Format HH:MM"), z.literal(""), z.null()]).optional()
    .transform((v) => v || null),
  breakMinutes: z.coerce.number().int("Pause in ganzen Minuten").min(0).max(720).default(0),
  note: optText(200),
});

export const absenceCreateSchema = z.object({
  kind: z.enum(["VACATION", "SICK"]),
  fromDay: z.string().regex(DAY, "„Von“ fehlt"),
  toDay: z.string().regex(DAY, "„Bis“ fehlt"),
  note: optText(200),
  employeeId: z.string().trim().max(64).optional().nullable().transform((v) => v || null),
});

export const absenceUpdateSchema = z.object({
  kind: z.enum(["VACATION", "SICK"]).optional(),
  fromDay: z.string().regex(DAY).optional(),
  toDay: z.string().regex(DAY).optional(),
  status: z.enum(["REQUESTED", "APPROVED", "REJECTED"]).optional(),
  note: z.string().trim().max(200).nullable().optional(),
});

type Entry = typeof timeEntries.$inferSelect;
type AbsenceDb = typeof absences.$inferSelect;

/** Zwei gleichzeitige Stempel derselben Person nacheinander ausführen */
async function lockEmployeeTime(tx: Tx, employeeId: string) {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${"time:" + employeeId}))`);
}

function toRow(e: Entry, now: Date): TimeRow {
  const forgotten = isForgotten(e, now);
  const changed = !!e.origStartAt && !!e.editedAt && (
    e.origStartAt.getTime() !== e.startAt.getTime()
    || (e.origEndAt?.getTime() ?? null) !== (e.endAt?.getTime() ?? null)
  );
  return {
    id: e.id,
    day: shiftDay(e.startAt),
    start: hhmm(e.startAt),
    end: e.endAt ? hhmm(e.endAt) : null,
    overnight: !!e.endAt && shiftDay(e.endAt) !== shiftDay(e.startAt),
    breakMinutes: breakTotal(e, now),
    workedMinutes: workedMinutes(e, now),
    missingBreakMinutes: missingBreakMinutes(e),
    forgotten,
    running: !e.endAt && !forgotten,
    onBreak: !e.endAt && !forgotten && !!e.breakStartedAt,
    note: e.note,
    stamped: changed ? `${hhmm(e.origStartAt!)}–${e.origEndAt ? hhmm(e.origEndAt) : "offen"}` : null,
    manual: !e.origStartAt,
  };
}

const toAbsenceRow = (a: AbsenceDb): AbsenceRow => ({
  id: a.id, employeeId: a.employeeId, kind: a.kind as AbsenceKind, fromDay: a.fromDay, toDay: a.toDay,
  days: absenceDays(a.fromDay, a.toDay), status: a.status as AbsenceStatus, note: a.note,
});

/** Laufende Schicht: offen und nicht älter als MAX_SHIFT_MINUTES */
async function activeShift(tx: Tx, tenantId: string, employeeId: string, now: Date): Promise<Entry | null> {
  const [row] = await tx.select().from(timeEntries).where(and(
    eq(timeEntries.tenantId, tenantId), eq(timeEntries.employeeId, employeeId), isNull(timeEntries.endAt),
    gte(timeEntries.startAt, new Date(now.getTime() - MAX_SHIFT_MINUTES * 60_000)),
  )).orderBy(desc(timeEntries.startAt)).limit(1);
  return row ?? null;
}

/** Kommen, Pause, Pause Ende, Gehen. Die Uhrzeit setzt das System. */
export async function clock(ctx: Ctx, input: z.infer<typeof clockSchema>) {
  requireRole(ctx, "ADMIN", "EMPLOYEE");
  const tenantId = tid(ctx);
  const employeeId = ctx.role === "EMPLOYEE" ? ctx.userId : input.employeeId;
  if (!employeeId) throw rule("Mitarbeiter fehlt");
  return withTenant(ctx, async (tx) => {
    await lockEmployeeTime(tx, employeeId);
    await loadEmployee(tx, tenantId, employeeId);
    const now = floorMinute(new Date());
    const open = await activeShift(tx, tenantId, employeeId, now);
    const res = applyClock(open, input.action, now);
    let entry: Entry;
    if (res.kind === "create") {
      [entry] = await tx.insert(timeEntries).values({
        tenantId, companyId: ctx.companyId ?? await defaultCompanyId(tx, tenantId), employeeId,
        startAt: res.startAt, origStartAt: res.startAt, createdById: ctx.userId,
      }).returning();
    } else {
      [entry] = await tx.update(timeEntries)
        .set({ ...res.patch, ...(res.patch.endAt ? { origEndAt: res.patch.endAt } : {}) })
        .where(eq(timeEntries.id, open!.id)).returning();
    }
    await audit(tx, ctx, `time.${input.action.toLowerCase()}`, "TimeEntry", entry.id, { employeeId, at: now.toISOString() });
    return { state: clockState(entry, now), entry: toRow(entry, now) };
  });
}

/** Monat einer Person: Schichten, Summen, Urlaub und Krank des Jahres, aktueller Stand */
export async function getTimeMonth(ctx: Ctx, employeeId: string, month = monthKey()): Promise<TimeMonth> {
  if (ctx.role === "EMPLOYEE") employeeId = ctx.userId;
  else requireRole(ctx, "ADMIN");
  if (!/^\d{4}-\d{2}$/.test(month)) throw rule("Monat im Format JJJJ-MM");
  const tenantId = tid(ctx);
  const range = monthRange(month);
  const year = month.slice(0, 4);
  return withTenant(ctx, async (tx) => {
    const now = floorMinute(new Date());
    const entries = await tx.select().from(timeEntries).where(and(
      eq(timeEntries.tenantId, tenantId), eq(timeEntries.employeeId, employeeId),
      gte(timeEntries.startAt, range.start), lt(timeEntries.startAt, range.end),
    )).orderBy(asc(timeEntries.startAt));
    const absent = await tx.select().from(absences).where(and(
      eq(absences.tenantId, tenantId), eq(absences.employeeId, employeeId),
      lte(absences.fromDay, `${year}-12-31`), gte(absences.toDay, `${year}-01-01`),
    )).orderBy(desc(absences.fromDay));
    const active = await activeShift(tx, tenantId, employeeId, now);

    const rows = entries.map((e) => toRow(e, now));
    const approved = absent.filter((a) => a.status === "APPROVED");
    const sumDays = (kind: AbsenceKind, days: (a: AbsenceDb) => number) =>
      approved.filter((a) => a.kind === kind).reduce((s, a) => s + days(a), 0);
    const inMonth = (a: AbsenceDb) => absenceDaysInMonth(a.fromDay, a.toDay, month);
    const inYear = (a: AbsenceDb) => daysWithin(a.fromDay, a.toDay, `${year}-01-01`, `${year}-12-31`);
    const today = todayKey(now);
    const absentToday = approved.find((a) => a.fromDay <= today && today <= a.toDay);
    return {
      month,
      today,
      rows,
      totals: {
        workedMinutes: rows.reduce((s, r) => s + r.workedMinutes, 0),
        breakMinutes: rows.reduce((s, r) => s + r.breakMinutes, 0),
        days: new Set(rows.map((r) => r.day)).size,
        open: rows.filter((r) => r.forgotten).length,
        vacationDays: sumDays("VACATION", inMonth),
        sickDays: sumDays("SICK", inMonth),
      },
      year: { year, vacationDays: sumDays("VACATION", inYear), sickDays: sumDays("SICK", inYear) },
      absences: absent.map(toAbsenceRow),
      state: clockState(active, now),
      current: active ? toRow(active, now) : null,
      absentToday: absentToday ? (absentToday.kind as AbsenceKind) : null,
    };
  });
}

/** Admin: Schicht von Hand eintragen oder eine vorhandene korrigieren */
export async function saveTimeEntry(ctx: Ctx, employeeId: string, input: z.infer<typeof timeEntrySchema>, entryId?: string) {
  requireRole(ctx, "ADMIN");
  const tenantId = tid(ctx);
  if (input.end && input.end === input.start) throw rule("Kommen und Gehen sind gleich");
  const { startAt, endAt } = shiftFromInput(input.day, input.start, input.end);
  return withTenant(ctx, async (tx) => {
    await lockEmployeeTime(tx, employeeId);
    await loadEmployee(tx, tenantId, employeeId, { requireActive: false });
    const now = floorMinute(new Date());
    if (startAt.getTime() > now.getTime()) throw rule("Kommen liegt in der Zukunft");
    if (endAt && endAt.getTime() > now.getTime()) throw rule("Gehen liegt in der Zukunft");
    if (!endAt && isForgotten({ startAt, endAt, breakMinutes: 0, breakStartedAt: null }, now)) {
      throw rule("Bitte auch das Gehen eintragen");
    }
    const newEnd = endAt ?? now;
    const length = Math.round((newEnd.getTime() - startAt.getTime()) / 60_000);
    if (input.breakMinutes > 0 && input.breakMinutes >= length) throw rule("Die Pause ist länger als die Schicht");

    const existing = entryId
      ? await tx.query.timeEntries.findFirst({
          where: and(eq(timeEntries.id, entryId), eq(timeEntries.tenantId, tenantId), eq(timeEntries.employeeId, employeeId)),
        })
      : null;
    if (entryId && !existing) throw notFound("Zeiteintrag");

    // Keine zwei Schichten derselben Person zur selben Zeit
    const near = await tx.select().from(timeEntries).where(and(
      eq(timeEntries.tenantId, tenantId), eq(timeEntries.employeeId, employeeId),
      gte(timeEntries.startAt, new Date(startAt.getTime() - 24 * 3_600_000)), lt(timeEntries.startAt, newEnd),
      entryId ? ne(timeEntries.id, entryId) : undefined,
    ));
    const clash = near.find((o) => {
      const otherEnd = o.endAt ?? (isForgotten(o, now) ? o.startAt : now);
      return o.startAt.getTime() < newEnd.getTime() && otherEnd.getTime() > startAt.getTime();
    });
    if (clash) {
      throw conflict(`Überschneidet sich mit ${hhmm(clash.startAt)}–${clash.endAt ? hhmm(clash.endAt) : "offen"} am ${fmtDate(clash.startAt)}`);
    }

    if (existing) {
      const keepBreak = !endAt && existing.breakStartedAt && existing.breakStartedAt.getTime() >= startAt.getTime();
      const [row] = await tx.update(timeEntries).set({
        startAt, endAt, breakMinutes: input.breakMinutes, breakStartedAt: keepBreak ? existing.breakStartedAt : null,
        note: input.note, editedById: ctx.userId, editedAt: new Date(),
      }).where(eq(timeEntries.id, existing.id)).returning();
      await audit(tx, ctx, "time.edit", "TimeEntry", row.id, {
        employeeId,
        before: { startAt: existing.startAt.toISOString(), endAt: existing.endAt?.toISOString() ?? null, breakMinutes: existing.breakMinutes },
        after: { startAt: startAt.toISOString(), endAt: endAt?.toISOString() ?? null, breakMinutes: input.breakMinutes },
      });
      return toRow(row, now);
    }
    const [row] = await tx.insert(timeEntries).values({
      tenantId, companyId: ctx.companyId ?? await defaultCompanyId(tx, tenantId), employeeId,
      startAt, endAt, breakMinutes: input.breakMinutes, note: input.note, createdById: ctx.userId,
    }).returning();
    await audit(tx, ctx, "time.create", "TimeEntry", row.id, {
      employeeId, startAt: startAt.toISOString(), endAt: endAt?.toISOString() ?? null, breakMinutes: input.breakMinutes,
    });
    return toRow(row, now);
  });
}

export async function deleteTimeEntry(ctx: Ctx, employeeId: string, entryId: string) {
  requireRole(ctx, "ADMIN");
  const tenantId = tid(ctx);
  return withTenant(ctx, async (tx) => {
    const [row] = await tx.delete(timeEntries).where(and(
      eq(timeEntries.id, entryId), eq(timeEntries.tenantId, tenantId), eq(timeEntries.employeeId, employeeId),
    )).returning();
    if (!row) throw notFound("Zeiteintrag");
    await audit(tx, ctx, "time.delete", "TimeEntry", entryId, {
      employeeId, startAt: row.startAt.toISOString(), endAt: row.endAt?.toISOString() ?? null, breakMinutes: row.breakMinutes,
    });
    return { id: entryId };
  });
}

async function assertNoAbsenceOverlap(tx: Tx, tenantId: string, employeeId: string, fromDay: string, toDay: string, exceptId?: string) {
  const others = await tx.select().from(absences).where(and(
    eq(absences.tenantId, tenantId), eq(absences.employeeId, employeeId), ne(absences.status, "REJECTED"),
    lte(absences.fromDay, toDay), gte(absences.toDay, fromDay),
    exceptId ? ne(absences.id, exceptId) : undefined,
  ));
  const hit = others.find((o) => rangesOverlap(o.fromDay, o.toDay, fromDay, toDay));
  if (hit) {
    throw conflict(`Überschneidet sich mit ${ABSENCE_LABEL[hit.kind as AbsenceKind]} ${rangeLabel(hit.fromDay, hit.toDay)}`);
  }
}

/** Urlaub oder Krank eintragen. Vom Mitarbeiter: nur gemeldet, der Admin bestätigt. */
export async function createAbsence(ctx: Ctx, input: z.infer<typeof absenceCreateSchema>) {
  requireRole(ctx, "ADMIN", "EMPLOYEE");
  const tenantId = tid(ctx);
  const self = ctx.role === "EMPLOYEE";
  const employeeId = self ? ctx.userId : input.employeeId;
  if (!employeeId) throw rule("Mitarbeiter fehlt");
  if (absenceDays(input.fromDay, input.toDay) > 366) throw rule("Zeitraum ist länger als ein Jahr");
  return withTenant(ctx, async (tx) => {
    await loadEmployee(tx, tenantId, employeeId, { requireActive: self });
    await assertNoAbsenceOverlap(tx, tenantId, employeeId, input.fromDay, input.toDay);
    const [row] = await tx.insert(absences).values({
      tenantId, companyId: ctx.companyId ?? await defaultCompanyId(tx, tenantId), employeeId,
      kind: input.kind, fromDay: input.fromDay, toDay: input.toDay, note: input.note,
      status: self ? "REQUESTED" : "APPROVED",
      decidedById: self ? null : ctx.userId, decidedAt: self ? null : new Date(),
      createdById: ctx.userId,
    }).returning();
    await audit(tx, ctx, self ? "absence.request" : "absence.create", "Absence", row.id, {
      employeeId, kind: row.kind, fromDay: row.fromDay, toDay: row.toDay,
    });
    return toAbsenceRow(row);
  });
}

/** Admin: Art, Zeitraum, Hinweis oder Status ändern (bestätigen, ablehnen) */
export async function updateAbsence(ctx: Ctx, id: string, input: z.infer<typeof absenceUpdateSchema>) {
  requireRole(ctx, "ADMIN");
  const tenantId = tid(ctx);
  return withTenant(ctx, async (tx) => {
    const old = await tx.query.absences.findFirst({ where: and(eq(absences.id, id), eq(absences.tenantId, tenantId)) });
    if (!old) throw notFound("Eintrag");
    const fromDay = input.fromDay ?? old.fromDay;
    const toDay = input.toDay ?? old.toDay;
    const status = input.status ?? old.status;
    if (absenceDays(fromDay, toDay) > 366) throw rule("Zeitraum ist länger als ein Jahr");
    if (status !== "REJECTED") await assertNoAbsenceOverlap(tx, tenantId, old.employeeId, fromDay, toDay, id);
    const decided = status !== old.status;
    const [row] = await tx.update(absences).set({
      kind: input.kind ?? old.kind, fromDay, toDay, status,
      note: input.note === undefined ? old.note : (input.note || null),
      ...(decided ? { decidedById: ctx.userId, decidedAt: new Date() } : {}),
    }).where(eq(absences.id, id)).returning();
    await audit(tx, ctx, "absence.update", "Absence", id, {
      employeeId: old.employeeId,
      before: { kind: old.kind, fromDay: old.fromDay, toDay: old.toDay, status: old.status },
      after: { kind: row.kind, fromDay, toDay, status },
    });
    return toAbsenceRow(row);
  });
}

export async function deleteAbsence(ctx: Ctx, id: string) {
  requireRole(ctx, "ADMIN");
  const tenantId = tid(ctx);
  return withTenant(ctx, async (tx) => {
    const [row] = await tx.delete(absences).where(and(eq(absences.id, id), eq(absences.tenantId, tenantId))).returning();
    if (!row) throw notFound("Eintrag");
    await audit(tx, ctx, "absence.delete", "Absence", id, {
      employeeId: row.employeeId, kind: row.kind, fromDay: row.fromDay, toDay: row.toDay, status: row.status,
    });
    return { id };
  });
}

/** Heute: wer da ist, wer Pause macht, wer fehlt, wer im Urlaub oder krank ist. Dazu offene Meldungen. */
export async function todayOverview(ctx: Ctx) {
  requireRole(ctx, "ADMIN");
  const tenantId = tid(ctx);
  return withTenant(ctx, async (tx) => {
    const now = floorMinute(new Date());
    const today = todayKey(now);
    const range = dayRange(today);
    const staff = await tx.select({ id: users.id, name: users.name, canLogin: users.canLogin }).from(users)
      .where(and(eq(users.tenantId, tenantId), eq(users.role, "EMPLOYEE"), eq(users.isActive, true)))
      .orderBy(asc(users.name));
    const entries = await tx.select().from(timeEntries).where(and(
      eq(timeEntries.tenantId, tenantId),
      or(gte(timeEntries.startAt, range.start), isNull(timeEntries.endAt)),
    )).orderBy(asc(timeEntries.startAt));
    const relevant = await tx.select({
      id: absences.id, employeeId: absences.employeeId, kind: absences.kind, fromDay: absences.fromDay,
      toDay: absences.toDay, status: absences.status, note: absences.note, name: users.name,
    }).from(absences).innerJoin(users, eq(users.id, absences.employeeId))
      .where(and(
        eq(absences.tenantId, tenantId),
        or(eq(absences.status, "REQUESTED"), and(eq(absences.status, "APPROVED"), lte(absences.fromDay, today), gte(absences.toDay, today))),
      )).orderBy(asc(absences.fromDay));

    const rows: TodayRow[] = staff.map((p) => {
      const mine = entries.filter((e) => e.employeeId === p.id);
      const active = [...mine].reverse().find((e) => !e.endAt && !isForgotten(e, now)) ?? null;
      const todays = mine.filter((e) => e === active || (shiftDay(e.startAt) === today && !isForgotten(e, now)));
      const closed = todays.filter((e) => e.endAt);
      const absence = relevant.find((a) => a.employeeId === p.id && a.status === "APPROVED");
      const forgotten = mine.filter((e) => isForgotten(e, now));
      return {
        employeeId: p.id,
        name: p.name,
        canLogin: p.canLogin,
        state: clockState(active, now),
        since: todays.length ? hhmm(todays[0].startAt) : null,
        left: !active && closed.length ? hhmm(closed[closed.length - 1].endAt!) : null,
        workedMinutes: todays.reduce((s, e) => s + workedMinutes(e, now), 0),
        absence: absence ? (absence.kind as AbsenceKind) : null,
        forgottenCount: forgotten.length,
        forgottenMonth: forgotten.length ? shiftDay(forgotten[0].startAt).slice(0, 7) : null,
      };
    });
    const pending: PendingAbsence[] = relevant.filter((a) => a.status === "REQUESTED").map((a) => ({
      id: a.id, employeeId: a.employeeId, name: a.name, kind: a.kind as AbsenceKind,
      fromDay: a.fromDay, toDay: a.toDay, days: absenceDays(a.fromDay, a.toDay), note: a.note,
    }));
    return { today, rows, pending };
  });
}
