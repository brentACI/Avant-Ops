/**
 * A small MCP server (Streamable HTTP, stateless, JSON responses): initialize, ping, tools/list and
 * tools/call. Each POST is answered on its own; there are no sessions or server-sent events.
 */
import { callTool, toolList, ToolInputError, type ToolContext } from "./tools";

export const PROTOCOL_VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];
const INSTRUCTIONS =
  "Avant Climbing's internal app (Avant HQ). " +
  "Customer service desk: tickets come from customer emails; each has a draft reply in Brent's voice and numbered actions (send reply, $0 replacement order, order edit or cancel). " +
  "Read with list_tickets and get_ticket. Talk the plan through with the person, edit the draft or answer the questions, and only run actions (run_action, approve_all) after the person says to. " +
  "Every other section (wholesale shops, products, vendors, POs, inventory, product issues, Team Notes, finance, marketing, jobs): start with list_sections, then describe_section, find_records and get_record. " +
  "update_record and add_records change the live database with the person's name on the Change Log: say what you'll change and get a yes first, and search before adding so nothing is doubled. " +
  "Never use em dashes in replies to customers.";

type Rpc = { jsonrpc?: unknown; id?: string | number | null; method?: unknown; params?: Record<string, unknown> };
type Reply = { jsonrpc: "2.0"; id: string | number | null; result?: unknown; error?: { code: number; message: string } };

const ok = (id: Rpc["id"], result: unknown): Reply => ({ jsonrpc: "2.0", id: id ?? null, result });
const fail = (id: Rpc["id"], code: number, message: string): Reply => ({ jsonrpc: "2.0", id: id ?? null, error: { code, message } });

async function one(m: Rpc, c: ToolContext): Promise<Reply | null> {
  if (!m || typeof m !== "object" || m.jsonrpc !== "2.0" || typeof m.method !== "string") return fail(m?.id, -32600, "Invalid request");
  const isNotification = m.id === undefined;
  if (isNotification) return null; // notifications/initialized and friends need no answer
  const p = m.params ?? {};
  switch (m.method) {
    case "initialize": {
      const asked = String(p.protocolVersion ?? "");
      return ok(m.id, {
        protocolVersion: PROTOCOL_VERSIONS.includes(asked) ? asked : PROTOCOL_VERSIONS[0],
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: "avant-hq", title: "Avant HQ", version: "1.0.0" },
        instructions: INSTRUCTIONS,
      });
    }
    case "ping":
      return ok(m.id, {});
    case "tools/list":
      return ok(m.id, { tools: toolList(c.user.can) });
    case "tools/call": {
      const name = String(p.name ?? "");
      try {
        const r = await callTool(name, (p.arguments ?? {}) as Record<string, unknown>, c);
        return ok(m.id, { content: [{ type: "text", text: r.text }], isError: r.isError });
      } catch (e) {
        if (e instanceof ToolInputError) return fail(m.id, -32602, e.message);
        throw e;
      }
    }
    default:
      return fail(m.id, -32601, `Method not found: ${m.method}`);
  }
}

/** One JSON-RPC message or a batch. Null means "202 Accepted, no body" (only notifications). */
export async function handleMcp(body: unknown, c: ToolContext): Promise<Reply | Reply[] | null> {
  if (Array.isArray(body)) {
    const out = (await Promise.all(body.map((m) => one(m as Rpc, c)))).filter((r): r is Reply => r !== null);
    return out.length ? out : null;
  }
  return one(body as Rpc, c);
}
