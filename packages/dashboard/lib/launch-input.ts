import type { FieldSchema, Json } from "@melon/agent-contract";

export function stringItems(schema: FieldSchema) {
  const item = schema.items as FieldSchema | undefined;
  return schema.type === "array" && item?.type === "string" ? item : undefined;
}

export function parseField(name: string, schema: FieldSchema, raw: string | undefined, required: boolean): Json | undefined {
  const label = String(schema.title ?? schema.description ?? name);
  const items = stringItems(schema);
  if (!raw?.trim() && !required) return;
  if (items) {
    const values = (raw ?? "").split(items.format === "hostname" ? /[\s,]+/ : /\r?\n/).map(s => s.trim()).filter(Boolean);
    const min = Number(schema.minItems ?? 0);
    if (values.length < min) throw new Error(label + " requires at least " + min + (min === 1 ? " entry." : " entries."));
    return values;
  }
  if (raw === undefined || raw === "") throw new Error("Enter a value for " + label + ".");
  if (schema.type === "string") return raw;
  if (Array.isArray(schema.enum)) {
    const choice = schema.enum.find(item => String(item) === raw);
    if (choice !== undefined) return choice;
  }
  if (schema.type === "number" || schema.type === "integer") {
    const value = Number(raw);
    if (Number.isFinite(value) && (schema.type !== "integer" || Number.isInteger(value))) return value;
    throw new Error("Enter a valid number for " + label + ".");
  }
  try {
    return JSON.parse(raw);
  } catch {
    throw new Error("Enter valid JSON for " + label + ".");
  }
}
