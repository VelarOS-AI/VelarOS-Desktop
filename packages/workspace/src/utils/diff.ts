export function unifiedDiff(path: string, oldContent = "", newContent = ""): string {
  if (oldContent === newContent) return "";
  const oldLines = oldContent.split("\n");
  const newLines = newContent.split("\n");

  let prefix = 0;
  while (prefix < oldLines.length && prefix < newLines.length && oldLines[prefix] === newLines[prefix]) prefix++;

  let suffix = 0;
  while (
    suffix + prefix < oldLines.length &&
    suffix + prefix < newLines.length &&
    oldLines[oldLines.length - 1 - suffix] === newLines[newLines.length - 1 - suffix]
  ) {
    suffix++;
  }

  const contextBefore = Math.max(0, prefix - 3);
  const oldEnd = Math.max(prefix, oldLines.length - suffix);
  const newEnd = Math.max(prefix, newLines.length - suffix);
  const contextAfterOld = Math.min(oldLines.length, oldEnd + 3);
  const contextAfterNew = Math.min(newLines.length, newEnd + 3);

  const oldStartLine = contextBefore + 1;
  const newStartLine = contextBefore + 1;
  const oldCount = contextAfterOld - contextBefore;
  const newCount = contextAfterNew - contextBefore;

  const out: string[] = [];
  out.push(`--- a/${path}`);
  out.push(`+++ b/${path}`);
  out.push(`@@ -${oldStartLine},${oldCount} +${newStartLine},${newCount} @@`);

  for (let i = contextBefore; i < prefix; i++) out.push(` ${oldLines[i] ?? ""}`);
  for (let i = prefix; i < oldEnd; i++) out.push(`-${oldLines[i] ?? ""}`);
  for (let i = prefix; i < newEnd; i++) out.push(`+${newLines[i] ?? ""}`);
  for (let i = oldEnd; i < contextAfterOld; i++) out.push(` ${oldLines[i] ?? ""}`);

  return out.join("\n");
}

export function combineDiffs(diffs: string[]): string {
  return diffs.filter(Boolean).join("\n");
}

export function estimateRisk(changedFiles: number, changedLines: number): "low" | "medium" | "high" {
  if (changedFiles > 5 || changedLines > 200) return "high";
  if (changedFiles > 2 || changedLines > 60) return "medium";
  return "low";
}
