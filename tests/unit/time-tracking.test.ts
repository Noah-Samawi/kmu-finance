import { describe, expect, it } from "vitest";
import { fromZonedTime } from "date-fns-tz";
import {
  absenceDays, absenceDaysInMonth, applyClock, clockState, dayLabel, fmtMinutes, isForgotten, missingBreakMinutes,
  rangeLabel, requiredBreakMinutes, shiftDay, shiftFromInput, shiftMonth, workedMinutes, type Shift,
} from "@/domain/time-tracking";

const at = (s: string) => fromZonedTime(s, "Europe/Berlin");
const shift = (over: Partial<Shift>): Shift => ({
  startAt: at("2026-12-12T10:00:00"), endAt: null, breakMinutes: 0, breakStartedAt: null, ...over,
});

describe("Stempeln", () => {
  it("Kommen legt eine Schicht an, zweimal Kommen geht nicht", () => {
    const now = at("2026-12-12T10:00:00");
    expect(applyClock(null, "IN", now)).toEqual({ kind: "create", startAt: now });
    expect(() => applyClock(shift({}), "IN", at("2026-12-12T11:00:00"))).toThrow(/seit 10:00/);
  });

  it("ohne Kommen kein Gehen und keine Pause", () => {
    const now = at("2026-12-12T12:00:00");
    expect(() => applyClock(null, "OUT", now)).toThrow(/Nicht eingestempelt/);
    expect(() => applyClock(null, "BREAK_START", now)).toThrow(/Nicht eingestempelt/);
  });

  it("Pause wird gezählt, auch mehrere", () => {
    const onBreak = shift({ breakMinutes: 15, breakStartedAt: at("2026-12-12T14:00:00") });
    const res = applyClock(onBreak, "BREAK_END", at("2026-12-12T14:30:00"));
    expect(res).toEqual({ kind: "update", patch: { breakMinutes: 45, breakStartedAt: null } });
    expect(() => applyClock(onBreak, "BREAK_START", at("2026-12-12T14:10:00"))).toThrow(/läuft bereits/);
    expect(() => applyClock(shift({}), "BREAK_END", at("2026-12-12T14:10:00"))).toThrow(/keine Pause/);
  });

  it("Gehen während der Pause beendet die Pause mit", () => {
    const onBreak = shift({ breakStartedAt: at("2026-12-12T22:30:00") });
    const end = at("2026-12-12T23:00:00");
    expect(applyClock(onBreak, "OUT", end)).toEqual({ kind: "update", patch: { endAt: end, breakMinutes: 30, breakStartedAt: null } });
  });
});

describe("Arbeitszeit", () => {
  it("10 bis 23 Uhr mit 45 Minuten Pause sind 12:15", () => {
    const s = shift({ endAt: at("2026-12-12T23:00:00"), breakMinutes: 45 });
    expect(workedMinutes(s, at("2026-12-13T09:00:00"))).toBe(735);
    expect(fmtMinutes(735)).toBe("12:15");
  });

  it("Schicht über Mitternacht zählt zum Tag des Kommens", () => {
    const { startAt, endAt } = shiftFromInput("2026-12-12", "22:00", "02:00");
    expect(shiftDay(startAt)).toBe("2026-12-12");
    expect(shiftDay(endAt!)).toBe("2026-12-13");
    expect(workedMinutes({ startAt, endAt, breakMinutes: 0, breakStartedAt: null }, endAt!)).toBe(240);
  });

  it("laufende Schicht zählt bis jetzt, die laufende Pause wird abgezogen", () => {
    const now = at("2026-12-12T15:00:00");
    expect(workedMinutes(shift({}), now)).toBe(300);
    expect(workedMinutes(shift({ breakStartedAt: at("2026-12-12T14:30:00") }), now)).toBe(270);
    expect(clockState(shift({ breakStartedAt: at("2026-12-12T14:30:00") }), now)).toBe("BREAK");
  });

  it("vergessenes Gehen: nach 16 Stunden offen, zählt 0 und blockiert das nächste Kommen nicht", () => {
    const next = at("2026-12-13T10:00:00");
    expect(isForgotten(shift({}), next)).toBe(true);
    expect(workedMinutes(shift({}), next)).toBe(0);
    expect(clockState(shift({}), next)).toBe("OFF");
    expect(isForgotten(shift({}), at("2026-12-13T01:00:00"))).toBe(false);
  });

  it("Sommerzeit: die Nacht der Umstellung hat eine Stunde weniger", () => {
    const { startAt, endAt } = shiftFromInput("2026-03-28", "22:00", "06:00");
    expect(workedMinutes({ startAt, endAt, breakMinutes: 0, breakStartedAt: null }, endAt!)).toBe(420);
  });
});

describe("Mindestpause", () => {
  it("über 6 Stunden 30 Minuten, über 9 Stunden 45 Minuten", () => {
    expect(requiredBreakMinutes(360)).toBe(0);
    expect(requiredBreakMinutes(361)).toBe(30);
    expect(requiredBreakMinutes(540)).toBe(30);
    expect(requiredBreakMinutes(541)).toBe(45);
  });

  it("meldet, wie viele Minuten fehlen", () => {
    const end = at("2026-12-12T23:00:00");
    expect(missingBreakMinutes(shift({ endAt: end, breakMinutes: 0 }))).toBe(45);
    expect(missingBreakMinutes(shift({ endAt: end, breakMinutes: 30 }))).toBe(15);
    expect(missingBreakMinutes(shift({ endAt: end, breakMinutes: 45 }))).toBe(0);
    expect(missingBreakMinutes(shift({ endAt: at("2026-12-12T16:00:00"), breakMinutes: 0 }))).toBe(0);
    expect(missingBreakMinutes(shift({}))).toBe(0);
  });
});

describe("Urlaub und Krank", () => {
  it("beide Tage zählen, auch über den Monatswechsel", () => {
    expect(absenceDays("2026-03-01", "2026-03-05")).toBe(5);
    expect(absenceDays("2026-03-01", "2026-03-01")).toBe(1);
    expect(absenceDays("2026-12-29", "2027-01-02")).toBe(5);
    expect(() => absenceDays("2026-03-05", "2026-03-01")).toThrow(/vor/);
  });

  it("zählt im Monat nur die Tage dieses Monats", () => {
    expect(absenceDaysInMonth("2026-12-29", "2027-01-02", "2026-12")).toBe(3);
    expect(absenceDaysInMonth("2026-12-29", "2027-01-02", "2027-01")).toBe(2);
    expect(absenceDaysInMonth("2026-12-29", "2027-01-02", "2026-11")).toBe(0);
    expect(absenceDaysInMonth("2026-02-01", "2026-02-28", "2026-02")).toBe(28);
  });

  it("Beschriftung", () => {
    expect(rangeLabel("2026-03-01", "2026-03-05")).toBe("01.03.–05.03.2026");
    expect(rangeLabel("2026-03-01", "2026-03-01")).toBe("01.03.2026");
    expect(dayLabel("2026-12-12")).toBe("Sa 12.12.");
    expect(shiftMonth("2026-01", -1)).toBe("2025-12");
    expect(shiftMonth("2026-12", 1)).toBe("2027-01");
  });
});
