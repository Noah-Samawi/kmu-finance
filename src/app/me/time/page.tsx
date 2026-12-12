import type { Metadata } from "next";
import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { getTimeMonth } from "@/application/hr/time";
import { Pill, Section } from "@/components/ui";
import { AbsenceForm, ClockCard } from "@/components/time-tracking";
import { monthKey } from "@/domain/period";
import {
  ABSENCE_LABEL, ABSENCE_STATUS_LABEL, dayLabel, fmtMinutes, monthLabel, rangeLabel, shiftMonth,
} from "@/domain/time-tracking";

export const metadata: Metadata = { title: "Meine Zeiten" };

const STATUS_TONE = { REQUESTED: "amber", APPROVED: "green", REJECTED: "red" } as const;

export default async function MeTimePage({ searchParams }: { searchParams: Promise<{ month?: string }> }) {
  const user = await requireUser("EMPLOYEE");
  const sp = await searchParams;
  const thisMonth = monthKey();
  const month = sp.month && /^\d{4}-\d{2}$/.test(sp.month) && sp.month <= thisMonth ? sp.month : thisMonth;
  const t = await getTimeMonth(user, user.userId, month);
  const days = (n: number) => `${n} ${n === 1 ? "Tag" : "Tage"}`;

  return (
    <div className="space-y-5">
      <ClockCard state={t.state} current={t.current} absentToday={t.absentToday} />

      <Section
        title={monthLabel(t.month)}
        flush
        actions={
          <span className="flex items-center gap-4 text-sm font-medium">
            <Link href={`/me/time?month=${shiftMonth(t.month, -1)}`} className="text-ledger" aria-label="Vormonat">←</Link>
            {t.month < thisMonth
              ? <Link href={`/me/time?month=${shiftMonth(t.month, 1)}`} className="text-ledger" aria-label="Folgemonat">→</Link>
              : <span className="text-muted/50">→</span>}
          </span>
        }
      >
        <dl className="grid grid-cols-2 gap-x-6 gap-y-2 border-b border-line px-4 py-3 text-sm tabular">
          <div><dt className="text-muted">Stunden</dt><dd className="text-lg font-semibold">{fmtMinutes(t.totals.workedMinutes)}</dd></div>
          <div><dt className="text-muted">Arbeitstage</dt><dd className="text-lg font-semibold">{t.totals.days}</dd></div>
          <div><dt className="text-muted">Urlaub</dt><dd>{days(t.totals.vacationDays)}</dd></div>
          <div><dt className="text-muted">Krank</dt><dd>{days(t.totals.sickDays)}</dd></div>
        </dl>
        {t.rows.length === 0 ? (
          <p className="px-4 py-8 text-center text-sm text-muted">Keine Zeiten in diesem Monat.</p>
        ) : (
          <ul className="divide-y divide-line">
            {[...t.rows].reverse().map((r) => (
              <li key={r.id} className="flex items-center justify-between gap-3 px-4 py-3">
                <span>
                  <span className="block font-medium">{dayLabel(r.day)}</span>
                  <span className="block text-sm text-muted tabular">
                    {r.start}–{r.end ?? (r.forgotten ? "Gehen fehlt" : "läuft")} · Pause {r.breakMinutes} Min.
                  </span>
                </span>
                {r.forgotten
                  ? <Pill tone="red">offen</Pill>
                  : <span className="font-semibold tabular">{fmtMinutes(r.workedMinutes)}</span>}
              </li>
            ))}
          </ul>
        )}
        <p className="border-t border-line px-4 py-3 text-xs text-muted">Zeiten ändert nur die Verwaltung. Stimmt etwas nicht, bitte dort melden.</p>
      </Section>

      <Section title="Urlaub & Krank">
        <p className="mb-3 text-sm text-muted">
          {`${t.year.year}: Urlaub ${days(t.year.vacationDays)} · Krank ${days(t.year.sickDays)} (bestätigt)`}
        </p>
        {t.absences.length > 0 && (
          <ul className="mb-4 divide-y divide-line overflow-hidden rounded-lg border border-line">
            {t.absences.map((a) => (
              <li key={a.id} className="flex items-center justify-between gap-3 px-3 py-2">
                <span>
                  <span className="block font-medium">{ABSENCE_LABEL[a.kind]} · {days(a.days)}</span>
                  <span className="block text-sm text-muted tabular">{rangeLabel(a.fromDay, a.toDay)}</span>
                </span>
                <Pill tone={STATUS_TONE[a.status]}>{ABSENCE_STATUS_LABEL[a.status]}</Pill>
              </li>
            ))}
          </ul>
        )}
        <AbsenceForm submitLabel="Melden" />
        <p className="mt-3 text-xs text-muted">Die Meldung geht an die Verwaltung und gilt erst, wenn sie bestätigt ist.</p>
      </Section>
    </div>
  );
}
