export type RedactionCounts = Record<string, number>;

const SECRET_NAME = String.raw`[\w.-]*(?:password|passwd|secret|token|api[_-]?key|private[_-]?key|credential|connection[_-]?string)[\w.-]*`;

/** A property access or call, as in `const token = config.token`, names a value without revealing it. */
const CODE_REFERENCE = String.raw`(?:await\s+)?[A-Za-z_$][\w$]*(?:\.[A-Za-z_$]|\()`;

const PATTERNS: { label: string; pattern: RegExp; replace?: string }[] = [
  { label: "private key", pattern: /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g },
  { label: "api key", pattern: /\b(?:sk|rk|pk)[-_](?:ant-|proj-|live_|test_|live-|test-)?[A-Za-z0-9_-]{16,}/g },
  { label: "github token", pattern: /\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_\w{20,})/g },
  { label: "gitlab token", pattern: /\bglpat-[\w-]{16,}/g },
  { label: "npm token", pattern: /\bnpm_[A-Za-z0-9]{20,}/g },
  { label: "slack token", pattern: /\bxox[a-z]-[\w-]{10,}/g },
  { label: "aws key", pattern: /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/g },
  { label: "google key", pattern: /\bAIza[\w-]{30,}/g },
  { label: "jwt", pattern: /\beyJ[\w-]{8,}\.[\w-]{8,}\.[\w-]*/g },
  { label: "auth header", pattern: /\b(Bearer|Basic)\s+[A-Za-z0-9+/._~=-]{12,}/gi, replace: "$1 [redacted auth header]" },
  { label: "url password", pattern: /(\b[a-z][a-z0-9+.-]*:\/\/[^\s:/@]*:)[^\s@/]+@/gi, replace: "$1[redacted url password]@" },
  {
    label: "secret value",
    pattern: new RegExp(String.raw`(\b${SECRET_NAME}["']?\s*[=:](?!\s+${CODE_REFERENCE})\s*)(?:"[^"\n]{6,}"|'[^'\n]{6,}'|[^\s"',;(){}\[\]]{8,})`, "gi"),
    replace: "$1[redacted secret value]",
  },
  { label: "email", pattern: /\b[\w.+-]+@[\w-]+(?:\.[\w-]+)*\.[a-z]{2,}\b/gi },
  { label: "home folder", pattern: /((?:\/Users|\/home|[A-Z]:\\+Users)[\\/]+)(?!\[)[^\s\\/"':,;)]+/g, replace: "$1[user]" },
];

const SECRET_KEY = new RegExp(`^${SECRET_NAME}$`, "i");

/** Strips credentials and personal identifiers. Pattern-based, so it lowers risk but cannot promise a clean result. */
export class Redactor {
  readonly counts: RedactionCounts = {};
  private readonly customTerms: RegExp[];

  constructor(terms: string[] = []) {
    this.customTerms = terms
      .map((term) => term.trim())
      .filter(Boolean)
      .sort((a, b) => b.length - a.length)
      .map((term) => new RegExp(term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi"));
  }

  text(value: string): string {
    let result = value;
    for (const { label, pattern, replace } of PATTERNS) {
      const replacement = replace ?? `[redacted ${label}]`;
      result = result.replace(pattern, (match, ...groups) => {
        const next = replacement.replace("$1", String(groups[0] ?? ""));
        if (next !== match) this.count(label);
        return next;
      });
    }
    for (const term of this.customTerms) {
      result = result.replace(term, () => {
        this.count("custom term");
        return "[redacted]";
      });
    }
    return result;
  }

  value(value: unknown): unknown {
    if (typeof value === "string") return this.text(value);
    if (Array.isArray(value)) return value.map((item) => this.value(item));
    if (value && typeof value === "object") {
      return Object.fromEntries(
        Object.entries(value).map(([key, item]) => {
          if (SECRET_KEY.test(key) && typeof item === "string" && item) {
            this.count("secret value");
            return [key, "[redacted secret value]"];
          }
          return [this.text(key), this.value(item)];
        }),
      );
    }
    return value;
  }

  private count(label: string) {
    this.counts[label] = (this.counts[label] ?? 0) + 1;
  }
}
