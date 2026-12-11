import { tickChecklistItem } from "@/app/notes/actions";
import { ChecklistTick } from "@/components/ChecklistTick";
import { NoteBody } from "@/components/NoteBody";
import { bodyParts } from "@/lib/checklist";

/** A note body with its "- [ ]" lines shown as a checklist; each item ticks with one click and shows at once. */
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
              <ChecklistTick
                key={it.line}
                action={action}
                id={id}
                line={it.line}
                text={it.text}
                done={it.done}
                doneNote={[it.by, it.at].filter(Boolean).join(" · ") || undefined}
                style={{ marginLeft: it.indent * 10 }}
              >
                <NoteBody text={it.text} />
              </ChecklistTick>
            ))}
          </ul>
        ),
      )}
    </div>
  );
}
