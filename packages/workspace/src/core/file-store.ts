import * as fs from "node:fs/promises";
import * as path from "node:path";

import { WorkspaceError } from "../errors.js";
import type { FileListEntry,ObserveInput, ReadInput, ReadResult } from "../types/io.js";
import type { CorePolicy } from "../types/policy.js";
import type { FileFilterProvider } from "../types/provider.js";
import type { FileSnapshot, WorkspaceSnapshot } from "../types/snapshot.js";
import { matchesAny } from "../utils/glob.js";
import { revisionFor,sha256 } from "../utils/hash.js";
import { normalizeRel,toAbs, toRel } from "../utils/path.js";
import { isProbablyBinary, sliceLines } from "../utils/text.js";

const RevisionMismatchSuggestedNextAction =
  "Re-read the affected file and retry with the latest snapshot.revision.";

export class FileStore {
  readonly root: string;
  private fileFilter?: FileFilterProvider;
  private policy: CorePolicy;

  constructor(root: string, policy: CorePolicy, fileFilter?: FileFilterProvider) {
    this.root = path.resolve(root);
    this.policy = policy;
    this.fileFilter = fileFilter;
  }

  private async allowed(rel: string, action: "read" | "write" | "search" | "observe"): Promise<boolean> {
    const deny = action === "write" ? this.policy.writeDeny : this.policy.readDeny;
    if (matchesAny(rel, deny)) return false;
    if (this.fileFilter && !(await this.fileFilter.shouldInclude({ path: rel, action }))) return false;
    return true;
  }

  public async snapshot(pathInput: string, includeContent = true): Promise<FileSnapshot> {
    const abs = toAbs(this.root, pathInput);
    const rel = toRel(this.root, abs);
    const allowed = await this.allowed(rel, "read");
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
    if (snap.isBinary) return { snapshot: snap };
    const rawContent = snap.content ?? "";
    const allLines = rawContent.split("\n");
    const totalLines = allLines.length;

    // Apply byte limit first so line slicing respects maxBytes
    let content = rawContent;
    let truncatedByBytes = false;
    if (input.maxBytes) {
      const enc = new TextEncoder();
      if (enc.encode(rawContent).length > input.maxBytes) {
        let bytes = 0;
        const keptLines: string[] = [];
        for (const line of allLines) {
          const lineBytes = enc.encode(`${line  }\n`).length;
          if (bytes + lineBytes > input.maxBytes) break;
          keptLines.push(line);
          bytes += lineBytes;
        }
        content = keptLines.join("\n");
        truncatedByBytes = true;
      }
    }

    if (input.range?.startLine || input.range?.endLine) {
      const sliced = sliceLines(content, input.range.startLine, input.range.endLine);
      const endLine = sliced.range.endLine;
      const hasMore = endLine < totalLines;
      const remainingLines = hasMore ? totalLines - endLine : 0;
      const truncated = truncatedByBytes || hasMore;
      return {
        snapshot: snap,
        content: sliced.content,
        range: sliced.range,
        totalLines,
        truncated,
        hasMore,
        nextStartLine: hasMore ? endLine + 1 : undefined,
        remainingLines: hasMore ? remainingLines : undefined,
      };
    }

    const linesInContent = content.split("\n").length;
    const hasMore = truncatedByBytes && linesInContent < totalLines;
    return {
      snapshot: snap,
      content,
      totalLines,
      truncated: truncatedByBytes,
      hasMore,
      nextStartLine: hasMore ? linesInContent + 1 : undefined,
      remainingLines: hasMore ? totalLines - linesInContent : undefined,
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
    const startDir = input.path
      ? path.resolve(this.root, input.path)
      : this.root;

    const visit = async (dirAbs: string, depth: number) => {
      if (out.length >= max) return;
      if (depth > maxDepth) return;
      let entries: any[] = [];
      try {
        entries = await fs.readdir(dirAbs, { withFileTypes: true });
      } catch {
        return;
      }
      for (const entry of entries) {
        if (out.length >= max) break;
        const abs = path.join(dirAbs, entry.name);
        const rel = normalizeRel(path.relative(this.root, abs));
        if (input.exclude && matchesAny(rel, input.exclude)) continue;
        if (input.include && input.include.length > 0 && !matchesAny(rel, input.include) && !entry.isDirectory()) continue;
        if (entry.isDirectory()) {
          if (!(await this.allowed(rel, "observe"))) continue;
          out.push({ path: rel, type: "directory" });
          if (recursive && depth < maxDepth) {
            await visit(abs, depth + 1);
          }
        } else {
          if (!(await this.allowed(rel, "search"))) continue;
          out.push({ path: rel, type: "file" });
        }
      }
    };
    await visit(startDir, 1);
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
