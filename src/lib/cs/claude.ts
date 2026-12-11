/**
 * Calls Claude for the desk (triage and "Update the plan"). Needs ANTHROPIC_API_KEY
 * (Secret Manager → Cloud Run env, docs/SETUP.md §9). Model: Claude Opus 5.5, with server-side
 * fallbacks so a refusal is retried on another model instead of failing.
 */
import Anthropic from "@anthropic-ai/sdk";

export const DESK_MODEL = "claude-opus-5-5";

export type AskJson = (system: string, prompt: string) => Promise<unknown>;

export class ClaudeNotConfiguredError extends Error {
  constructor() {
    super("Claude isn't connected yet: ANTHROPIC_API_KEY is not set. See docs/SETUP.md §9.");
  }
}

export function claudeConfigured() {
  return !!process.env.ANTHROPIC_API_KEY;
}

/** Pulls the first JSON object out of a reply (tolerates a ```json fence or a sentence around it). */
export function extractJson(t: string): unknown {
  const i = t.indexOf("{");
  if (i < 0) return null;
  let depth = 0;
  let inS = false;
  let esc = false;
  for (let j = i; j < t.length; j++) {
    const ch = t[j];
    if (inS) {
      if (esc) esc = false;
      else if (ch === "\\") esc = true;
      else if (ch === '"') inS = false;
      continue;
    }
    if (ch === '"') inS = true;
    else if (ch === "{") depth++;
    else if (ch === "}" && --depth === 0) {
      try {
        return JSON.parse(t.slice(i, j + 1));
      } catch {
        return null;
      }
    }
  }
  return null;
}

let client: Anthropic | undefined;

export const askClaudeJson: AskJson = async (system, prompt) => {
  if (!claudeConfigured()) throw new ClaudeNotConfiguredError();
  client ??= new Anthropic();
  const stream = client.beta.messages.stream({
    model: DESK_MODEL,
    max_tokens: 16000,
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    thinking: { type: "adaptive" },
    output_config: { effort: "medium" },
    system,
    messages: [{ role: "user", content: prompt }],
  });
  const msg = await stream.finalMessage();
  if (msg.stop_reason === "refusal") throw new Error("Claude declined this one. Handle it by hand.");
  if (msg.stop_reason === "max_tokens") throw new Error("Claude's answer was cut off. Try again.");
  const text = msg.content.map((b) => (b.type === "text" ? b.text : "")).join("");
  const json = extractJson(text);
  if (!json || typeof json !== "object") throw new Error("Claude's answer wasn't readable JSON.");
  return json;
};
