import { getAppUser } from "@/lib/user";
import { FeedbackButton } from "@/components/FeedbackButton";

/** Shows the + button to anyone signed in; the "See all" link only to admins. */
export async function FeedbackFab() {
  const user = await getAppUser().catch(() => null);
  if (!user) return null;
  return <FeedbackButton canSeeList={user.can("users")} />;
}
