/**
 * Bounds for values a signed-in user (or an MCP token) can write. The limits
 * are far above anything the app produces; they exist so a modified client
 * can't store huge or non-finite values that break totals and charts.
 */

/** Encrypted amounts and descriptions are base64, so allow plenty of room. */
export const MAX_ENTRY_TEXT = 8_000;
/**
 * Longest description, in UTF-8 bytes, whose AES-GCM ciphertext (12-byte IV,
 * 16-byte tag, base64) still fits in MAX_ENTRY_TEXT. Clients check this
 * before sending so a row is refused up front, not mid-import.
 */
export const MAX_DESCRIPTION_BYTES = 5_900;
/** Marks, in a restore's id map, a backup row the server refused. */
export const RESTORE_REJECTED = "rejected";
export const MAX_CATEGORY_LENGTH = 100;
export const MAX_CURRENCY_LENGTH = 10;
/** Largest magnitude a JavaScript Date accepts, in milliseconds. */
const MAX_DATE_MS = 8.64e15;

export type EntryFields = {
  amount?: number | string;
  description?: string;
  category?: string;
  currency?: string;
  rateToUSD?: number;
  date?: number;
  startDate?: number;
};

export function descriptionFits(description: string): boolean {
  return new TextEncoder().encode(description).length <= MAX_DESCRIPTION_BYTES;
}

function assertLength(field: string, value: unknown, max: number): void {
  if (typeof value === "string" && value.length > max) {
    throw new Error(`${field} is too long (max ${max} characters)`);
  }
}

function assertDate(field: string, value: number | undefined): void {
  if (value !== undefined && (!Number.isFinite(value) || Math.abs(value) > MAX_DATE_MS)) {
    throw new Error(`${field} is not a valid date`);
  }
}

/** Throws when any provided field is out of bounds; absent fields are skipped. */
export function assertEntryFields(fields: EntryFields): void {
  assertLength("amount", fields.amount, MAX_ENTRY_TEXT);
  assertLength("description", fields.description, MAX_ENTRY_TEXT);
  assertLength("category", fields.category, MAX_CATEGORY_LENGTH);
  assertLength("currency", fields.currency, MAX_CURRENCY_LENGTH);
  if (typeof fields.amount === "number" && !Number.isFinite(fields.amount)) {
    throw new Error("amount must be a finite number");
  }
  if (fields.rateToUSD !== undefined && (!Number.isFinite(fields.rateToUSD) || fields.rateToUSD < 0)) {
    throw new Error("rateToUSD must be a finite, non-negative number");
  }
  assertDate("date", fields.date);
  assertDate("startDate", fields.startDate);
}

/** Budget limits: a positive finite number, or ciphertext of bounded length. */
export function assertBudgetLimit(limit: number | string, currency: string): void {
  assertLength("limit", limit, MAX_ENTRY_TEXT);
  assertLength("currency", currency, MAX_CURRENCY_LENGTH);
  if (typeof limit === "number" && !(Number.isFinite(limit) && limit > 0)) {
    throw new Error("Budget must be greater than zero");
  }
}
