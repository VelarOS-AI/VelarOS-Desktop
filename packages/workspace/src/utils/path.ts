import * as path from "node:path";

export function normalizeRel(input: string): string {
  return input.replace(/\\/g, "/").replace(/^\.\//, "");
}

export function toAbs(root: string, relOrAbs: string): string {
  const abs = path.resolve(root, relOrAbs);
  const rootAbs = path.resolve(root);
  if (!abs.startsWith(rootAbs)) {
    throw new Error(`Path escapes workspace root: ${relOrAbs}`);
  }
  return abs;
}

export function toRel(root: string, absOrRel: string): string {
  const rootAbs = path.resolve(root);
  const abs = path.resolve(root, absOrRel);
  return normalizeRel(path.relative(rootAbs, abs));
}

export function ext(input: string): string {
  return path.extname(input).toLowerCase();
}

export function dirname(input: string): string {
  return path.dirname(input);
}
