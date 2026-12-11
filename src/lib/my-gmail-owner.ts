/** Who may open My Gmail: the owner of the desk mailbox (app pages only; not used by the jobs runner). */
import { isOwner } from "./my-gmail";
import { getCurrentUser } from "./user";
import { getDeskMail, isDemo } from "./services";

/** The signed-in person, only if this is their mailbox (never while viewing as someone else). */
export async function myGmailOwner() {
  const user = await getCurrentUser();
  if (!user || user.viewingAs) return null;
  if (isDemo()) return user.can("settings.edit") ? user : null;
  return isOwner(user.email, getDeskMail().mailbox) ? user : null;
}
