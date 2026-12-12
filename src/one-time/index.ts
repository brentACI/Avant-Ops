import { docsTidy } from "./docs-tidy";
import type { OneTimeAction } from "./types";

/** Pending one-time admin actions, oldest first. Remove an entry (and its file) once it has run. */
export const ONE_TIME_ACTIONS: OneTimeAction[] = [docsTidy];
