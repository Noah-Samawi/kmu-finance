import Link from "next/link";
import type { LedgerRow } from "@/application/reports/reports";
import { LEDGER_LABEL } from "@/domain/ledger";
import { fmtDateTime, todayKey } from "@/domain/period";
import { DIRECTLY_REVERSIBLE, entryAmount } from "@/domain/ledger";
import { formatCents } from "@/domain/money";
import { categoryLabel, entryLabel } from "@/domain/cash";
import { Empty, Money, Pill } from "./ui";
import { EntryActions } from "./entry-actions";
import { AttachBelegButton, DetachBelegButton } from "./attach-beleg";
import type { BranchOption } from "./branch-category";
import type { PersonOption } from "./cash-forms";

function label(r: LedgerRow) {
  return r.type === "REVERSAL" && r.reversedType
    ? `Storno: ${entryLabel(r.reversedType, LEDGER_LABEL[r.reversedType], r)}`
    : entryLabel(r.type, LEDGER_LABEL[r.type], r);
}

/**
 * Buchungsliste. mode bestimmt, welche Spalte als Betrag zählt:
 *  - "pool": Wirkung auf den Kassenbestand
 *  - "wallet": Wirkung auf das Mitarbeiterkonto
 *  - "both": beide (Admin-Journal)
 */
export function LedgerList({ rows, mode, showEmployee, admin, reversedIds, branches, persons, emptyTitle }: {
  rows: LedgerRow[]; mode: "pool" | "wallet" | "both"; showEmployee?: boolean; admin?: boolean; reversedIds?: Set<string>;
  branches?: BranchOption[]; persons?: PersonOption[]; emptyTitle?: string;
}) {
  if (!rows.length) return <Empty title={emptyTitle ?? "Noch keine Buchungen"} />;
  const reversed = reversedIds ?? new Set(rows.filter((r) => r.reversalOfId).map((r) => r.reversalOfId!));
  return (
    <ul className="divide-y divide-line">
      {rows.map((r) => {
        // Mitarbeiterkonto (Admin): Lohn betrifft das Budget nicht – den ausgezahlten Betrag (Kasse/Bank) trotzdem zeigen
        const wage = !!admin && mode === "wallet" && !!r.employeeId && (r.category === "LOHN" || r.partnerRole === "LOHN");
        return (
        <li key={r.id} className="flex items-start gap-3 px-4 py-3 md:px-5">
          <div className="min-w-0 flex-1">
            <p className="flex flex-wrap items-center gap-x-2 gap-y-1 font-medium">
              {label(r)}
              {r.receiptStatus === "REJECTED" && r.type === "RECEIPT" && <Pill tone="red">abgelehnt</Pill>}
              {r.receiptStatus === "APPROVED" && <Pill tone="green">geprüft</Pill>}
              {reversed.has(r.id) && r.type !== "RECEIPT" && <Pill>storniert</Pill>}
              {r.closingId && <Pill>abgeschlossen</Pill>}
              {r.category && <Pill tone="amber">{categoryLabel(r.category)}</Pill>}
              {r.partnerRole === "PRIVAT" && <Pill tone="amber">Kapitalrückzahlung</Pill>}
              {r.partnerRole === "GEWINN" && <Pill tone="amber">Gewinnanteil</Pill>}
              {r.partnerRole === "LOHN" && <Pill tone="amber">Lohn</Pill>}
              {r.partnerRole === "FIRMA" && <Pill>Betriebsausgabe</Pill>}
              {r.vatCents !== 0 && r.vatRate != null && (
                <Pill>MwSt {r.vatRate / 100} % · {formatCents(Math.abs(r.vatCents))}</Pill>
              )}
              {r.batchId && <Pill>Kasse und Bank am selben Tag</Pill>}
              {r.branchName && <Pill tone="green">{r.branchName}</Pill>}
              {r.editedFromCents != null && <Pill>{`geändert (vorher ${formatCents(r.editedFromCents)})`}</Pill>}
            </p>
            <p className="truncate text-sm text-muted">
              {r.invoiceNumber && admin && r.invoiceId ? (
                <>
                  {r.description?.replace(r.invoiceNumber, "").trim() || "Rechnung"}{" "}
                  <Link className="text-ledger underline-offset-2 hover:underline" href={`/admin/invoices/${r.invoiceId}`}>{r.invoiceNumber}</Link>
                </>
              ) : (
                [showEmployee && r.employeeName, r.description].filter(Boolean).join(" – ")
              )}
            </p>
            <p className="text-xs text-muted">
              {fmtDateTime(r.bookingDate)}
              {!r.attachmentId && admin && mode === "pool" && <> · <span className="text-amber-700">Ohne Beleg</span></>}
              {r.attachmentId && (
                <> · <a className="text-ledger underline-offset-2 hover:underline" href={`/api/v1/ledger/${r.id}/attachment`} target="_blank" rel="noreferrer">Beleg ansehen</a></>
              )}
            </p>
          </div>
          <div className="flex shrink-0 flex-col items-end gap-1 text-right">
            {(mode === "pool" || mode === "both" || wage) && r.cashDeltaCents !== 0 && (
              <span className="text-sm">
                <span className="me-1 text-xs text-muted">Kasse (Bar)</span>
                <Money cents={r.cashDeltaCents} signed className="font-semibold" />
              </span>
            )}
            {(mode === "pool" || mode === "both" || wage) && r.bankDeltaCents !== 0 && (
              <span className="text-sm">
                <span className="me-1 text-xs text-muted">Bankkonto</span>
                <Money cents={r.bankDeltaCents} signed className="font-semibold" />
              </span>
            )}
            {(mode === "wallet" || mode === "both") && r.walletDeltaCents !== 0 && (
              <span className="text-sm">
                {mode === "both" && <span className="me-1 text-xs text-muted">Budget</span>}
                <Money cents={r.walletDeltaCents} signed className="font-semibold" />
              </span>
            )}
            {r.claimDeltaCents !== 0 && (
              <span className="text-sm">
                <span className="me-1 text-xs text-muted">Auslage</span>
                <Money cents={r.claimDeltaCents} signed className="font-semibold" />
              </span>
            )}
            {r.partnerDeltaCents !== 0 && (
              <span className="text-sm">
                <span className="me-1 text-xs text-muted">Kapital</span>
                <Money cents={r.partnerDeltaCents} signed className="font-semibold" />
              </span>
            )}
            {admin && mode === "pool" && !r.attachmentId && (
              <AttachBelegButton ledgerEntryId={r.id} />
            )}
            {admin && mode === "pool" && r.attachmentId && (
              <DetachBelegButton ledgerEntryId={r.id} />
            )}
            {admin && DIRECTLY_REVERSIBLE.includes(r.type) && !reversed.has(r.id) && !r.closingId && (
              <EntryActions
                id={r.id} amountCents={entryAmount(r)} description={r.description ?? ""}
                bookingDate={todayKey(new Date(r.bookingDate))}
                branchId={r.branchId} branches={branches}
                persons={persons} personId={r.employeeId} partnerRole={r.partnerRole}
                canEdit={!r.receiptId} editHint={r.receiptId ? "Beleg-Buchung: über Belege prüfen korrigieren" : undefined}
              />
            )}
          </div>
        </li>
        );
      })}
    </ul>
  );
}
