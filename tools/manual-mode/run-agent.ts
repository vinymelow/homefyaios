/**
 * Run one Homefy agent from the Alfred app with the Claude Agent SDK, using the SAME
 * files Claude Code uses: .claude/agents/<file>.md (prompt + config) and
 * .claude/skills/<name>/SKILL.md (skills), plus knowledge/.
 *
 * Usage:  npx tsx sdk/run-agent.ts product-analyst "Score this product: https://..."
 * Deps:   npm i @anthropic-ai/claude-agent-sdk gray-matter
 *
 * Reconciles the Implementation Spec: the spec had settingSources: [] (no filesystem
 * settings). To let agents load their skills from disk, use settingSources: ["project"]
 * with cwd = this repository, and restrict skills per agent with the `skills` option.
 * Keep the app's own MCP servers explicit (strictMcpConfig) so a developer's local
 * connectors never leak into production runs.
 */
import { query } from "@anthropic-ai/claude-agent-sdk";
import matter from "gray-matter";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

const REPO = process.env.HOMEFY_REPO ?? process.cwd();
const WRITE_PATTERN =
  /(^|[-_])(create|update|upsert|delete|remove|destroy|set|bulk|publish|unpublish|upload|add|assign|mutation|mutate|send|activate|deactivate|pause|resume|enable|disable|duplicate|copy|edit|archive|import|install|switch|cancel|refund|fulfill|tag|untag|schedule|launch|start|stop)([-_]|$)/i;

type AgentFile = {
  name: string;
  model?: string;
  maxTurns?: number;
  disallowedTools?: string;
  skills?: string[];
  body: string;
};

function loadAgent(name: string): AgentFile {
  const dir = join(REPO, ".claude", "agents");
  for (const f of readdirSync(dir)) {
    const { data, content } = matter(readFileSync(join(dir, f), "utf8"));
    if (data.name === name) return { ...(data as any), body: content };
  }
  throw new Error(`Agent not found: ${name}`);
}

const MODEL_IDS: Record<string, string> = {
  opus: "claude-opus-5-5",
  sonnet: "claude-sonnet-5-5",
  haiku: "claude-haiku-5-5",
};

export async function runAgent(name: string, task: string, appMcpServers: Record<string, any> = {}) {
  const a = loadAgent(name);
  // In the SDK run the agent IS the main thread, so it may use the Skill tool, but only
  // for its own skills. Everything else from its denylist stays denied.
  const disallowed = (a.disallowedTools ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter((s) => s && s !== "Skill");

  let output = "";
  for await (const msg of query({
    prompt: task,
    options: {
      cwd: REPO,
      settingSources: ["project"],       // loads .claude/skills and .claude/settings.json hooks
      skills: a.skills ?? [],            // only this agent's skills are invocable
      systemPrompt: a.body,              // the agent file body is the system prompt
      model: MODEL_IDS[a.model ?? "sonnet"] ?? a.model,
      maxTurns: a.maxTurns ?? 20,
      disallowedTools: disallowed,
      mcpServers: appMcpServers,         // the app's read/proposal tools (get_intel_brief, ...)
      strictMcpConfig: true,
      // Last line of defence: the project hook returns "ask" for write-looking MCP tools
      // on the main thread; in the app nobody is there to answer, so deny.
      canUseTool: async (toolName: string, input: unknown) => {
        const short = (toolName.split("__").pop() ?? toolName).replace(/([a-z0-9])([A-Z])/g, "$1_$2");
        if (toolName.startsWith("mcp__") && WRITE_PATTERN.test(short)) {
          return { behavior: "deny", message: "Agents only read and propose." };
        }
        return { behavior: "allow", updatedInput: input as Record<string, unknown> };
      },
    },
  })) {
    if (msg.type === "system" && msg.subtype === "init") {
      // Confirm the agent's skills were discovered before trusting the run.
      const missing = (a.skills ?? []).filter((s) => !(msg as any).skills?.includes(s));
      if (missing.length) console.warn(`[${name}] skills not discovered:`, missing);
    }
    if (msg.type === "result" && msg.subtype === "success") output = msg.result;
  }
  return output; // validate with the agent's zod schema (IntelBrief, CopyDoc, ...) before use
}

if (process.argv[2]) {
  runAgent(process.argv[2], process.argv.slice(3).join(" ")).then((o) => console.log(o));
}
