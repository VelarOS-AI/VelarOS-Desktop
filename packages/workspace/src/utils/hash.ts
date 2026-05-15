import { createHash } from "node:crypto";

export function sha256(input: string | Buffer): string {
  const h = createHash("sha256");
  h.update(input);
  return h.digest("hex");
}

export function revisionFor(path: string, contentHash: string, mtimeMs: number, size: number): string {
  return `rev_${sha256(`${path}:${contentHash}:${mtimeMs}:${size}`).slice(0, 24)}`;
}
