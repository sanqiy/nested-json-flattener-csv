// Flatten a JSON array of objects into deterministic dotted-key CSV.
//
// Contract: read /input/<id>.in (or stdin when none is mounted), write
// /output/<id>.out (or stdout). The header lists every flattened column
// name sorted lexicographically; rows follow input order. Nested plain
// objects flatten with '.' keys (a.b.c), arrays stay as compact JSON
// strings, null and missing fields are empty, and fields containing a
// comma, quote or newline are quoted per RFC 4180 with embedded quotes
// doubled. Empty input produces empty output.
//
// Flattening walks each row with an explicit frame stack instead of
// recursion, so deeply nested objects cannot overflow the call stack,
// and keys are visited in document order (a later duplicate flattened
// key overwrites an earlier one, as in the source object).
import * as fs from "node:fs";

const NEEDS_QUOTE = /[",\n\r]/;

function quote(field: string): string {
  return NEEDS_QUOTE.test(field)
    ? '"' + field.replaceAll('"', '""') + '"'
    : field;
}

type JsonObject = Record<string, unknown>;

interface Frame {
  obj: JsonObject;
  prefix: string;
  keys: string[];
  next: number;
}

function isPlainObject(value: unknown): value is JsonObject {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function leafText(value: unknown): string {
  if (value === null) return "";
  if (typeof value === "string") return value;
  if (Array.isArray(value)) return JSON.stringify(value);
  return String(value); // number | boolean
}

function flattenRow(root: unknown, columns: Set<string>): Map<string, string> {
  const row = new Map<string, string>();
  if (!isPlainObject(root)) return row;
  const stack: Frame[] = [
    { obj: root, prefix: "", keys: Object.keys(root), next: 0 },
  ];
  while (stack.length > 0) {
    const frame = stack[stack.length - 1];
    if (frame.next >= frame.keys.length) {
      stack.pop();
      continue;
    }
    const key = frame.keys[frame.next++];
    const value = frame.obj[key];
    const name = frame.prefix === "" ? key : frame.prefix + "." + key;
    if (isPlainObject(value)) {
      // An empty nested object contributes no columns, matching a
      // missing field; a non-empty one is descended into in place.
      stack.push({ obj: value, prefix: name, keys: Object.keys(value), next: 0 });
    } else {
      columns.add(name);
      // Quote once, at store time: the output pass then joins fields
      // verbatim instead of re-testing every cell for special bytes.
      row.set(name, quote(leafText(value)));
    }
  }
  return row;
}

function solve(text: string): string {
  const trimmed = text.trim();
  if (trimmed === "") return "";
  const parsed: unknown = JSON.parse(trimmed);
  const data: unknown[] = Array.isArray(parsed) ? parsed : [parsed];

  const columns = new Set<string>();
  const rows: Map<string, string>[] = new Array(data.length);
  for (let i = 0; i < data.length; i++) {
    rows[i] = flattenRow(data[i], columns);
  }

  const header = [...columns].sort();
  const lines: string[] = new Array(rows.length + 1);
  lines[0] = header.map(quote).join(",");
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    const fields: string[] = new Array(header.length);
    for (let j = 0; j < header.length; j++) {
      // Stored fields are already quoted; missing ones stay empty.
      fields[j] = row.get(header[j]) ?? "";
    }
    lines[i + 1] = fields.join(",");
  }
  return lines.join("\n") + "\n";
}

let names: string[] = [];
try {
  names = fs.readdirSync("/input").filter((f) => f.endsWith(".in")).sort();
} catch {
  names = [];
}

if (names.length > 0) {
  fs.mkdirSync("/output", { recursive: true });
  for (const name of names) {
    const result = solve(fs.readFileSync("/input/" + name, "utf8"));
    fs.writeFileSync("/output/" + name.slice(0, -3) + ".out", result);
  }
} else {
  process.stdout.write(solve(fs.readFileSync(0, "utf8")));
}
