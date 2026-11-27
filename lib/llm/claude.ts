import Anthropic from "@anthropic-ai/sdk";
import { db, now } from "../db/client";

export const MODEL = "claude-opus-5-5";
// $ per 1M tokens (input, output) for claude-opus-5-5
const PRICE_IN = 4;
const PRICE_OUT = 20;

/** Beta params shared by every call: adaptive thinking + server-side refusal fallback. */
export const FALLBACK_PARAMS = {
  betas: ["server-side-fallback-2026-07-01"],
  fallbacks: "default",
} as any;

let client: Anthropic | null = null;

export function claudeEnabled(): boolean {
  return Boolean(process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN);
}

export function claude(): Anthropic {
  if (!client) client = new Anthropic();
  return client;
}

export function recordUsage(purpose: string, usage: { input_tokens?: number | null; output_tokens?: number | null } | undefined) {
  if (!usage) return;
  const input = usage.input_tokens ?? 0;
  const output = usage.output_tokens ?? 0;
  const cost = (input * PRICE_IN + output * PRICE_OUT) / 1_000_000;
  db.prepare("INSERT INTO llm_usage (ts, purpose, model, input_tokens, output_tokens, cost) VALUES (?, ?, ?, ?, ?, ?)").run(
    now(),
    purpose,
    MODEL,
    input,
    output,
    cost,
  );
}

/** Text of a final message, or throws when the model (and its fallback) declined. */
export function textOf(msg: { content: any[]; stop_reason: string | null }): string {
  if (msg.stop_reason === "refusal") throw new Error("Claude declined this request.");
  return msg.content
    .filter((b) => b.type === "text")
    .map((b) => b.text)
    .join("")
    .trim();
}

/**
 * One-shot JSON generation with a JSON schema (structured outputs).
 * Returns null when Claude isn't configured or the call fails, so callers can fall back to templates.
 */
export async function generateJson<T>(purpose: string, system: string, prompt: string, schema: Record<string, unknown>): Promise<T | null> {
  if (!claudeEnabled()) return null;
  try {
    const msg: any = await claude().beta.messages.create({
      model: MODEL,
      max_tokens: 16000,
      thinking: { type: "adaptive" },
      output_config: { effort: "low", format: { type: "json_schema", schema } },
      system,
      messages: [{ role: "user", content: prompt }],
      ...FALLBACK_PARAMS,
    } as any);
    recordUsage(purpose, msg.usage);
    const text = textOf(msg);
    return JSON.parse(text) as T;
  } catch (e: any) {
    console.error(`[claude] ${purpose} failed:`, e?.message ?? e);
    return null;
  }
}
