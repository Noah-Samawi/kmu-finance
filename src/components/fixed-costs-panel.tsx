"use client";

import { useState } from "react";
import { EXPENSE_CATEGORIES, categoryLabel } from "@/domain/cash";
import { formatCents } from "@/domain/money";
import type { FixedCostMonthRow } from "@/domain/fixed-costs";
import { btn, cx, Field, inputCls, Section } from "./ui";
import { ErrorNote, useApi } from "./use-api";

type Person = { id: string; name: string; role: "EMPLOYEE" | "PARTNER" };

/** Fixkosten des laufenden Monats: rot = offen, grün = bezahlt oder abgehakt. */
export function FixedCostsPanel({
  monthLabel, month, rows, done, total, openExpectedCents, persons,
}: {
  monthLabel: string;
  month: string;
  rows: FixedCostMonthRow[];
  done: number;
  total: number;
  openExpectedCents: number;
  persons: Person[];
}) {
  const { call, busy, error, setError } = useApi();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [amount, setAmount] = useState("");
  const [category, setCategory] = useState("");
  const [employeeId, setEmployeeId] = useState("");

  async function toggle(row: FixedCostMonthRow) {
    await call("POST", `/api/v1/fixed-costs/${row.id}/mark`, { month, done: !row.paid });
  }

  async function add(e: React.FormEvent) {
    e.preventDefault();
    const r = await call("POST", "/api/v1/fixed-costs", {
      name, expectedCents: amount || null, category: category || null, employeeId: employeeId || null,
    });
    if (r) {
      setName(""); setAmount(""); setCategory(""); setEmployeeId(""); setOpen(false);
    }
  }

  return (
    <Section
      title={`Fixkosten ${monthLabel}`}
      actions={
        <button type="button" className="text-sm font-medium text-ledger hover:underline" onClick={() => { setOpen((v) => !v); setError(null); }}>
          {open ? "Schließen" : "+ Anlegen"}
        </button>
      }
    >
      <p className="mb-3 text-sm text-muted">
        {total === 0
          ? "Noch nichts angelegt. Miete, Strom, Gas, Internet und Lohn je Person einmal eintragen."
          : `${done} von ${total} erledigt${openExpectedCents > 0 ? ` · offen ${formatCents(openExpectedCents)}` : ""}`}
      </p>
      {rows.length > 0 && (
        <ul className="mb-3 divide-y divide-line overflow-hidden rounded-lg border border-line">
          {rows.map((row) => (
            <li key={row.id} className={cx("flex items-center gap-3 px-3 py-2", row.paid ? "bg-ledger-soft" : "bg-minus-soft")}>
              <input
                type="checkbox"
                className="h-4 w-4 accent-[var(--color-ledger)]"
                checked={row.paid}
                disabled={busy || row.auto}
                title={row.auto && row.paid ? "Durch eine Buchung in diesem Monat erledigt" : "Diesen Monat als erledigt markieren"}
                onChange={() => void toggle(row)}
              />
              <span className="min-w-0 flex-1">
                <span className={cx("block font-medium", row.paid ? "text-ledger" : "text-minus")}>{row.name}</span>
                <span className="block text-xs text-muted">
                  {row.personName ? `Lohn · ${row.personName}` : row.category ? categoryLabel(row.category) : "Fixkosten"}
                  {row.auto && row.paid ? " · Buchung erkannt" : row.manual ? " · abgehakt" : " · offen"}
                </span>
              </span>
              <span className={cx("tabular text-sm font-semibold", row.paid ? "text-ledger" : "text-minus")}>
                {row.expectedCents != null ? formatCents(row.expectedCents) : "–"}
              </span>
              <button type="button" className="text-xs text-muted hover:text-minus" disabled={busy}
                onClick={() => { if (confirm(`„${row.name}“ aus der Fixkosten-Liste nehmen?`)) void call("POST", `/api/v1/fixed-costs/${row.id}/remove`); }}>
                Entfernen
              </button>
            </li>
          ))}
        </ul>
      )}
      {open && (
        <form className="grid gap-3 sm:grid-cols-2" onSubmit={(e) => void add(e)}>
          <Field label="Name">
            <input value={name} onChange={(e) => setName(e.target.value)} required minLength={2} maxLength={80}
              placeholder="z. B. Miete, Strom, Gas" className={inputCls} />
          </Field>
          <Field label="Üblicher Betrag (optional)">
            <input value={amount} onChange={(e) => setAmount(e.target.value)} inputMode="decimal" placeholder="0,00" className={cx(inputCls, "text-right tabular")} />
          </Field>
          <Field label="Kategorie (optional)">
            <select value={category} onChange={(e) => setCategory(e.target.value)} className={inputCls} disabled={!!employeeId}>
              <option value="">— keine —</option>
              {Object.entries(EXPENSE_CATEGORIES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </Field>
          <Field label="Lohn für Person (optional)">
            <select value={employeeId} onChange={(e) => {
              const id = e.target.value;
              setEmployeeId(id);
              const person = persons.find((p) => p.id === id);
              if (person) setName((n) => n.trim() ? n : `Lohn ${person.name}`);
              if (id) setCategory("LOHN");
            }} className={inputCls}>
              <option value="">— keine Person —</option>
              {persons.map((p) => <option key={p.id} value={p.id}>{p.name}{p.role === "PARTNER" ? " (Gesellschafter)" : ""}</option>)}
            </select>
          </Field>
          <div className="sm:col-span-2">
            <ErrorNote error={error} />
            <button disabled={busy} className={cx(btn.base, btn.primary, btn.sm)}>Fixkosten anlegen</button>
          </div>
        </form>
      )}
      {!open && <ErrorNote error={error} />}
      <p className="mt-2 text-xs text-muted">Abhaken bucht kein Geld. Eine passende Ausgabe oder Lohnzahlung in diesem Monat setzt die Zeile von selbst auf grün.</p>
    </Section>
  );
}
