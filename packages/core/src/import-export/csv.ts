/**
 * Full RFC 4180 CSV parser & serializer with:
 * - UTF-8 BOM stripping
 * - Multiline quoted fields
 * - Escaped double-quote (`""`) unescaping
 * - CSV formula-injection neutralization on export
 */

export interface ParsedCsvTable {
  headers: string[];
  rows: Array<{
    rowNumber: number;
    values: string[];
    record: Record<string, string>;
  }>;
}

export function stripUtf8Bom(input: string): string {
  return input.charCodeAt(0) === 0xfeff ? input.slice(1) : input;
}

/**
 * Parses an RFC 4180 CSV string into raw string rows.
 */
export function parseCsvRows(csvText: string): string[][] {
  const text = stripUtf8Bom(csvText);
  if (text.length === 0) {
    return [];
  }

  const rows: string[][] = [];
  let currentRow: string[] = [];
  let currentField = "";
  let inQuotes = false;
  let fieldStarted = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i] ?? "";

    if (inQuotes) {
      if (ch === '"') {
        const next = text[i + 1];
        if (next === '"') {
          currentField += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        currentField += ch;
      }
      continue;
    }

    if (ch === '"' && !fieldStarted) {
      inQuotes = true;
      fieldStarted = true;
      continue;
    }

    if (ch === ",") {
      currentRow.push(currentField);
      currentField = "";
      fieldStarted = false;
      continue;
    }

    if (ch === "\r") {
      if (text[i + 1] === "\n") {
        i++;
      }
      currentRow.push(currentField);
      rows.push(currentRow);
      currentRow = [];
      currentField = "";
      fieldStarted = false;
      continue;
    }

    if (ch === "\n") {
      currentRow.push(currentField);
      rows.push(currentRow);
      currentRow = [];
      currentField = "";
      fieldStarted = false;
      continue;
    }

    currentField += ch;
    fieldStarted = true;
  }

  if (inQuotes) {
    throw new Error("Malformed CSV: unclosed quoted field");
  }

  // Push trailing row if there's any content or trailing delimiter
  if (fieldStarted || currentRow.length > 0 || currentField.length > 0) {
    currentRow.push(currentField);
    rows.push(currentRow);
  }

  // Drop trailing single empty row caused by final newline
  if (rows.length > 0) {
    const last = rows[rows.length - 1];
    if (last && last.length === 1 && last[0] === "") {
      rows.pop();
    }
  }

  return rows;
}

export function parseCsvTable(csvText: string): ParsedCsvTable {
  const rawRows = parseCsvRows(csvText);
  if (rawRows.length === 0) {
    return { headers: [], rows: [] };
  }

  const headers = (rawRows[0] ?? []).map((h) => h.trim());
  const rows: ParsedCsvTable["rows"] = [];

  for (let r = 1; r < rawRows.length; r++) {
    const values = rawRows[r] ?? [];
    if (values.length === 1 && (values[0] ?? "").trim() === "") {
      continue;
    }
    const record: Record<string, string> = {};
    for (let c = 0; c < headers.length; c++) {
      const key = headers[c];
      if (key !== undefined && key.length > 0) {
        record[key] = values[c] ?? "";
      }
    }
    rows.push({
      rowNumber: r + 1,
      values,
      record,
    });
  }

  return { headers, rows };
}

const FORMULA_PREFIX_RE = /^[=+\-@\t\r]/;

export function neutralizeCsvFormula(value: string): string {
  if (value.length > 0 && FORMULA_PREFIX_RE.test(value)) {
    return `'${value}`;
  }
  return value;
}

export interface CsvSerializeOptions {
  neutralizeFormulas?: boolean;
}

export function serializeCsvCell(value: string, options?: CsvSerializeOptions): string {
  const neutralize = options?.neutralizeFormulas ?? true;
  const safe = neutralize ? neutralizeCsvFormula(value) : value;
  const needsQuotes =
    safe.includes(",") ||
    safe.includes('"') ||
    safe.includes("\n") ||
    safe.includes("\r") ||
    safe.startsWith(" ") ||
    safe.endsWith(" ");

  if (!needsQuotes) {
    return safe;
  }
  return `"${safe.replace(/"/g, '""')}"`;
}

export function serializeCsv(
  headers: readonly string[],
  rows: ReadonlyArray<ReadonlyArray<string>>,
  options?: CsvSerializeOptions,
): string {
  const lines: string[] = [];
  lines.push(headers.map((h) => serializeCsvCell(h, options)).join(","));
  for (const row of rows) {
    lines.push(row.map((cell) => serializeCsvCell(cell, options)).join(","));
  }
  return `${lines.join("\r\n")}\r\n`;
}
