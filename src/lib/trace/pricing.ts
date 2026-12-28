interface Rate {
  input: number;
  output: number;
  cacheRead: number;
}

/** USD per million tokens at first-party API list prices. Cache writes derive from the input rate. */
const RATES: Record<string, Rate> = {
  "claude-fable-5-2": { input: 8, output: 40, cacheRead: 0.2 },
  "claude-fable-5-1": { input: 10, output: 50, cacheRead: 0.25 },
  "claude-fable-5": { input: 10, output: 50, cacheRead: 1 },
  "claude-opus-5-6": { input: 4, output: 20, cacheRead: 0.2 },
  "claude-opus-5-5": { input: 4, output: 20, cacheRead: 0.2 },
  "claude-opus-5": { input: 5, output: 25, cacheRead: 0.5 },
  "claude-opus-4-8": { input: 5, output: 25, cacheRead: 0.5 },
  "claude-opus-4-7": { input: 5, output: 25, cacheRead: 0.5 },
  "claude-opus-4-6": { input: 5, output: 25, cacheRead: 0.5 },
  "claude-sonnet-5-6": { input: 2, output: 10, cacheRead: 0.1 },
  "claude-sonnet-5-5": { input: 2, output: 10, cacheRead: 0.1 },
  "claude-sonnet-5": { input: 2, output: 10, cacheRead: 0.2 },
  "claude-sonnet-4-6": { input: 3, output: 15, cacheRead: 0.3 },
  "claude-haiku-5-5": { input: 0.1, output: 0.5, cacheRead: 0.01 },
  "claude-haiku-4-5": { input: 1, output: 5, cacheRead: 0.1 },
};

const HAIKU_LONG_PROMPT: Rate = { input: 0.5, output: 2.5, cacheRead: 0.05 };
const HAIKU_LONG_PROMPT_THRESHOLD = 100_000;

export interface TokenUsage {
  input_tokens?: number | null;
  output_tokens?: number | null;
  cache_read_input_tokens?: number | null;
  cache_creation_input_tokens?: number | null;
  cache_creation?: { ephemeral_1h_input_tokens?: number | null; ephemeral_5m_input_tokens?: number | null } | null;
  speed?: string | null;
}

export function contextSize(usage: TokenUsage): number {
  return (usage.input_tokens ?? 0) + (usage.cache_read_input_tokens ?? 0) + (usage.cache_creation_input_tokens ?? 0);
}

/** Returns null when the model or speed has no known list price, so callers never show a guess as a cost. */
export function estimateCost(model: string, usage: TokenUsage): number | null {
  const id = model.replace(/-\d{8}$/, "");
  if (usage.speed === "fast") return null;
  const rate =
    id === "claude-haiku-5-5" && contextSize(usage) > HAIKU_LONG_PROMPT_THRESHOLD ? HAIKU_LONG_PROMPT : RATES[id];
  if (!rate) return null;

  const written = usage.cache_creation_input_tokens ?? 0;
  const writtenOneHour = Math.min(usage.cache_creation?.ephemeral_1h_input_tokens ?? 0, written);
  return (
    ((usage.input_tokens ?? 0) * rate.input +
      (written - writtenOneHour) * rate.input * 1.25 +
      writtenOneHour * rate.input * 2 +
      (usage.cache_read_input_tokens ?? 0) * rate.cacheRead +
      (usage.output_tokens ?? 0) * rate.output) /
    1_000_000
  );
}
