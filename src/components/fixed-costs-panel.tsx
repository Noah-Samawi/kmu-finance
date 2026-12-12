"use client";

import { useState } from "react";
import { categoryLabel } from "@/domain/cash";
import { centsToPlain, formatCents } from "@/domain/money";
import type { FixedCostMonthRow } from "@/domain/fixed-costs";
import { BranchSelect, CategoryField, type BranchOption } from "./branch-category";
import { btn, cx, Field, inputCls, Section } from "./ui";
import { ErrorNote, useApi } from "./use-api";

type Person = { id: string; name: string; role: "EMPLOYEE" | "PARTNER" };

/** Fixkosten des laufenden Monats: rot = offen, grün = bezahlt oder abgehakt. */
export function FixedCostsPanel({
  monthLabel, month, rows, done, total, openExpectedCents, persons, branches,
}: {
  monthLabel: string;
  month: string;
  rows: FixedCostMonthRow[];
  done: number;
  total: number;
  openExpectedCents: number;
  persons: Person[];
  branches: BranchOption[];
}) {
  const { call, busy, error, setError } = useApi();
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [amount, setAmount] = useState("");
  const [category, setCategory] = useState("");
  const [employeeId, setEmployeeId] = useState("");
  const [branchId, setBranchId] = useState("");
  const [country, setCountry] = useState("");

  function resetForm() {
    setName(""); setAmount(""); setCategory(""); setEmployeeId(""); setBranchId(""); setCountry("");
  }

  async function toggle(row: FixedCostMonthRow) {
    await call("POST", `/api/v1/fixed-costs/${row.id}/mark`, { month, done: !row.paid });
  }

  async function save(e: React.FormEvent, id?: string) {
    e.preventDefault();
    const body = {
      name, expectedCents: amount || null, category: employeeId ? "LOHN" : (category || null),
      employeeId: employeeId || null, branchId: branchId || null, country: country || null,
    };
    const r = await call("POST", id ? `/api/v1/fixed-costs/${id}` : "/api/v1/fixed-costs", body);
    if (r) {
      resetForm();
      setOpen(false);
      setEditing(null);
    }
  }

  function startEdit(row: FixedCostMonthRow) {
    setError(null);
    setOpen(false);
    setEditing(row.id);
    setName(row.name);
    setAmount(row.expectedCents != null ? centsToPlain(row.expectedCents) : "");
    setCategory(row.employeeId ? "LOHN" : (row.category ?? ""));
    setEmployeeId(row.employeeId ?? "");
    setBranchId(row.branchId ?? "");
    setCountry(row.country ?? "");
  }

  const form = (id?: string) => (
    <form className="grid gap-3 sm:grid-cols-2" onSubmit={(e) => void save(e, id)}>
      <Field label="Name">
        <input value={name} onChange={(e) => setName(e.target.value)} required minLength={2} maxLength={80}
          placeholder="z. B. Miete, Strom, Gas" className={inputCls} />
      </Field>
      <Field label="Üblicher Betrag (optional)">
        <input value={amount} onChange={(e) => setAmount(e.target.value)} inputMode="decimal" placeholder="0,00" className={cx(inputCls, "text-right tabular")} />
      </Field>
      <CategoryField
        label="Kategorie (optional)"
        allowEmpty
        disabled={!!employeeId}
        value={employeeId ? "LOHN" : category}
        onChange={setCategory}
      />
      <Field label="Lohn für Person (optional)">
        <select value={employeeId} onChange={(e) => {
          const next = e.target.value;
          setEmployeeId(next);
          const person = persons.find((p) => p.id === next);
          if (person) setName((n) => n.trim() ? n : `Lohn ${person.name}`);
          if (next) setCategory("LOHN");
        }} className={inputCls}>
          <option value="">— keine Person —</option>
          {persons.map((p) => <option key={p.id} value={p.id}>{p.name}{p.role === "PARTNER" ? " (Gesellschafter)" : ""}</option>)}
        </select>
      </Field>
      <BranchSelect branches={branches} label="Herkunft" value={branchId} onChange={setBranchId} />
      <Field label="Land (optional)">
        <input value={country} onChange={(e) => setCountry(e.target.value)} maxLength={40}
          placeholder="z. B. Deutschland" className={inputCls} />
      </Field>
      <div className="sm:col-span-2">
        <ErrorNote error={error} />
        <button disabled={busy} className={cx(btn.base, btn.primary, btn.sm)}>{id ? "Speichern" : "Fixkosten anlegen"}</button>
      </div>
    </form>
  );

  return (
    <Section
      title={`Fixkosten ${monthLabel}`}
      actions={
        <button type="button" className="text-sm font-medium text-ledger hover:underline" onClick={() => { setOpen((v) => !v); setEditing(null); resetForm(); setError(null); }}>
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
            <li key={row.id} className={cx("px-3 py-2", row.paid ? "bg-ledger-soft" : "bg-minus-soft")}>
              <div className="flex items-center gap-3">
                <input
                  type="checkbox"
                  className="h-4 w-4 accent-[var(--color-ledger)]"
                  checked={row.paid}
                  disabled={busy || (row.auto && row.paid && !row.manual)}
                  title={row.auto && row.paid ? "Durch eine Buchung in diesem Monat erledigt" : "Diesen Monat als erledigt markieren"}
                  onChange={() => void toggle(row)}
                />
                <span className="min-w-0 flex-1">
                  <span className={cx("block font-medium", row.paid ? "text-ledger" : "text-minus")}>{row.name}</span>
                  <span className="block text-xs text-muted">
                    {row.personName ? `Lohn · ${row.personName}` : row.category ? categoryLabel(row.category) : "Fixkosten"}
                    {row.branchName ? ` · ${row.branchName}` : ""}
                    {row.country ? ` · ${row.country}` : ""}
                    {row.dismissed ? " · Haken zurückgenommen" : row.auto && row.paid ? " · Buchung erkannt" : row.manual ? " · abgehakt" : " · offen"}
                  </span>
                </span>
                <span className={cx("tabular text-sm font-semibold", row.paid ? "text-ledger" : "text-minus")}>
                  {row.expectedCents != null ? formatCents(row.expectedCents) : "–"}
                </span>
                <div className="flex flex-wrap justify-end gap-x-3 text-xs font-medium">
                  <button type="button" disabled={busy} className="text-ledger hover:underline"
                    onClick={() => editing === row.id ? setEditing(null) : startEdit(row)}>Ändern</button>
                  {row.paid && (
                    <button type="button" disabled={busy} className="text-muted hover:text-minus hover:underline"
                      onClick={() => {
                        if (confirm(`Haken für „${row.name}“ in diesem Monat zurücknehmen? Es wird kein Geld storniert.`)) {
                          void call("POST", `/api/v1/fixed-costs/${row.id}/storno`, { month });
                        }
                      }}>Stornieren</button>
                  )}
                  <button type="button" disabled={busy} className="text-minus hover:underline"
                    onClick={() => { if (confirm(`„${row.name}“ aus der Fixkosten-Liste nehmen?`)) void call("POST", `/api/v1/fixed-costs/${row.id}/remove`); }}>
                    Löschen
                  </button>
                </div>
              </div>
              {editing === row.id && <div className="mt-3">{form(row.id)}</div>}
            </li>
          ))}
        </ul>
      )}
      {open && form()}
      {!open && editing === null && <ErrorNote error={error} />}
      <p className="mt-2 text-xs text-muted">Abhaken, Ändern, Stornieren und Löschen buchen kein Geld. Eine passende Ausgabe oder Lohnzahlung in diesem Monat setzt die Zeile von selbst auf grün.</p>
    </Section>
  );
}
