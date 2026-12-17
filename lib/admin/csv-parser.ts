/**
 * Robust RFC 4180 compliant CSV Parser for Question Bulk Importer.
 * Correctly handles multi-line fields, escaped double-quotes (""), and empty cells.
 */

export interface ParsedCSVResult {
  data: Record<string, string>[];
  fields: string[];
  errors: string[];
  /** IMPORTER-FIXPACK (F8): each data row's text exactly as written (same order as `data`), so the server can count its
   *  cells itself (csvCells) — a row cut short is never filled up silently */
  lines?: string[];
}

/** IMPORTER-FIXPACK (F8): the cells of each row of a CSV text (the same reading as parseCSV; empty rows left out) and each
 *  row's own text. The server counts a row's cells with this, from the row's raw text, never from a number sent to it. */
export function csvCells(rawText: string): { rows: string[][]; lines: string[] } {
  const text = rawText.trim();
  const rows: string[][] = [];
  const lines: string[] = [];
  let rowStart = 0;
  let currentRow: string[] = [];
  let currentCell = "";
  let inQuotes = false;
  let i = 0;

  while (i < text.length) {
    const char = text[i];
    const nextChar = text[i + 1];

    if (inQuotes) {
      if (char === '"') {
        if (nextChar === '"') {
          // Escaped quote
          currentCell += '"';
          i += 2;
          continue;
        } else {
          // Closing quote
          inQuotes = false;
          i++;
          continue;
        }
      } else {
        currentCell += char;
        i++;
        continue;
      }
    } else {
      if (char === '"') {
        inQuotes = true;
        i++;
        continue;
      } else if (char === ",") {
        currentRow.push(currentCell.trim());
        currentCell = "";
        i++;
        continue;
      } else if (char === "\n" || (char === "\r" && nextChar === "\n")) {
        currentRow.push(currentCell.trim());
        if (currentRow.some((c) => c.length > 0)) {
          rows.push(currentRow);
          lines.push(text.slice(rowStart, i));
        }
        currentRow = [];
        currentCell = "";
        i += char === "\r" ? 2 : 1;
        rowStart = i;
        continue;
      } else {
        currentCell += char;
        i++;
        continue;
      }
    }
  }

  // Push remaining cell/row
  if (currentCell.length > 0 || currentRow.length > 0) {
    currentRow.push(currentCell.trim());
    if (currentRow.some((c) => c.length > 0)) {
      rows.push(currentRow);
      lines.push(text.slice(rowStart));
    }
  }
  return { rows, lines };
}

export function parseCSV(rawText: string): ParsedCSVResult {
  const text = rawText.trim();
  if (!text) {
    return { data: [], fields: [], errors: ["Empty CSV input provided."] };
  }
  const { rows, lines } = csvCells(text);

  if (rows.length === 0) {
    return { data: [], fields: [], errors: ["No valid rows found in CSV."] };
  }

  const fields = rows[0].map((h) => h.toLowerCase().replace(/^["']|["']$/g, "").trim());
  const data: Record<string, string>[] = [];

  for (let r = 1; r < rows.length; r++) {
    const rowValues = rows[r];
    const record: Record<string, string> = {};
    for (let f = 0; f < fields.length; f++) {
      record[fields[f]] = rowValues[f] !== undefined ? rowValues[f] : "";
    }
    data.push(record);
  }

  return { data, fields, errors: [], lines: lines.slice(1) };
}

/** IMPORTER-FIXPACK (F8): the CSV's header and each data row as text (what the server counts the cells of) */
export function csvSourceOf(rawText: string): { header: string; rows: string[] } {
  const { lines } = csvCells(rawText.trim());
  return { header: lines[0] ?? "", rows: lines.slice(1) };
}
