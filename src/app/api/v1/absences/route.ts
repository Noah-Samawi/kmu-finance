import { body, route } from "@/lib/api";
import { absenceCreateSchema, createAbsence } from "@/application/hr/time";

/** Urlaub oder Krank. Vom Mitarbeiter gemeldet, vom Admin direkt eingetragen. */
export const POST = route(["ADMIN", "EMPLOYEE"], async ({ req, ctx }) =>
  createAbsence(ctx, await body(req, absenceCreateSchema)));
