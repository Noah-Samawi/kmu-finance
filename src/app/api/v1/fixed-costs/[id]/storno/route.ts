import { body, route } from "@/lib/api";
import { monthKey } from "@/domain/period";
import { dismissFixedCostMonth, fixedCostMarkSchema } from "@/application/fixed-costs";

/** Haken dieses Monats zurücknehmen. Die Zeile bleibt rot, es wird kein Geld storniert. */
export const POST = route<{ id: string }>(["ADMIN"], async ({ req, ctx, params }) => {
  const { month } = await body(req, fixedCostMarkSchema.pick({ month: true }));
  return dismissFixedCostMonth(ctx, params.id, month ?? monthKey());
});
