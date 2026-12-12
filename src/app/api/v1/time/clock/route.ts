import { body, route } from "@/lib/api";
import { clock, clockSchema } from "@/application/hr/time";

/** Kommen, Pause, Pause Ende, Gehen. Mitarbeiter stempeln sich selbst, der Admin jede Person. */
export const POST = route(["ADMIN", "EMPLOYEE"], async ({ req, ctx }) => clock(ctx, await body(req, clockSchema)));
