import { getAppUser } from "@/lib/user";
import { stopViewAsAction } from "@/app/admin/users/actions";

/** While an admin is viewing the app as someone else: a glowing frame round the window and an Exit button. */
export async function ViewAsFrame() {
  const user = await getAppUser().catch(() => null);
  const v = user?.viewingAs;
  if (!v) return null;
  return (
    <>
      <div className="viewas-frame" aria-hidden="true" />
      <form action={stopViewAsAction} className="viewas-banner" role="status">
        <span>
          Viewing as <strong>{v.label}</strong>
          {v.kind === "user" && user.roles.length > 0 && <> ({user.roles.join(", ")})</>}
          {v.kind === "user" && user.roles.length === 0 && <> (no access)</>}. Changes you make are saved as you.
        </span>
        <button type="submit">Exit</button>
      </form>
    </>
  );
}
