/**
 * One-time admin actions (Brent, 2026-12-12): a change that only needs to run once (a Drive tidy, a data fix)
 * is temp-coded here instead of getting a page. Its owner sees a pop-up anchored to the notifications bell
 * with Apply or "Not now, don't ask again"; the outcome is saved in their prefs (key `oneTime.<id>`) so it
 * never shows again. Delete the action's file and its registry line once it has run.
 */
export interface OneTimeAction {
  /** Stable id; part of the pref key, so never reuse one. */
  id: string;
  /** Who sees the pop-up (lowercase emails). */
  owners: string[];
  title: string;
  /** One short paragraph: what Apply changes, and that it's safe to press again if so. */
  summary: string;
  /** Every change, for "See every change". */
  details: string[];
  /** Does the work; returns the result line shown in the pop-up. Throw to show an error (Apply stays). */
  run(by: string): Promise<string>;
  /** An older pref key that also counts as done (for actions that ran before this framework). */
  legacyPref?: string;
}

export const prefKey = (a: Pick<OneTimeAction, "id">) => `oneTime.${a.id}`;
