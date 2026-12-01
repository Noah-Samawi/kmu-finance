"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import type { BranchOption } from "@/components/branch-category";
import { BelegReview } from "./beleg-review";

/**
 * Client-Wrapper: schließt das Prüffenster SOFORT (nicht erst, wenn die neue Seite geladen ist)
 * und entfernt ?beleg= aus der URL. Nach „Speichern & Buchen“ geht es zur Belegablage.
 */
export function BelegReviewHost({ belegId, branches, today }: {
  belegId: string; branches?: BranchOption[]; today: string;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(true);
  if (!open) return null;
  return (
    <BelegReview
      belegId={belegId}
      branches={branches}
      today={today}
      onClose={() => {
        setOpen(false);
        const u = new URL(window.location.href);
        u.searchParams.delete("beleg");
        router.push(u.pathname + (u.search || "?tab=inbox"));
      }}
      onBooked={() => {
        setOpen(false);
        router.push("/admin/receipts?tab=filed");
      }}
    />
  );
}
