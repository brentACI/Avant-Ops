import { io } from "next/cache";
import { getAppUser, type AppUser } from "@/lib/user";
import { navData, type NavData } from "@/lib/nav-data";
import { NavMenu } from "@/components/NavMenu";
import { myGmailOwner } from "@/lib/my-gmail-owner";

/** The menu items and badge counts for the person on this page (also the menu's own refresh, app/nav-actions.ts). */
export async function pageNavData(user: AppUser): Promise<NavData> {
  return navData(user, { ownsGmail: !!(await myGmailOwner().catch(() => null)) });
}

export async function Nav() {
  const user = await getAppUser().catch(() => null);
  if (!user) return <nav />;
  await io(); // today's date
  const { total, items } = await pageNavData(user);
  // The session clock is for Brent only (the My Gmail owner), never while viewing as someone else.
  const timer = !!(await myGmailOwner().catch(() => null));
  return <NavMenu total={total} items={items} timer={timer} />;
}
