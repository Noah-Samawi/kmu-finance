import { body, route } from "@/lib/api";
import { monthKey } from "@/domain/period";
import { fixedCostMarkSchema, setFixedCostMark } from "@/application/fixed-costs";

/** Monat abhaken oder Haken entfernen. Bucht kein Geld. */
export const POST = route<{ id: string }>(["ADMIN"], async ({ req, ctx, params }) => {
  const { month, done } = await body(req, fixedCostMarkSchema);
  return setFixedCostMark(ctx, params.id, month ?? monthKey(), done);
});
