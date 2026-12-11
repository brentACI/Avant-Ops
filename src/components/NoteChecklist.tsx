import { tickChecklistItem } from "@/app/notes/actions";
import { NoteBody } from "@/components/NoteBody";
import { bodyParts } from "@/lib/checklist";

/** A note body with its "- [ ]" lines shown as a checklist; each item ticks with one click. */
export function NoteChecklist({
  id,
  body,
  period,
  action = tickChecklistItem,
}: {
  id: string;
  body: string;
  period: string | null;
  /** The server action a tick posts to (id, line, text, done); a note's by default. */
  action?: (form: FormData) => Promise<void>;
}) {
  return (
    <div className="note-body">
      {bodyParts(body, period).map((part, i) =>
        part.kind === "text" ? (
          <NoteBody key={i} text={part.text.replace(/^\n+|\n+$/g, "")} />
        ) : (
          <ul key={i} className="checklist">
            {part.items.map((it) => (
              <li key={it.line} className={it.done ? "done" : ""} style={{ marginLeft: it.indent * 10 }}>
                <form action={action}>
                  <input type="hidden" name="id" value={id} />
                  <input type="hidden" name="line" value={it.line} />
                  <input type="hidden" name="text" value={it.text} />
                  <input type="hidden" name="done" value={it.done ? "0" : "1"} />
                  <button type="submit" className="tick" aria-pressed={it.done} aria-label={`${it.done ? "Untick" : "Tick"} ${it.text}`}>{it.done ? "✓" : ""}</button>
                </form>
                <span className="item-text"><NoteBody text={it.text} /></span>
                {it.done && <span className="small muted"> {it.by} · {it.at}</span>}
              </li>
            ))}
          </ul>
        ),
      )}
    </div>
  );
}
