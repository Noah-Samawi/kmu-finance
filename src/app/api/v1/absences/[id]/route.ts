import { body, route } from "@/lib/api";
import { absenceUpdateSchema, deleteAbsence, updateAbsence } from "@/application/hr/time";

type P = { id: string };

/** Art, Zeitraum, Hinweis ändern oder bestätigen / ablehnen */
export const PUT = route<P>(["ADMIN"], async ({ req, ctx, params }) =>
  updateAbsence(ctx, params.id, await body(req, absenceUpdateSchema)));

export const DELETE = route<P>(["ADMIN"], async ({ ctx, params }) => deleteAbsence(ctx, params.id));
