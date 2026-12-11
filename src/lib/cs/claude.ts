/**
 * Calls Claude for the desk (triage and "Update the plan"). The API key is set on
 * Settings → Connections (Secret Manager "anthropic-api-key"; ANTHROPIC_API_KEY env as fallback). Model: Claude Opus 5.5, with server-side
 * fallbacks so a refusal is retried on another model instead of failing.
 */
import Anthropic from "@anthropic-ai/sdk";
import { getSecret } from "../secrets";

export const DESK_MODEL = "claude-opus-5-5";

export type AskJson = (system: string, prompt: string) => Promise<unknown>;

export class ClaudeNotConfiguredError extends Error {
  constructor() {
    super("Claude isn't connected yet: add the Claude API key on Settings → Connections.");
  }
}

export async function claudeConfigured() {
  return !!(await getSecret("anthropic"));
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

let client: { key: string; c: Anthropic } | undefined;

export async function claudeClient(key?: string): Promise<Anthropic> {
  const k = key ?? (await getSecret("anthropic"));
  if (!k) throw new ClaudeNotConfiguredError();
  if (!client || client.key !== k) client = { key: k, c: new Anthropic({ apiKey: k }) };
  return client.c;
}

export const askClaudeJson: AskJson = async (system, prompt) => {
  const c = await claudeClient();
  const stream = c.beta.messages.stream({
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

/** Claude reads a PDF (e.g. a 3PL invoice) and answers in JSON. */
export async function askClaudePdfJson(system: string, prompt: string, pdf: Buffer): Promise<unknown> {
  const c = await claudeClient();
  const stream = c.beta.messages.stream({
    model: DESK_MODEL,
    max_tokens: 32000,
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    thinking: { type: "adaptive" },
    output_config: { effort: "low" },
    system,
    messages: [{ role: "user", content: [{ type: "document", source: { type: "base64", media_type: "application/pdf", data: pdf.toString("base64") } }, { type: "text", text: prompt }] }],
  });
  const msg = await stream.finalMessage();
  if (msg.stop_reason === "refusal") throw new Error("Claude declined to read this PDF.");
  if (msg.stop_reason === "max_tokens") throw new Error("Claude's answer was cut off.");
  const text = msg.content.map((b) => (b.type === "text" ? b.text : "")).join("");
  const json = extractJson(text);
  if (!json || typeof json !== "object") throw new Error("Claude's answer wasn't readable JSON.");
  return json;
}
