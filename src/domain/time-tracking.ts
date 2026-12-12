// Zeiterfassung: Kommen, Gehen, Pause. Dazu Urlaub und Krank von Tag bis Tag.
// Reine Regeln ohne Datenbank. Alle Uhrzeiten gelten in deutscher Zeit.
import { formatInTimeZone, fromZonedTime } from "date-fns-tz";
import { rule } from "./errors";
import { TZ } from "./period";

export type ClockAction = "IN" | "BREAK_START" | "BREAK_END" | "OUT";
export type ClockState = "OFF" | "WORKING" | "BREAK";
export type AbsenceKind = "VACATION" | "SICK";
export type AbsenceStatus = "REQUESTED" | "APPROVED" | "REJECTED";

export const ABSENCE_LABEL: Record<AbsenceKind, string> = { VACATION: "Urlaub", SICK: "Krank" };
export const ABSENCE_STATUS_LABEL: Record<AbsenceStatus, string> = {
  REQUESTED: "gemeldet", APPROVED: "bestätigt", REJECTED: "abgelehnt",
};

/** Eine offene Schicht, die länger läuft, gilt als vergessen: „Gehen fehlt“. */
export const MAX_SHIFT_MINUTES = 16 * 60;

export interface Shift {
  startAt: Date;
  endAt: Date | null;
  breakMinutes: number;
  breakStartedAt: Date | null;
}

const MIN = 60_000;
export const floorMinute = (d: Date) => new Date(Math.floor(d.getTime() / MIN) * MIN);
const minutesBetween = (a: Date, b: Date) => Math.max(0, Math.round((b.getTime() - a.getTime()) / MIN));

export const hhmm = (d: Date) => formatInTimeZone(d, TZ, "HH:mm");
/** Tag, zu dem eine Schicht zählt: der Tag des Kommens (auch bei Ende nach Mitternacht) */
export const shiftDay = (startAt: Date) => formatInTimeZone(startAt, TZ, "yyyy-MM-dd");

/** 510 -> "8:30" */
export function fmtMinutes(min: number): string {
  const m = Math.max(0, Math.round(min));
  return `${Math.floor(m / 60)}:${String(m % 60).padStart(2, "0")}`;
}

/** Offen und zu lange her: Gehen wurde vergessen */
export function isForgotten(s: Shift, now: Date): boolean {
  return !s.endAt && minutesBetween(s.startAt, now) > MAX_SHIFT_MINUTES;
}

export function clockState(s: Shift | null, now: Date): ClockState {
  if (!s || s.endAt || isForgotten(s, now)) return "OFF";
  return s.breakStartedAt ? "BREAK" : "WORKING";
}

/** Pause in Minuten, eine laufende Pause zählt bis jetzt */
export function breakTotal(s: Shift, now: Date): number {
  if (s.endAt || !s.breakStartedAt || isForgotten(s, now)) return s.breakMinutes;
  return s.breakMinutes + minutesBetween(s.breakStartedAt, now);
}

/** Arbeitszeit ohne Pause. Eine vergessene Schicht zählt 0, bis der Admin das Gehen einträgt. */
export function workedMinutes(s: Shift, now: Date): number {
  if (!s.endAt && isForgotten(s, now)) return 0;
  const end = s.endAt ?? now;
  return Math.max(0, minutesBetween(s.startAt, end) - breakTotal(s, now));
}

/** Gesetzliche Mindestpause (§ 4 ArbZG): über 6 Std. 30 Min., über 9 Std. 45 Min. */
export function requiredBreakMinutes(worked: number): number {
  if (worked > 9 * 60) return 45;
  if (worked > 6 * 60) return 30;
  return 0;
}

/** Fehlende Pause einer abgeschlossenen Schicht in Minuten (0 = in Ordnung) */
export function missingBreakMinutes(s: Shift): number {
  if (!s.endAt) return 0;
  const worked = Math.max(0, minutesBetween(s.startAt, s.endAt) - s.breakMinutes);
  return Math.max(0, requiredBreakMinutes(worked) - s.breakMinutes);
}

export type ClockResult =
  | { kind: "create"; startAt: Date }
  | { kind: "update"; patch: Partial<Pick<Shift, "endAt" | "breakMinutes" | "breakStartedAt">> };

/**
 * Stempeln. `open` ist die laufende Schicht (nicht vergessen) oder null.
 * Wirft eine verständliche Meldung, wenn der Schritt gerade nicht passt.
 */
export function applyClock(open: Shift | null, action: ClockAction, now: Date): ClockResult {
  if (action === "IN") {
    if (open) throw rule(`Bereits eingestempelt seit ${hhmm(open.startAt)} Uhr`);
    return { kind: "create", startAt: now };
  }
  if (!open) throw rule("Nicht eingestempelt. Bitte zuerst „Kommen“.");
  if (action === "BREAK_START") {
    if (open.breakStartedAt) throw rule("Die Pause läuft bereits");
    return { kind: "update", patch: { breakStartedAt: now } };
  }
  const withBreakClosed = open.breakStartedAt
    ? open.breakMinutes + minutesBetween(open.breakStartedAt, now)
    : open.breakMinutes;
  if (action === "BREAK_END") {
    if (!open.breakStartedAt) throw rule("Es läuft keine Pause");
    return { kind: "update", patch: { breakMinutes: withBreakClosed, breakStartedAt: null } };
  }
  return { kind: "update", patch: { endAt: now, breakMinutes: withBreakClosed, breakStartedAt: null } };
}

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

/** Tag + "10:00" + "23:00" -> Zeitpunkte. Ende vor oder gleich Anfang heißt: nach Mitternacht. */
export function shiftFromInput(day: string, start: string, end: string | null): { startAt: Date; endAt: Date | null } {
  if (!DAY_RE.test(day)) throw rule("Datum im Format JJJJ-MM-TT");
  if (!TIME_RE.test(start)) throw rule("Kommen im Format HH:MM");
  const startAt = fromZonedTime(`${day}T${start}:00`, TZ);
  if (end === null || end === "") return { startAt, endAt: null };
  if (!TIME_RE.test(end)) throw rule("Gehen im Format HH:MM");
  let endAt = fromZonedTime(`${day}T${end}:00`, TZ);
  if (endAt.getTime() <= startAt.getTime()) endAt = fromZonedTime(`${nextDay(day)}T${end}:00`, TZ);
  return { startAt, endAt };
}

export function nextDay(day: string): string {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10);
}

const dayNumber = (day: string) => {
  const [y, m, d] = day.split("-").map(Number);
  return Date.UTC(y, m - 1, d) / 86_400_000;
};

/** Kalendertage von–bis, beide Tage zählen */
export function absenceDays(fromDay: string, toDay: string): number {
  if (!DAY_RE.test(fromDay) || !DAY_RE.test(toDay)) throw rule("Datum im Format JJJJ-MM-TT");
  if (toDay < fromDay) throw rule("„Bis“ liegt vor „Von“");
  return dayNumber(toDay) - dayNumber(fromDay) + 1;
}

/** Tage eines Zeitraums, die zwischen `first` und `last` liegen (beide inklusive) */
export function daysWithin(fromDay: string, toDay: string, first: string, last: string): number {
  const from = fromDay > first ? fromDay : first;
  const to = toDay < last ? toDay : last;
  return to < from ? 0 : absenceDays(from, to);
}

/** Erster und letzter Tag des Monats JJJJ-MM */
export function monthBounds(month: string): { first: string; last: string } {
  const [y, m] = month.split("-").map(Number);
  return { first: `${month}-01`, last: new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10) };
}

/** Tage eines Zeitraums, die in den Monat JJJJ-MM fallen */
export function absenceDaysInMonth(fromDay: string, toDay: string, month: string): number {
  const { first, last } = monthBounds(month);
  return daysWithin(fromDay, toDay, first, last);
}

export const rangesOverlap = (aFrom: string, aTo: string, bFrom: string, bTo: string) => aFrom <= bTo && bFrom <= aTo;

/** Vormonat / Folgemonat zu JJJJ-MM */
export function shiftMonth(month: string, delta: number): string {
  const [y, m] = month.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1 + delta, 1)).toISOString().slice(0, 7);
}

const WEEKDAYS = ["So", "Mo", "Di", "Mi", "Do", "Fr", "Sa"];
const MONTHS = ["Januar", "Februar", "März", "April", "Mai", "Juni", "Juli", "August", "September", "Oktober", "November", "Dezember"];

/** "2026-12-12" -> "Sa 12.12." */
export function dayLabel(day: string): string {
  const [y, m, d] = day.split("-").map(Number);
  return `${WEEKDAYS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()]} ${day.slice(8, 10)}.${day.slice(5, 7)}.`;
}
/** "2026-12-12" -> "12.12.2026" */
export const dateLabel = (day: string) => `${day.slice(8, 10)}.${day.slice(5, 7)}.${day.slice(0, 4)}`;
/** "2026-12" -> "Dezember 2026" */
export const monthLabel = (month: string) => `${MONTHS[Number(month.slice(5, 7)) - 1]} ${month.slice(0, 4)}`;
/** "01.03.–05.03.2026", ein einzelner Tag ohne Bindestrich */
export const rangeLabel = (fromDay: string, toDay: string) =>
  fromDay === toDay ? dateLabel(fromDay) : `${fromDay.slice(8, 10)}.${fromDay.slice(5, 7)}.–${dateLabel(toDay)}`;

/** Eine Zeile für die Oberfläche: fertig formatiert, ohne Zeitzonen-Rechnung im Browser */
export interface TimeRow {
  id: string;
  day: string;
  start: string;
  /** null = noch offen */
  end: string | null;
  /** true = Ende liegt am Folgetag */
  overnight: boolean;
  breakMinutes: number;
  workedMinutes: number;
  missingBreakMinutes: number;
  /** offen und zu lange her */
  forgotten: boolean;
  /** läuft gerade */
  running: boolean;
  onBreak: boolean;
  note: string | null;
  /** gestempelte Zeit, wenn der Admin sie geändert hat, z. B. "10:02–23:10" */
  stamped: string | null;
  /** von Hand eingetragen, nicht gestempelt */
  manual: boolean;
}

export interface AbsenceRow {
  id: string;
  employeeId: string;
  kind: AbsenceKind;
  fromDay: string;
  toDay: string;
  days: number;
  status: AbsenceStatus;
  note: string | null;
}

/** Monat einer Person mit Summen, Urlaub und Krank des Jahres und dem Stand von jetzt */
export interface TimeMonth {
  month: string;
  today: string;
  rows: TimeRow[];
  totals: {
    workedMinutes: number;
    breakMinutes: number;
    /** Tage mit mindestens einer Schicht */
    days: number;
    /** Schichten ohne Gehen */
    open: number;
    vacationDays: number;
    sickDays: number;
  };
  year: { year: string; vacationDays: number; sickDays: number };
  absences: AbsenceRow[];
  state: ClockState;
  current: TimeRow | null;
  absentToday: AbsenceKind | null;
}

/** Vom Mitarbeiter gemeldet, wartet auf den Admin */
export interface PendingAbsence {
  id: string;
  employeeId: string;
  name: string;
  kind: AbsenceKind;
  fromDay: string;
  toDay: string;
  days: number;
  note: string | null;
}

/** Heute: eine Zeile pro Person für die Personal-Übersicht */
export interface TodayRow {
  employeeId: string;
  name: string;
  canLogin: boolean;
  state: ClockState;
  /** erste Zeit heute, z. B. "10:00" */
  since: string | null;
  /** letztes Gehen heute, wenn nicht mehr da */
  left: string | null;
  workedMinutes: number;
  absence: AbsenceKind | null;
  /** offene Schichten ohne Gehen an früheren Tagen */
  forgottenCount: number;
  /** Monat (JJJJ-MM) der ältesten Schicht ohne Gehen */
  forgottenMonth: string | null;
}
