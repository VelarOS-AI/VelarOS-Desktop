import { normalizeRel } from "./path.js";

function escapeRegExp(s: string): string {
  return s.replace(/[|\\{}()[\]^$+?.]/g, "\\$&");
}

export function globToRegExp(pattern: string): RegExp {
  const p = normalizeRel(pattern);
  let out = "";
  for (let i = 0; i < p.length; i++) {
    const ch = p[i];
    const next = p[i + 1];
    if (ch === "*" && next === "*") {
      out += ".*";
      i++;
    } else if (ch === "*") {
      out += "[^/]*";
    } else if (ch === "?") {
      out += ".";
    } else {
      out += escapeRegExp(ch);
    }
  }
  return new RegExp(`^${out}$`);
}

export function matchesAny(path: string, patterns: string[] = []): boolean {
  const p = normalizeRel(path);
  return patterns.some((pattern) => {
    const normalized = normalizeRel(pattern);
    if (normalized.endsWith("/")) return p.startsWith(normalized);
    if (!normalized.includes("*")) return p === normalized || p.startsWith(`${normalized}/`);
    return globToRegExp(normalized).test(p);
  });
}
