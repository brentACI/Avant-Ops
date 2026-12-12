"use server";

import { getAppUser } from "@/lib/user";
import { pageNavData } from "@/components/Nav";
import type { NavData } from "@/lib/nav-data";

/**
 * Fresh menu badges (Brent, 2026-12-11: the Customer service badge kept a closed ticket's 1). The menu
 * lives in the root layout, which moving between pages doesn't re-render, so the menu asks for its counts
 * itself after page changes, when the tab comes back into view, and every few minutes.
 */
export async function refreshNav(): Promise<NavData | null> {
  const user = await getAppUser().catch(() => null);
  return user ? pageNavData(user) : null;
}
