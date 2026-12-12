import { body, query, route } from "@/lib/api";
import { getTimeMonth, saveTimeEntry, timeEntrySchema } from "@/application/hr/time";

type P = { id: string };

/** Monat einer Person: ?month=JJJJ-MM */
export const GET = route<P>(["ADMIN"], async ({ req, ctx, params }) =>
  getTimeMonth(ctx, params.id, query(req).month || undefined));

/** Schicht von Hand eintragen */
export const POST = route<P>(["ADMIN"], async ({ req, ctx, params }) =>
  saveTimeEntry(ctx, params.id, await body(req, timeEntrySchema)));
