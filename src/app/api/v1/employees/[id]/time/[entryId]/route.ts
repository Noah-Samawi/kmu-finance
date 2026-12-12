import { body, route } from "@/lib/api";
import { deleteTimeEntry, saveTimeEntry, timeEntrySchema } from "@/application/hr/time";

type P = { id: string; entryId: string };

/** Kommen, Gehen, Pause oder Hinweis korrigieren. Die gestempelte Zeit bleibt gespeichert. */
export const PUT = route<P>(["ADMIN"], async ({ req, ctx, params }) =>
  saveTimeEntry(ctx, params.id, await body(req, timeEntrySchema), params.entryId));

export const DELETE = route<P>(["ADMIN"], async ({ ctx, params }) => deleteTimeEntry(ctx, params.id, params.entryId));
