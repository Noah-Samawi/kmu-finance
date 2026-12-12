import { describe, expect, it } from "vitest";
import { fixedCostPaidByBooking, type FixedCostPayment, type FixedCostRef } from "@/domain/fixed-costs";

const pay = (over: Partial<FixedCostPayment>): FixedCostPayment => ({
  employeeId: null, category: null, partnerRole: null, description: null,
  cashDeltaCents: 0, bankDeltaCents: -100, ...over,
});

describe("Fixkosten: passende Buchung erkennt den Monat als erledigt", () => {
  it("Lohn nur für diese Person", () => {
    const othman: FixedCostRef = { name: "Lohn Othman", category: "LOHN", employeeId: "o" };
    const ali: FixedCostRef = { name: "Lohn Ali", category: "LOHN", employeeId: "a" };
    const rows = [pay({ employeeId: "o", category: "LOHN", description: "Lohn für Mitarbeiter · an Othman" })];
    expect(fixedCostPaidByBooking(othman, rows, [othman, ali])).toBe(true);
    expect(fixedCostPaidByBooking(ali, rows, [othman, ali])).toBe(false);
  });

  it("Strom und Gas bleiben getrennt, auch bei gleicher Kategorie", () => {
    const strom: FixedCostRef = { name: "Strom", category: "ENERGIE", employeeId: null };
    const gas: FixedCostRef = { name: "Gas", category: "ENERGIE", employeeId: null };
    const rows = [pay({ category: "ENERGIE", description: "Stadtwerke Strom November" })];
    expect(fixedCostPaidByBooking(strom, rows, [strom, gas])).toBe(true);
    expect(fixedCostPaidByBooking(gas, rows, [strom, gas])).toBe(false);
  });

  it("einzige Miete wird über die Kategorie erkannt", () => {
    const miete: FixedCostRef = { name: "Miete Laden", category: "MIETE", employeeId: null };
    const rows = [pay({ category: "MIETE", description: "Ladenlokal Frankfurt" })];
    expect(fixedCostPaidByBooking(miete, rows, [miete])).toBe(true);
  });

  it("Filiale muss zur Buchung passen", () => {
    const miete: FixedCostRef = { name: "Miete", category: "MIETE", employeeId: null, branchId: "ffm" };
    expect(fixedCostPaidByBooking(miete, [pay({ category: "MIETE", description: "Miete", branchId: "wi" })], [miete])).toBe(false);
    expect(fixedCostPaidByBooking(miete, [pay({ category: "MIETE", description: "Miete", branchId: "ffm" })], [miete])).toBe(true);
  });

  it("Einnahmen zählen nicht", () => {
    const miete: FixedCostRef = { name: "Miete", category: "MIETE", employeeId: null };
    const rows = [pay({ category: "MIETE", description: "Miete", bankDeltaCents: 500, cashDeltaCents: 0 })];
    expect(fixedCostPaidByBooking(miete, rows, [miete])).toBe(false);
  });
});
