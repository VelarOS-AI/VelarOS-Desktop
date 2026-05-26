import * as fs from "node:fs/promises";
import * as path from "node:path";

import { WorkspaceError } from "../errors.js";
import type { FileListEntry, FileStatInput, FileStatResult,ObserveInput, ReadInput, ReadResult } from "../types/io.js";
import type { CorePolicy } from "../types/policy.js";
import type { CommandProvider, FileFilterProvider } from "../types/provider.js";
import type { FileSnapshot, WorkspaceSnapshot } from "../types/snapshot.js";
import { type GitignoreRule,isGitignored, readGitignoreRules } from "../utils/gitignore.js";
import { matchesAny } from "../utils/glob.js";
import { revisionFor,sha256 } from "../utils/hash.js";
import { normalizeRel,toAbs, toRel } from "../utils/path.js";
import { isProbablyBinary, sliceLines } from "../utils/text.js";

const RevisionMismatchSuggestedNextAction =
  "Re-read the affected file and retry with the latest snapshot.revision.";

const StatRecommendedMaxLines = 120;
const StatMaxLineCountBytes = 1024 * 1024;

interface ByteLimitedContent {
  content: string;
  truncated: boolean;
  lineCount: number;
}

function limitContentByBytes(content: string, maxBytes?: number): ByteLimitedContent {
  if (!maxBytes) {
    return {
      content,
      truncated: false,
      lineCount: content.split("\n").length,
    };
  }

  const enc = new TextEncoder();
  if (enc.encode(content).length <= maxBytes) {
    return {
      content,
      truncated: false,
      lineCount: content.split("\n").length,
    };
  }

  let bytes = 0;
  const keptLines: string[] = [];
  for (const line of content.split("\n")) {
    const lineBytes = enc.encode(`${line}\n`).length;
    if (bytes + lineBytes > maxBytes) break;
    keptLines.push(line);
    bytes += lineBytes;
  }

  return {
    content: keptLines.join("\n"),
    truncated: true,
    lineCount: keptLines.length,
  };
}

function estimateTokensFromBytes(sizeBytes: number): number {
  return Math.max(1, Math.ceil(sizeBytes / 4));
}

function countTextLines(content: string): number {
  if (content.length === 0) return 0;
  const newlineMatches = content.match(/\n/g)?.length ?? 0;
  return content.endsWith("\n") ? newlineMatches : newlineMatches + 1;
}

function normalizeFilterList(values: readonly string[] | undefined): string[] {
  return [...new Set((values ?? []).map((value) => value.trim()).filter(Boolean))];
}

export class FileStore {
  readonly root: string;
  private fileFilter?: FileFilterProvider;
  private command?: CommandProvider;
  private policy: CorePolicy;

  constructor(
    root: string,
    policy: CorePolicy,
    fileFilter?: FileFilterProvider,
    command?: CommandProvider
  ) {
    this.root = path.resolve(root);
    this.policy = policy;
    this.fileFilter = fileFilter;
    this.command = command;
  }

  private async allowed(
    rel: string,
    action: "read" | "write" | "search" | "observe",
    options?: { skipFileFilter?: boolean }
  ): Promise<boolean> {
    const deny = action === "write" ? this.policy.writeDeny : this.policy.readDeny;
    if (matchesAny(rel, deny)) return false;
    if (
      !options?.skipFileFilter &&
      this.fileFilter &&
      !(await this.fileFilter.shouldInclude({ path: rel, action }))
    ) return false;
    return true;
  }

  public async snapshot(pathInput: string, includeContent = true): Promise<FileSnapshot> {
    const abs = toAbs(this.root, pathInput);
    const rel = toRel(this.root, abs);
    const allowed = await this.allowed(rel, "read", { skipFileFilter: true });
    if (!allowed) throw new WorkspaceError("PERMISSION_DENIED", `Read denied: ${rel}`);
    let st: any;
    try {
      st = await fs.stat(abs);
    } catch {
      return {
        path: rel,
        absPath: abs,
        exists: false,
        isDirectory: false,
        isBinary: false,
        size: 0,
        sha256: sha256("missing"),
        revision: revisionFor(rel, sha256("missing"), 0, 0),
        mtimeMs: 0,
        adapterIds: [],
      };
    }
    const isDirectory = st.isDirectory();
    if (isDirectory) {
      const contentHash = sha256(`directory:${rel}:${st.mtimeMs}`);
      return {
        path: rel,
        absPath: abs,
        exists: true,
        isDirectory: true,
        isBinary: false,
        size: st.size,
        sha256: contentHash,
        revision: revisionFor(rel, contentHash, st.mtimeMs, st.size),
        mtimeMs: st.mtimeMs,
        adapterIds: [],
      };
    }
    const data = await fs.readFile(abs);
    const binary = isProbablyBinary(data);
    const hash = sha256(data);
    const base: FileSnapshot = {
      path: rel,
      absPath: abs,
      exists: true,
      isDirectory: false,
      isBinary: binary,
      size: st.size,
      encoding: binary ? "binary" : "utf8",
      sha256: hash,
      revision: revisionFor(rel, hash, st.mtimeMs, st.size),
      mtimeMs: st.mtimeMs,
      adapterIds: [],
    };
    if (!binary && includeContent && st.size <= this.policy.maxFileSizeToReadBytes) {
      base.content = data.toString("utf8");
    }
    return base;
  }

  public async read(input: ReadInput): Promise<ReadResult> {
    const snap = await this.snapshot(input.path, true);
    if (input.baseRevision && snap.revision !== input.baseRevision) {
      throw new WorkspaceError(
        "BASE_REVISION_MISMATCH",
        `Revision mismatch for ${snap.path}`,
        {
          expected: input.baseRevision,
          actual: snap.revision,
        },
        RevisionMismatchSuggestedNextAction,
      );
    }
    if (!snap.exists || snap.isDirectory || snap.isBinary) return { snapshot: snap };
    if (snap.content === undefined && !input.maxBytes && !input.range) {
      throw new WorkspaceError(
        "NOT_SUPPORTED",
        `File is larger than the full-read limit: ${snap.path}`,
        {
          size: snap.size,
          maxFileSizeToReadBytes: this.policy.maxFileSizeToReadBytes,
        },
        "Read a bounded range and/or pass maxBytes.",
      );
    }
    const rawContent = snap.content ?? await fs.readFile(snap.absPath, "utf8");
    const allLines = rawContent.split("\n");
    const totalLines = allLines.length;

    if (input.range?.startLine || input.range?.endLine) {
      const sliced = sliceLines(rawContent, input.range.startLine, input.range.endLine);
      const limited = limitContentByBytes(sliced.content, input.maxBytes);
      const endLine =
        limited.truncated
          ? Math.max(sliced.range.startLine, sliced.range.startLine + limited.lineCount - 1)
          : sliced.range.endLine;
      const hasMore = endLine < totalLines;
      const remainingLines = hasMore ? totalLines - endLine : 0;
      const truncated = limited.truncated || hasMore;
      return {
        snapshot: snap,
        content: limited.content,
        range: { ...sliced.range, endLine },
        totalLines,
        truncated,
        hasMore,
        nextStartLine: hasMore ? endLine + 1 : undefined,
        remainingLines: hasMore ? remainingLines : undefined,
      };
    }

    const limited = limitContentByBytes(rawContent, input.maxBytes);
    const linesInContent = limited.lineCount;
    const hasMore = limited.truncated && linesInContent < totalLines;
    return {
      snapshot: snap,
      content: limited.content,
      totalLines,
      truncated: limited.truncated,
      hasMore,
      nextStartLine: hasMore ? linesInContent + 1 : undefined,
      remainingLines: hasMore ? totalLines - linesInContent : undefined,
    };
  }

  public async stat(input: FileStatInput): Promise<FileStatResult> {
    const snap = await this.snapshot(input.path, false);
    const warnings: string[] = [];

    if (!snap.exists) {
      warnings.push("File does not exist.");
      return {
        path: snap.path,
        absolutePath: snap.absPath,
        exists: false,
        kind: "missing",
        sizeBytes: 0,
        estimatedTokens: null,
        lineCount: null,
        isBinary: false,
        readableText: false,
        mtimeMs: null,
        revision: null,
        recommendedRead: null,
        warnings,
      };
    }

    const st = await fs.stat(snap.absPath);
    const kind = st.isFile() ? "file" : st.isDirectory() ? "directory" : "other";
    const estimatedTokens = kind === "file" ? estimateTokensFromBytes(st.size) : null;

    if (kind !== "file") {
      warnings.push(kind === "directory" ? "Target is a directory." : "Target is not a regular file.");
      return {
        path: snap.path,
        absolutePath: snap.absPath,
        exists: true,
        kind,
        sizeBytes: st.size,
        estimatedTokens,
        lineCount: null,
        isBinary: snap.isBinary,
        readableText: false,
        mtimeMs: st.mtimeMs,
        revision: snap.revision,
        recommendedRead: null,
        warnings,
      };
    }

    if (snap.isBinary) {
      warnings.push("File appears to be binary.");
      return {
        path: snap.path,
        absolutePath: snap.absPath,
        exists: true,
        kind,
        sizeBytes: st.size,
        estimatedTokens,
        lineCount: null,
        isBinary: true,
        readableText: false,
        mtimeMs: st.mtimeMs,
        revision: snap.revision,
        recommendedRead: null,
        warnings,
      };
    }

    let lineCount: number | null = null;
    if (st.size <= StatMaxLineCountBytes) {
      lineCount = countTextLines(await fs.readFile(snap.absPath, "utf8"));
    } else {
      warnings.push("File is large; line count was not computed during stat.");
    }

    const endLine = lineCount === null ? StatRecommendedMaxLines : Math.min(lineCount, StatRecommendedMaxLines);

    return {
      path: snap.path,
      absolutePath: snap.absPath,
      exists: true,
      kind,
      sizeBytes: st.size,
      estimatedTokens,
      lineCount,
      isBinary: false,
      readableText: true,
      mtimeMs: st.mtimeMs,
      revision: snap.revision,
      recommendedRead: endLine > 0 ? { path: snap.path, range: { startLine: 1, endLine } } : null,
      warnings,
    };
  }

  public async write(pathInput: string, content: string): Promise<FileSnapshot> {
    const abs = toAbs(this.root, pathInput);
    const rel = toRel(this.root, abs);
    if (!(await this.allowed(rel, "write"))) {
      throw new WorkspaceError("PERMISSION_DENIED", `Write denied: ${rel}`);
    }
    await fs.mkdir(path.dirname(abs), { recursive: true });
    await fs.writeFile(abs, content, "utf8");
    return this.snapshot(rel, true);
  }

  public async remove(pathInput: string): Promise<void> {
    const abs = toAbs(this.root, pathInput);
    const rel = toRel(this.root, abs);
    if (!(await this.allowed(rel, "write"))) {
      throw new WorkspaceError("PERMISSION_DENIED", `Delete denied: ${rel}`);
    }
    await fs.rm(abs, { force: true, recursive: false });
  }

  public async rename(from: string, to: string): Promise<void> {
    const fromAbs = toAbs(this.root, from);
    const toAbsPath = toAbs(this.root, to);
    const fromRel = toRel(this.root, fromAbs);
    const toRelPath = toRel(this.root, toAbsPath);
    if (!(await this.allowed(fromRel, "write")) || !(await this.allowed(toRelPath, "write"))) {
      throw new WorkspaceError("PERMISSION_DENIED", `Rename denied: ${fromRel} -> ${toRelPath}`);
    }
    await fs.mkdir(path.dirname(toAbsPath), { recursive: true });
    await fs.rename(fromAbs, toAbsPath);
  }

  public async listFiles(input: ObserveInput = {}): Promise<FileListEntry[]> {
    const out: FileListEntry[] = [];
    const max = input.maxFiles ?? 5000;
    const recursive = input.recursive ?? false;
    const maxDepth = input.maxDepth ?? (recursive ? 3 : 1);
    const include = normalizeFilterList(input.include);
    const exclude = normalizeFilterList(input.exclude);
    const startPathInput = input.path?.trim();
    const hasExplicitStartPath = !!startPathInput && startPathInput !== ".";
    const excludeGitignored = input.excludeGitignored ?? !hasExplicitStartPath;
    const startDir = input.path
      ? path.resolve(this.root, input.path)
      : this.root;
    let gitCheckIgnoreUnavailable = false;

    const gitCheckIgnoredPaths = async (paths: string[]): Promise<Set<string> | null> => {
      const candidates = [...new Set(paths.map((item) => normalizeRel(item)).filter(Boolean))];
      if (!excludeGitignored || gitCheckIgnoreUnavailable || !this.command || candidates.length === 0) {
        return null;
      }

      try {
        const result = await this.command.run({
          command: "git",
          args: ["check-ignore", "--no-index", "-z", "--", ...candidates],
          cwd: this.root,
          timeoutMs: 10_000,
        });

        if (result.exitCode === 1) return new Set();
        if (result.exitCode !== 0) {
          gitCheckIgnoreUnavailable = true;
          return null;
        }

        return new Set(
          result.stdout
            .split("\0")
            .filter(Boolean)
            .map((item) => normalizeRel(item).replace(/\/$/, ""))
        );
      } catch {
        gitCheckIgnoreUnavailable = true;
        return null;
      }
    };

    const ignoredPaths = async (
      paths: string[],
      rules: readonly GitignoreRule[]
    ): Promise<Set<string>> => {
      if (!excludeGitignored || paths.length === 0) return new Set();
      const gitIgnored = await gitCheckIgnoredPaths(paths);
      if (gitIgnored) return gitIgnored;
      return new Set(paths.filter((item) => isGitignored(item, rules)));
    };

    const rootGitignoreRules = excludeGitignored
      ? await readGitignoreRules(this.root, "")
      : [];
    const startRel = normalizeRel(path.relative(this.root, startDir)) || ".";
    if (
      startRel !== "." &&
      (await ignoredPaths([startRel], rootGitignoreRules)).has(startRel)
    ) {
      return out;
    }

    const visit = async (
      dirAbs: string,
      depth: number,
      inheritedGitignoreRules: readonly GitignoreRule[]
    ) => {
      if (out.length >= max) return;
      if (depth > maxDepth) return;
      const dirRel = normalizeRel(path.relative(this.root, dirAbs)) || ".";
      const gitignoreRules = excludeGitignored
        ? [
            ...inheritedGitignoreRules,
            ...(dirRel === "." ? rootGitignoreRules : await readGitignoreRules(this.root, dirRel)),
          ]
        : [];
      let entries: any[] = [];
      try {
        entries = await fs.readdir(dirAbs, { withFileTypes: true });
      } catch {
        return;
      }
      const relPaths = entries.map((entry) =>
        normalizeRel(path.relative(this.root, path.join(dirAbs, entry.name)))
      );
      const gitIgnored = await ignoredPaths(relPaths, gitignoreRules);
      for (const entry of entries) {
        if (out.length >= max) break;
        const abs = path.join(dirAbs, entry.name);
        const rel = normalizeRel(path.relative(this.root, abs));
        if (gitIgnored.has(rel)) continue;
        if (exclude.length > 0 && matchesAny(rel, exclude)) continue;
        const included = include.length === 0 || matchesAny(rel, include);
        if (entry.isDirectory()) {
          if (!(await this.allowed(rel, "observe", { skipFileFilter: hasExplicitStartPath }))) continue;
          if (included) {
            out.push({ path: rel, type: "directory" });
          }
          if (recursive && depth < maxDepth) {
            await visit(abs, depth + 1, gitignoreRules);
          }
        } else {
          if (!included) continue;
          if (!(await this.allowed(rel, "search", { skipFileFilter: hasExplicitStartPath }))) continue;
          out.push({ path: rel, type: "file" });
        }
      }
    };
    await visit(startDir, 1, []);
    return out;
  }

  public async observe(input: ObserveInput = {}): Promise<WorkspaceSnapshot> {
    // observe scans the full workspace by default (recursive)
    const entries = await this.listFiles({ ...input, recursive: input.recursive ?? true, maxDepth: input.maxDepth ?? 20 });
    const snapshots: WorkspaceSnapshot["files"] = [];
    for (const entry of entries) {
      if (entry.type !== "file") continue;
      try {
        const snap = await this.snapshot(entry.path, false);
        snapshots.push({
          path: snap.path,
          size: snap.size,
          sha256: snap.sha256,
          revision: snap.revision,
          mtimeMs: snap.mtimeMs,
          isBinary: snap.isBinary,
          adapterIds: snap.adapterIds,
        });
      } catch {
        // ignored by design; providers/policy may deny files dynamically
      }
    }
    const revision = revisionFor("workspace", sha256(snapshots.map((s) => `${s.path}:${s.sha256}`).join("\n")), Date.now(), snapshots.length);
    return { root: this.root, revision, files: snapshots, createdAt: Date.now() };
  }
}
