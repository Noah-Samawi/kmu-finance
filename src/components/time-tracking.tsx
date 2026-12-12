"use client";

import Link from "next/link";
import { useState } from "react";
import {
  ABSENCE_LABEL, ABSENCE_STATUS_LABEL, dayLabel, fmtMinutes, monthLabel, rangeLabel, shiftMonth,
  type AbsenceKind, type AbsenceRow, type ClockAction, type ClockState, type PendingAbsence,
  type TimeMonth, type TimeRow, type TodayRow,
} from "@/domain/time-tracking";
import { btn, cx, Field, inputCls, Pill, Table, td } from "./ui";
import { ErrorNote, useApi } from "./use-api";

const STATUS_TONE = { REQUESTED: "amber", APPROVED: "green", REJECTED: "red" } as const;

/** Stempeln: Kommen, Pause, Gehen. Die Uhrzeit setzt das System. */
export function ClockCard({ state, current, absentToday, employeeId }: {
  state: ClockState; current: TimeRow | null; absentToday?: AbsenceKind | null;
  /** nur für den Admin: für wen gestempelt wird */
  employeeId?: string;
}) {
  const { call, busy, error } = useApi();
  const stamp = (action: ClockAction) => call("POST", "/api/v1/time/clock", { action, employeeId });
  const headline = state === "BREAK" ? "Pause läuft"
    : state === "WORKING" ? `Da seit ${current?.start} Uhr`
    : absentToday ? `Heute ${ABSENCE_LABEL[absentToday]}` : "Nicht eingestempelt";
  return (
    <section className="rounded-xl border border-line bg-surface p-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="text-sm text-muted">Zeiterfassung</p>
          <p className="text-xl font-semibold tracking-tight">{headline}</p>
          {current && state !== "OFF" && (
            <p className="text-sm text-muted tabular">
              {state === "BREAK" ? `Gekommen ${current.start} Uhr · ` : ""}
              {`Arbeitszeit ${fmtMinutes(current.workedMinutes)} Std. · Pause ${current.breakMinutes} Min.`}
            </p>
          )}
        </div>
        <Pill tone={state === "WORKING" ? "green" : state === "BREAK" ? "amber" : "neutral"}>
          {state === "WORKING" ? "da" : state === "BREAK" ? "Pause" : "nicht da"}
        </Pill>
      </div>
      <div className="mt-3 grid grid-cols-2 gap-2">
        {state === "OFF" && (
          <button type="button" disabled={busy} onClick={() => void stamp("IN")} className={cx(btn.base, btn.primary, "col-span-2 h-14 text-base")}>
            Kommen
          </button>
        )}
        {state === "WORKING" && (
          <button type="button" disabled={busy} onClick={() => void stamp("BREAK_START")} className={cx(btn.base, btn.secondary, "h-14 text-base")}>
            Pause
          </button>
        )}
        {state === "BREAK" && (
          <button type="button" disabled={busy} onClick={() => void stamp("BREAK_END")} className={cx(btn.base, btn.primary, "h-14 text-base")}>
            Pause beenden
          </button>
        )}
        {state !== "OFF" && (
          <button type="button" disabled={busy} className={cx(btn.base, state === "WORKING" ? btn.primary : btn.secondary, "h-14 text-base")}
            onClick={() => { if (confirm("Jetzt ausstempeln?")) void stamp("OUT"); }}>
            Gehen
          </button>
        )}
      </div>
      {error && <div className="mt-3"><ErrorNote error={error} /></div>}
    </section>
  );
}

/** Urlaub oder Krank eintragen (Admin) oder melden (Mitarbeiter) */
export function AbsenceForm({ employeeId, initial, submitLabel, onDone, onCancel }: {
  /** gesetzt = Admin trägt für diese Person ein */
  employeeId?: string;
  initial?: AbsenceRow;
  submitLabel: string;
  onDone?: () => void;
  onCancel?: () => void;
}) {
  const { call, busy, error } = useApi();
  const [kind, setKind] = useState<AbsenceKind>(initial?.kind ?? "VACATION");
  const [fromDay, setFromDay] = useState(initial?.fromDay ?? "");
  const [toDay, setToDay] = useState(initial?.toDay ?? "");
  const [note, setNote] = useState(initial?.note ?? "");
  return (
    <form className="grid gap-3 sm:grid-cols-2" onSubmit={async (e) => {
      e.preventDefault();
      const body = { kind, fromDay, toDay: toDay || fromDay, note: note || null };
      const ok = initial
        ? await call("PUT", `/api/v1/absences/${initial.id}`, body)
        : await call("POST", "/api/v1/absences", { ...body, employeeId });
      if (ok) {
        if (!initial) { setFromDay(""); setToDay(""); setNote(""); }
        onDone?.();
      }
    }}>
      <Field label="Art" className="sm:col-span-2">
        <select value={kind} onChange={(e) => setKind(e.target.value as AbsenceKind)} className={inputCls}>
          <option value="VACATION">Urlaub</option>
          <option value="SICK">Krank</option>
        </select>
      </Field>
      <Field label="Von"><input type="date" required value={fromDay} onChange={(e) => setFromDay(e.target.value)} className={inputCls} /></Field>
      <Field label="Bis" hint="Leer = nur dieser eine Tag">
        <input type="date" value={toDay} min={fromDay || undefined} onChange={(e) => setToDay(e.target.value)} className={inputCls} />
      </Field>
      <Field label="Hinweis (optional)" className="sm:col-span-2">
        <input value={note} onChange={(e) => setNote(e.target.value)} maxLength={200} className={inputCls} dir="auto" />
      </Field>
      <div className="flex flex-wrap gap-2 sm:col-span-2">
        <button disabled={busy} className={cx(btn.base, btn.primary, btn.sm)}>{submitLabel}</button>
        {onCancel && <button type="button" className={cx(btn.base, btn.secondary, btn.sm)} onClick={onCancel}>Abbrechen</button>}
      </div>
      {error && <div className="sm:col-span-2"><ErrorNote error={error} /></div>}
    </form>
  );
}

/** Admin: Monat einer Person mit Kommen, Gehen, Pause. Alles änderbar. */
export function TimePanel({ employeeId, data, currentMonth }: { employeeId: string; data: TimeMonth; currentMonth: string }) {
  const { call, busy, error, setError } = useApi();
  const [editing, setEditing] = useState<string | null>(null);
  const [day, setDay] = useState("");
  const [start, setStart] = useState("");
  const [end, setEnd] = useState("");
  const [pause, setPause] = useState("0");
  const [note, setNote] = useState("");

  function open(row?: TimeRow) {
    setError(null);
    setEditing(row ? row.id : "new");
    setDay(row?.day ?? (data.month === currentMonth ? data.today : `${data.month}-01`));
    setStart(row?.start ?? "");
    setEnd(row?.end ?? "");
    setPause(String(row?.breakMinutes ?? 0));
    setNote(row?.note ?? "");
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    const body = { day, start, end: end || null, breakMinutes: Number(pause) || 0, note: note || null };
    const ok = editing === "new"
      ? await call("POST", `/api/v1/employees/${employeeId}/time`, body)
      : await call("PUT", `/api/v1/employees/${employeeId}/time/${editing}`, body);
    if (ok) setEditing(null);
  }

  const form = (
    <form className="grid gap-3 bg-paper p-3 sm:grid-cols-5" onSubmit={(e) => void save(e)}>
      <Field label="Tag"><input type="date" required value={day} max={data.today} onChange={(e) => setDay(e.target.value)} className={inputCls} /></Field>
      <Field label="Kommen"><input type="time" required value={start} onChange={(e) => setStart(e.target.value)} className={inputCls} /></Field>
      <Field label="Gehen" hint="Früher als Kommen = Folgetag">
        <input type="time" value={end} onChange={(e) => setEnd(e.target.value)} className={inputCls} />
      </Field>
      <Field label="Pause (Min.)"><input inputMode="numeric" value={pause} onChange={(e) => setPause(e.target.value)} className={cx(inputCls, "text-right tabular")} /></Field>
      <Field label="Hinweis"><input value={note} onChange={(e) => setNote(e.target.value)} maxLength={200} className={inputCls} dir="auto" /></Field>
      <div className="flex flex-wrap gap-2 sm:col-span-5">
        <button disabled={busy} className={cx(btn.base, btn.primary, btn.sm)}>Speichern</button>
        <button type="button" className={cx(btn.base, btn.secondary, btn.sm)} onClick={() => setEditing(null)}>Abbrechen</button>
      </div>
      {error && <div className="sm:col-span-5"><ErrorNote error={error} /></div>}
    </form>
  );

  const t = data.totals;
  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 md:px-5">
        <div className="flex items-center gap-3">
          <Link href={`?zeit=${shiftMonth(data.month, -1)}#zeit`} scroll={false} className="text-sm font-medium text-ledger hover:underline" aria-label="Vormonat">←</Link>
          <span className="font-semibold">{monthLabel(data.month)}</span>
          {data.month < currentMonth
            ? <Link href={`?zeit=${shiftMonth(data.month, 1)}#zeit`} scroll={false} className="text-sm font-medium text-ledger hover:underline" aria-label="Folgemonat">→</Link>
            : <span className="text-sm text-muted/50">→</span>}
        </div>
        <button type="button" className="text-sm font-medium text-ledger hover:underline" onClick={() => (editing === "new" ? setEditing(null) : open())}>
          {editing === "new" ? "Schließen" : "+ Zeit eintragen"}
        </button>
      </div>
      <dl className="grid grid-cols-2 gap-x-6 gap-y-2 border-y border-line px-4 py-3 text-sm tabular sm:grid-cols-5 md:px-5">
        <div><dt className="text-muted">Stunden</dt><dd className="text-lg font-semibold">{fmtMinutes(t.workedMinutes)}</dd></div>
        <div><dt className="text-muted">Arbeitstage</dt><dd className="text-lg font-semibold">{t.days}</dd></div>
        <div><dt className="text-muted">Pause</dt><dd>{fmtMinutes(t.breakMinutes)}</dd></div>
        <div><dt className="text-muted">Urlaub</dt><dd>{t.vacationDays} {t.vacationDays === 1 ? "Tag" : "Tage"}</dd></div>
        <div><dt className="text-muted">Krank</dt><dd>{t.sickDays} {t.sickDays === 1 ? "Tag" : "Tage"}</dd></div>
      </dl>
      {t.open > 0 && (
        <p className="border-b border-line bg-minus-soft px-4 py-2 text-sm text-minus md:px-5">
          {t.open === 1 ? "Bei einer Schicht fehlt das Gehen." : `Bei ${t.open} Schichten fehlt das Gehen.`} Bitte unter „Ändern“ eintragen, sonst zählt sie 0 Stunden.
        </p>
      )}
      {editing === "new" && form}
      {data.rows.length === 0 ? (
        <p className="px-4 py-8 text-center text-sm text-muted">Keine Zeiten in diesem Monat.</p>
      ) : (
        <Table head={["Tag", "Kommen", "Gehen", "Pause", "Stunden", ""]}>
          {data.rows.map((r) => (
            editing === r.id ? (
              <tr key={r.id}><td colSpan={6} className="p-0">{form}</td></tr>
            ) : (
              <tr key={r.id} className={r.forgotten ? "bg-minus-soft" : undefined}>
                <td className={td}>
                  <span className="font-medium">{dayLabel(r.day)}</span>
                  {r.note && <span className="block text-xs text-muted" dir="auto">{r.note}</span>}
                </td>
                <td className={cx(td, "tabular")}>{r.start}</td>
                <td className={cx(td, "tabular")}>
                  {r.end ? <>{r.end}{r.overnight && <span className="text-xs text-muted"> +1</span>}</>
                    : r.forgotten ? <span className="font-semibold text-minus">fehlt</span>
                    : <Pill tone={r.onBreak ? "amber" : "green"}>{r.onBreak ? "Pause" : "läuft"}</Pill>}
                  {r.stamped && <span className="block text-xs text-muted">gestempelt {r.stamped}</span>}
                  {r.manual && <span className="block text-xs text-muted">von Hand</span>}
                </td>
                <td className={cx(td, "tabular")}>
                  {r.breakMinutes} Min.
                  {r.missingBreakMinutes > 0 && <span className="block text-xs text-amber">{r.missingBreakMinutes} Min. zu wenig</span>}
                </td>
                <td className={cx(td, "tabular font-semibold")}>{r.forgotten ? "–" : fmtMinutes(r.workedMinutes)}</td>
                <td className={cx(td, "text-end")}>
                  <span className="inline-flex gap-3 text-sm font-medium">
                    <button type="button" disabled={busy} className="text-ledger hover:underline" onClick={() => open(r)}>Ändern</button>
                    <button type="button" disabled={busy} className="text-minus hover:underline"
                      onClick={() => {
                        if (confirm(`Zeit vom ${dayLabel(r.day)} (${r.start}–${r.end ?? "offen"}) löschen?`)) {
                          void call("DELETE", `/api/v1/employees/${employeeId}/time/${r.id}`);
                        }
                      }}>Löschen</button>
                  </span>
                </td>
              </tr>
            )
          ))}
        </Table>
      )}
      {editing === null && error && <div className="p-3"><ErrorNote error={error} /></div>}
    </div>
  );
}

/** Admin: Urlaub und Krank einer Person, mit Bestätigen, Ändern, Löschen */
export function AbsencePanel({ employeeId, absences, year }: {
  employeeId: string; absences: AbsenceRow[]; year: TimeMonth["year"];
}) {
  const { call, busy, error } = useApi();
  const [mode, setMode] = useState<string | null>(null);
  const days = (n: number) => `${n} ${n === 1 ? "Tag" : "Tage"}`;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted">
          {`${year.year}: Urlaub ${days(year.vacationDays)} · Krank ${days(year.sickDays)} (bestätigt, Kalendertage)`}
        </p>
        <button type="button" className="text-sm font-medium text-ledger hover:underline" onClick={() => setMode(mode === "new" ? null : "new")}>
          {mode === "new" ? "Schließen" : "+ Urlaub / Krank eintragen"}
        </button>
      </div>
      {mode === "new" && (
        <div className="rounded-lg border border-line bg-paper p-3">
          <AbsenceForm employeeId={employeeId} submitLabel="Eintragen" onDone={() => setMode(null)} onCancel={() => setMode(null)} />
        </div>
      )}
      {absences.length === 0 ? (
        <p className="text-sm text-muted">Kein Urlaub und keine Kranktage in {year.year}.</p>
      ) : (
        <ul className="divide-y divide-line overflow-hidden rounded-lg border border-line">
          {absences.map((a) => (
            <li key={a.id} className="px-3 py-2">
              {mode === a.id ? (
                <AbsenceForm initial={a} submitLabel="Speichern" onDone={() => setMode(null)} onCancel={() => setMode(null)} />
              ) : (
                <div className="flex flex-wrap items-center gap-3">
                  <Pill tone={a.kind === "SICK" ? "red" : "green"}>{ABSENCE_LABEL[a.kind]}</Pill>
                  <span className="min-w-0 flex-1">
                    <span className="block font-medium tabular">{rangeLabel(a.fromDay, a.toDay)} · {days(a.days)}</span>
                    {a.note && <span className="block text-xs text-muted" dir="auto">{a.note}</span>}
                  </span>
                  <Pill tone={STATUS_TONE[a.status]}>{ABSENCE_STATUS_LABEL[a.status]}</Pill>
                  <span className="inline-flex flex-wrap gap-3 text-sm font-medium">
                    {a.status !== "APPROVED" && (
                      <button type="button" disabled={busy} className="text-ledger hover:underline"
                        onClick={() => void call("PUT", `/api/v1/absences/${a.id}`, { status: "APPROVED" })}>Bestätigen</button>
                    )}
                    {a.status === "REQUESTED" && (
                      <button type="button" disabled={busy} className="text-muted hover:text-minus hover:underline"
                        onClick={() => void call("PUT", `/api/v1/absences/${a.id}`, { status: "REJECTED" })}>Ablehnen</button>
                    )}
                    <button type="button" disabled={busy} className="text-ledger hover:underline" onClick={() => setMode(a.id)}>Ändern</button>
                    <button type="button" disabled={busy} className="text-minus hover:underline"
                      onClick={() => {
                        if (confirm(`${ABSENCE_LABEL[a.kind]} ${rangeLabel(a.fromDay, a.toDay)} löschen?`)) void call("DELETE", `/api/v1/absences/${a.id}`);
                      }}>Löschen</button>
                  </span>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      <ErrorNote error={error} />
    </div>
  );
}

/** Admin: wer ist heute da. Stempeln für alle, auch für Personen ohne Login. */
export function TodayPanel({ rows, pending }: { rows: TodayRow[]; pending: PendingAbsence[] }) {
  const { call, busy, error } = useApi();
  const stamp = (employeeId: string, action: ClockAction) => call("POST", "/api/v1/time/clock", { action, employeeId });
  const small = cx(btn.base, btn.sm);
  return (
    <div>
      {pending.length > 0 && (
        <ul className="divide-y divide-line border-b border-line bg-amber-soft">
          {pending.map((a) => (
            <li key={a.id} className="flex flex-wrap items-center gap-3 px-4 py-3 md:px-5">
              <span className="min-w-0 flex-1">
                <span className="block font-medium">{a.name} meldet {ABSENCE_LABEL[a.kind]}</span>
                <span className="block text-sm text-muted tabular">
                  {rangeLabel(a.fromDay, a.toDay)} · {a.days} {a.days === 1 ? "Tag" : "Tage"}{a.note ? ` · ${a.note}` : ""}
                </span>
              </span>
              <button type="button" disabled={busy} className={cx(small, btn.primary)}
                onClick={() => void call("PUT", `/api/v1/absences/${a.id}`, { status: "APPROVED" })}>Bestätigen</button>
              <button type="button" disabled={busy} className={cx(small, btn.secondary)}
                onClick={() => void call("PUT", `/api/v1/absences/${a.id}`, { status: "REJECTED" })}>Ablehnen</button>
            </li>
          ))}
        </ul>
      )}
      <ul className="divide-y divide-line">
        {rows.map((r) => {
          const label = r.state === "WORKING" ? "da" : r.state === "BREAK" ? "Pause"
            : r.absence ? ABSENCE_LABEL[r.absence] : r.left ? "gegangen" : "nicht da";
          const tone = r.state === "WORKING" ? "green" : r.state === "BREAK" || r.absence ? "amber" : "neutral";
          const detail = r.state !== "OFF" ? `seit ${r.since} Uhr · ${fmtMinutes(r.workedMinutes)} Std.`
            : r.left ? `${r.since}–${r.left} Uhr · ${fmtMinutes(r.workedMinutes)} Std.`
            : r.canLogin ? "heute noch nicht gestempelt" : "ohne Login, hier stempeln";
          return (
            <li key={r.employeeId} className="flex flex-wrap items-center gap-3 px-4 py-3 md:px-5">
              <span className="min-w-0 flex-1">
                <Link href={`/admin/employees/${r.employeeId}#zeit`} className="font-medium hover:underline">{r.name}</Link>
                <span className="block text-sm text-muted tabular">{detail}</span>
                {r.forgottenCount > 0 && (
                  <Link href={`/admin/employees/${r.employeeId}?zeit=${r.forgottenMonth}#zeit`} className="block text-sm font-medium text-minus hover:underline">
                    {r.forgottenCount === 1 ? "Gehen fehlt bei einer Schicht" : `Gehen fehlt bei ${r.forgottenCount} Schichten`}
                  </Link>
                )}
              </span>
              <Pill tone={tone}>{label}</Pill>
              <span className="inline-flex gap-2">
                {r.state === "OFF" && <button type="button" disabled={busy} className={cx(small, btn.primary)} onClick={() => void stamp(r.employeeId, "IN")}>Kommen</button>}
                {r.state === "WORKING" && <button type="button" disabled={busy} className={cx(small, btn.secondary)} onClick={() => void stamp(r.employeeId, "BREAK_START")}>Pause</button>}
                {r.state === "BREAK" && <button type="button" disabled={busy} className={cx(small, btn.secondary)} onClick={() => void stamp(r.employeeId, "BREAK_END")}>Pause Ende</button>}
                {r.state !== "OFF" && <button type="button" disabled={busy} className={cx(small, btn.primary)} onClick={() => void stamp(r.employeeId, "OUT")}>Gehen</button>}
              </span>
            </li>
          );
        })}
      </ul>
      {error && <div className="p-3"><ErrorNote error={error} /></div>}
    </div>
  );
}
