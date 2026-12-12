import { body, route } from "@/lib/api";
import { fixedCostCreateSchema, updateFixedCost } from "@/application/fixed-costs";

/** Name, Betrag, Kategorie, Filiale oder Person ändern. Bucht kein Geld. */
export const POST = route<{ id: string }>(["ADMIN"], async ({ req, ctx, params }) => {
  return updateFixedCost(ctx, params.id, await body(req, fixedCostCreateSchema));
});
