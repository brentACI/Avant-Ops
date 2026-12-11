import type { TableSchema } from "@/schema/types";
import type { FieldDef } from "@/components/RecordForm";
import { MULTILINE_FIELDS, WIDE_FIELDS } from "./editable";

/** Form fields for a table, labelled by the sheet headers. */
export function fieldDefs(table: TableSchema, keys: readonly string[], suggestions: Record<string, string[]> = {}, choices: Record<string, string[]> = {}): FieldDef[] {
  return keys.map((key) => {
    const c = table.columns.find((col) => col.key === key)!;
    return {
      key,
      label: c.header,
      type: c.type,
      options: c.options,
      required: c.required,
      wide: WIDE_FIELDS.has(key),
      multiline: MULTILINE_FIELDS.has(key),
      suggestions: suggestions[key],
      choices: choices[key],
    };
  });
}
