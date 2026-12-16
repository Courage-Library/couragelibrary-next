/**
 * STEP3-ALIGN — one row of the pasted CSV fixed in step 3 (this browser only: nothing is sent or saved here).
 * Pure and client-safe. Gate: scripts/test_step3_align.cjs.
 */
import { parseCSV } from "@/lib/admin/csv-parser";
import { toCsv } from "@/lib/admin/bulk-check";
import { csvRecords } from "@/lib/admin/import-rows";

/** the cells a row can be fixed in; everything else is fixed in the CSV itself */
export type RowPatch = Partial<Record<"explanation" | "correct_answer" | "difficulty" | "topic", string>>;

/**
 * The CSV with ONE row's cells replaced (index 0 = the first question). Every other row stays exactly as it was pasted. A
 * column the CSV does not have is added; a CSV whose rows cannot be matched for certain is written again from its cells.
 */
export function withRow(raw: string, index: number, patch: RowPatch): string {
  const { fields, data } = parseCSV(raw);
  if (!data[index]) return raw;
  const row = { ...data[index], ...patch };
  const records = csvRecords(raw);
  const known = Object.keys(patch).every((f) => fields.includes(f));
  if (known && records.length === data.length + 1) {
    const line = toCsv(fields, [row]).slice(toCsv(fields, []).length + 1);
    return records.map((r, i) => (i === index + 1 ? line : r)).join("\n");
  }
  const all = [...fields, ...Object.keys(patch).filter((f) => !fields.includes(f))];
  return toCsv(all, data.map((r, i) => (i === index ? row : r)));
}
