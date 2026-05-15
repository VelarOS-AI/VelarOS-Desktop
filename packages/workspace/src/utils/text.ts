import type { Range } from "../types/common.js";

export function isProbablyBinary(data: Buffer | Uint8Array): boolean {
  const buf = data;
  const len = Math.min(buf.length ?? 0, 8000);
  for (let i = 0; i < len; i++) {
    if (buf[i] === 0) return true;
  }
  return false;
}

export function offsetToLine(content: string, offset: number): number {
  let line = 1;
  for (let i = 0; i < offset && i < content.length; i++) {
    if (content[i] === "\n") line++;
  }
  return line;
}

export function lineToOffset(content: string, line: number): number {
  if (line <= 1) return 0;
  let current = 1;
  for (let i = 0; i < content.length; i++) {
    if (content[i] === "\n") {
      current++;
      if (current === line) return i + 1;
    }
  }
  return content.length;
}

export function rangeFromOffsets(content: string, startOffset: number, endOffset: number): Range {
  const startLine = offsetToLine(content, startOffset);
  const endLine = offsetToLine(content, endOffset);
  const startLineOffset = lineToOffset(content, startLine);
  const endLineOffset = lineToOffset(content, endLine);
  const startColumn = startOffset - startLineOffset + 1;
  const endColumn = endOffset - endLineOffset + 1;
  return {
    startLine,
    endLine,
    startOffset,
    endOffset,
    startColumn: Math.max(1, startColumn),
    endColumn: Math.max(1, endColumn),
  };
}

export function sliceLines(content: string, startLine?: number, endLine?: number): { content: string; range: Range } {
  const lines = content.split(/\n/);
  const start = Math.max(1, startLine ?? 1);
  const end = Math.min(lines.length, endLine ?? lines.length);
  const selected = lines.slice(start - 1, end).join("\n");
  return { content: selected, range: { startLine: start, endLine: end } };
}

export function countChangedLines(diff: string): number {
  return diff.split("\n").filter((line) => (line.startsWith("+") && !line.startsWith("+++")) || (line.startsWith("-") && !line.startsWith("---"))).length;
}

export function uniqueIndexOf(content: string, needle: string): { index: number; count: number } {
  if (needle.length === 0) return { index: -1, count: 0 };
  let count = 0;
  let index = -1;
  let from = 0;
  while (true) {
    const found = content.indexOf(needle, from);
    if (found === -1) break;
    if (count === 0) index = found;
    count++;
    from = found + Math.max(1, needle.length);
  }
  return { index, count };
}
