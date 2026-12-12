import { badRequest } from "@/domain/errors";
import { body, route } from "@/lib/api";
import { expenseSchema } from "@/lib/validation/schemas";
import { recordExpense } from "@/application/cash/cash";
import { readUpload } from "@/application/receipts/store-file";

export const runtime = "nodejs";
export const maxDuration = 30;

/**
 * Betriebsausgabe: JSON oder multipart/form-data
 * { fund: CASH|BANK|BUDGET, category (Schlüssel oder eigene Kategorie), amount|amountCents, purpose, bookingDate?, personId?, branchId?, file? }
 */
export const POST = route(["ADMIN"], async ({ req, ctx }) => {
  if (!(req.headers.get("content-type") ?? "").includes("multipart/form-data")) {
    return recordExpense(ctx, await body(req, expenseSchema));
  }
  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    throw badRequest("multipart/form-data erwartet");
  }
  const input = expenseSchema.parse({
    fund: form.get("fund") || undefined,
    category: form.get("category") || undefined,
    rateAPercent: form.get("rateAPercent") || 7,
    rateBPercent: form.get("rateBPercent") || 19,
    amountACents: String(form.get("amountA") ?? form.get("amountACents") ?? ""),
    amountBCents: String(form.get("amountB") ?? form.get("amountBCents") ?? ""),
    amountCents: String(form.get("amount") ?? form.get("amountCents") ?? ""),
    purpose: String(form.get("purpose") ?? ""),
    receiptNumber: form.get("receiptNumber") || null,
    bookingDate: form.get("bookingDate") || undefined,
    personId: form.get("personId") || undefined,
    branchId: form.get("branchId") || null,
    vatRate: form.get("vatRate") || 0,
    vatMode: form.get("vatMode") || "GROSS",
    partnerRole: form.get("partnerRole") || null,
  });
  return recordExpense(ctx, input, await readUpload(form.get("file")));
});
