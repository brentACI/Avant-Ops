import { SchemaMismatchError } from "@/lib/schema";

/** Shows a sheet problem in plain words instead of a crash page. */
export function SheetError({ error }: { error: unknown }) {
  const isSchema = error instanceof SchemaMismatchError;
  const message = error instanceof Error ? error.message : String(error);
  return (
    <div className="error" role="alert">
      <strong>{isSchema ? "The sheet's headers don't match" : "Couldn't load data from Google Sheets"}</strong>
      <pre>{message}</pre>
    </div>
  );
}
