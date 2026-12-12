import { route } from "@/lib/api";
import { deactivateFixedCost } from "@/application/fixed-costs";

/** Fixkosten aus der monatlichen Liste nehmen. Buchungen bleiben. */
export const POST = route<{ id: string }>(["ADMIN"], async ({ ctx, params }) => deactivateFixedCost(ctx, params.id));
