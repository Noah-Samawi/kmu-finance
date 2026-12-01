import { body, route } from "@/lib/api";
import { removeEntrySchema } from "@/lib/validation/schemas";
import { removeBankStatement } from "@/application/bank/bank";

/** Kontoauszug entfernen + daraus gebuchte Buchungen rückgängig machen: { reason } */
export const POST = route<{ id: string }>(["ADMIN"], async ({ req, ctx, params }) => {
  const { reason } = await body(req, removeEntrySchema);
  return removeBankStatement(ctx, params.id, reason);
});
