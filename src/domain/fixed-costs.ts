/** Fixkosten eines Monats: offen oder erledigt (Buchung oder manuell abgehakt). */

export interface FixedCostRef {
  name: string;
  category: string | null;
  employeeId: string | null;
  /** gesetzt = nur Buchungen dieser Filiale */
  branchId?: string | null;
}

export interface FixedCostPayment {
  employeeId: string | null;
  category: string | null;
  partnerRole: string | null;
  description: string | null;
  cashDeltaCents: number;
  bankDeltaCents: number;
  branchId?: string | null;
}

export interface FixedCostMonthRow {
  id: string;
  name: string;
  expectedCents: number | null;
  category: string | null;
  employeeId: string | null;
  personName: string | null;
  branchId: string | null;
  branchName: string | null;
  country: string | null;
  paid: boolean;
  /** true = von Hand abgehakt */
  manual: boolean;
  auto: boolean;
  /** Haken für diesen Monat zurückgenommen, Zeile bleibt rot */
  dismissed: boolean;
}

const fold = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "");

function outflow(r: FixedCostPayment) {
  return r.cashDeltaCents < 0 || r.bankDeltaCents < 0;
}

/**
 * Passende Auszahlung in diesem Monat.
 * Lohn: nur Buchungen dieser Person.
 * Sonst: der Name steht im Buchungstext. Dieselbe Kategorie allein zählt nur,
 * wenn keine zweite Fixkosten dieselbe Kategorie hat (Strom und Gas bleiben getrennt).
 */
export function fixedCostPaidByBooking(
  item: FixedCostRef,
  rows: FixedCostPayment[],
  siblings: FixedCostRef[] = [item],
): boolean {
  const name = fold(item.name.trim());
  const branchOk = (r: FixedCostPayment) => !item.branchId || r.branchId === item.branchId;
  if (item.employeeId) {
    return rows.some((r) => outflow(r)
      && branchOk(r)
      && r.employeeId === item.employeeId
      && (r.category === "LOHN" || r.partnerRole === "LOHN" || fold(r.description ?? "").includes("lohn")));
  }
  const nameHit = (r: FixedCostPayment) => name.length >= 3 && fold(r.description ?? "").includes(name);
  const sameCategory = item.category
    ? siblings.filter((s) => !s.employeeId && s.category === item.category).length
    : 0;
  return rows.some((r) => {
    if (!outflow(r) || !branchOk(r)) return false;
    if (nameHit(r)) return !item.category || !r.category || r.category === item.category;
    return sameCategory === 1 && !!item.category && r.category === item.category;
  });
}
