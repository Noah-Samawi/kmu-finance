import { body, route } from "@/lib/api";
import { createFixedCost, fixedCostCreateSchema, listFixedCosts } from "@/application/fixed-costs";

export const GET = route(["ADMIN"], async ({ ctx }) => listFixedCosts(ctx));

export const POST = route(["ADMIN"], async ({ req, ctx }) => {
  const row = await createFixedCost(ctx, await body(req, fixedCostCreateSchema));
  return row;
});
