import Anthropic from "@anthropic-ai/sdk";

export function describeError(cause: unknown): string {
  if (cause instanceof Anthropic.APIUserAbortError) return "The model took too long and hit the time limit.";
  if (cause instanceof Anthropic.AuthenticationError) return "The Anthropic API rejected the credentials.";
  if (cause instanceof Anthropic.RateLimitError) return "The Anthropic API rate limit was reached. Try again in a minute.";
  if (cause instanceof Anthropic.APIConnectionError) return "Could not reach the Anthropic API.";
  if (cause instanceof Anthropic.APIError && cause.status) return `The Anthropic API returned an error (${cause.status}).`;
  console.error("Model call failed", cause);
  return "The model call failed on the server. Check that ANTHROPIC_API_KEY is set on the server.";
}
