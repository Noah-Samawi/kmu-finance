"use client";

import { useState } from "react";
import { btn, cx, inputCls } from "@/components/ui";
import { ErrorNote, useApi } from "@/components/use-api";

/** Kontoauszug entfernen + daraus gebuchte Buchungen rückgängig machen (Pflicht-Grund). */
export function StatementRemove({ id, label }: { id: string; label: string }) {
  const { call, busy, error, setError } = useApi();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");

  async function remove() {
    const res = await call("POST", `/api/v1/bank/statements/${id}/remove`, { reason });
    if (res) {
      setOpen(false);
      // war dieser Auszug gerade geöffnet, zurück zur Liste
      if (new URLSearchParams(window.location.search).get("id") === id) window.history.replaceState(null, "", "/admin/bank");
    }
  }

  if (!open) {
    return (
      <button type="button" className="text-xs text-minus hover:underline" onClick={() => { setOpen(true); setError(null); }}>
        Entfernen
      </button>
    );
  }
  return (
    <div className="mt-2 space-y-2 rounded-lg border border-minus/25 bg-minus-soft p-3">
      <p className="text-xs text-minus">
        „{label}“ entfernen? Alle daraus gebuchten Einnahmen, Ausgaben und Geldautomat-Buchungen werden rückgängig gemacht
        (Kasse und Bank werden neu berechnet). Bereits vorher vorhandene Buchungen bleiben unberührt.
      </p>
      <input
        className={cx(inputCls)} placeholder="Grund (z. B. falscher Auszug hochgeladen)" value={reason}
        onChange={(e) => setReason(e.target.value)} maxLength={200}
      />
      <ErrorNote error={error} />
      <div className="flex gap-2">
        <button type="button" className={cx(btn.base, btn.danger, btn.sm)} disabled={busy || reason.trim().length < 3} onClick={remove}>
          {busy ? "Entferne …" : "Auszug entfernen & Buchungen rückgängig"}
        </button>
        <button type="button" className={cx(btn.base, btn.secondary, btn.sm)} disabled={busy} onClick={() => setOpen(false)}>Abbrechen</button>
      </div>
    </div>
  );
}
