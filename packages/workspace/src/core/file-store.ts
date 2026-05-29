import { mkdir, readFile, readdir, rename, rm, stat, writeFile } from "node:fs/promises";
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
  "请重新读取受影响文件，并使用最新 snapshot.revision 重试。";

const StatRecommendedMaxLines = 120;
const StatMaxLineCountBytes = 1024 * 1024;

/** 文本切片以及继续有界读取所需的元数据。 */
interface ByteLimitedContent {
  content: string;
  truncated: boolean;
  lineCount: number;
}

type FileStoreAction = "read" | "write" | "search" | "observe";

/** 按 UTF-8 字节数和字符数截断，优先保留完整行，方便 agent 阅读上下文。 */
function limitContent(content: string, maxBytes?: number, maxChars?: number): ByteLimitedContent {
  let current = content;
  let truncated = false;

  const sliceByUtf8Bytes = (line: string, max: number, enc: { encode(input?: string): Uint8Array }): string => {
    let bytes = 0;
    let out = "";
    for (const char of line) {
      const nextBytes = enc.encode(char).length;
      if (bytes + nextBytes > max) break;
      out += char;
      bytes += nextBytes;
    }
    return out;
  };

  if (maxBytes) {
    const enc = new TextEncoder();
    if (enc.encode(current).length > maxBytes) {
      let bytes = 0;
      const keptLines: string[] = [];
      for (const line of current.split("\n")) {
        const lineWithBreak = `${line}\n`;
        const lineBytes = enc.encode(lineWithBreak).length;
        if (bytes + lineBytes > maxBytes) {
          if (keptLines.isEmpty && maxBytes > 0) {
            keptLines.push(sliceByUtf8Bytes(line, maxBytes, enc));
          }
          break;
        }
        keptLines.push(line);
        bytes += lineBytes;
      }
      current = keptLines.join("\n");
      truncated = true;
    }
  }

  if (maxChars && current.length > maxChars) {
    const keptLines: string[] = [];
    let chars = 0;
    for (const line of current.split("\n")) {
      const lineWithBreak = `${line}\n`;
      if (chars + lineWithBreak.length > maxChars) {
        if (keptLines.isEmpty && maxChars > 0) {
          keptLines.push(line.slice(0, maxChars));
        }
        break;
      }
      keptLines.push(line);
      chars += lineWithBreak.length;
    }
    current = keptLines.join("\n");
    truncated = true;
  }

  return {
    content: current,
    truncated,
    lineCount: current.split("\n").length,
  };
}

function estimateTokensFromBytes(sizeBytes: number): number {
  return Math.max(1, Math.ceil(sizeBytes / 4));
}

function countTextLines(content: string): number {
  if (content.isEmpty) return 0;
  const newlineMatches = content.match(/\n/g)?.length ?? 0;
  return content.endsWith("\n") ? newlineMatches : newlineMatches + 1;
}

function normalizeFilterList(values: readonly string[] | undefined): string[] {
  return [...new Set((values ?? []).map((value) => value.trim()).filter(Boolean))];
}

/** 底层文件系统网关，统一执行根目录约束、策略、过滤器和 revision 管理。 */
export class FileStore {
  readonly root: string;
  private fileFilter?: FileFilterProvider;
  private command: CommandProvider;
  private policy: CorePolicy;

  constructor(
    root: string,
    policy: CorePolicy,
    fileFilter: FileFilterProvider | undefined,
    command: CommandProvider
  ) {
    this.root = path.resolve(root);
    this.policy = policy;
    this.fileFilter = fileFilter;
    this.command = command;
  }

  private async allowed(
    rel: string,
    action: FileStoreAction,
    options?: { skipFileFilter?: boolean }
  ): Promise<boolean> {
    // deny glob 先于自定义 provider 执行，确保硬性策略优先。
    const deny = action === "write" ? this.policy.writeDeny : this.policy.readDeny;
    if (matchesAny(rel, deny)) return false;
    return !(!options?.skipFileFilter &&
      this.fileFilter &&
      !(await this.fileFilter.shouldInclude({ path: rel, action })));
  }

  /** 只做路径规范化和可见性判断，不读取或写入文件内容。 */
  public async authorize(
    pathInput: string,
    action: FileStoreAction,
    deniedActionLabel: string,
    options?: { skipFileFilter?: boolean }
  ): Promise<{ abs: string; rel: string }> {
    const abs = toAbs(this.root, pathInput);
    const rel = toRel(this.root, abs);
    if (!(await this.allowed(rel, action, options))) {
      throw new WorkspaceError("PERMISSION_DENIED", `${deniedActionLabel}被拒绝：${rel}`);
    }
    return { abs, rel };
  }

  /** 读取文件或目录的元数据，并按需附带文本内容。 */
  public async snapshot(
    pathInput: string,
    includeContent = true,
    options?: { skipFileFilter?: boolean }
  ): Promise<FileSnapshot> {
    // 所有公开读写路径都先按工作区根目录规范化。
    const { abs, rel } = await this.authorize(pathInput, "read", "读取", {
      skipFileFilter: options?.skipFileFilter,
    });
    let st: any;
    try {
      st = await stat(abs);
    } catch {
      // arch-guard:silent-catch-ok stat 失败表示文件当前不可见，按 missing snapshot 返回。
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
    const data = await readFile(abs);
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
      // 大文本文件先只返回 snapshot，直到调用方请求有界读取窗口。
      base.content = data.toString("utf8");
    }
    return base;
  }

  /** 按范围、字节数或字符数限制读取文本内容。 */
  public async read(
    input: ReadInput,
    options?: { skipFileFilter?: boolean }
  ): Promise<ReadResult> {
    const snap = await this.snapshot(input.path, true, options);
    if (input.baseRevision && snap.revision !== input.baseRevision) {
      throw new WorkspaceError(
        "BASE_REVISION_MISMATCH",
        `${snap.path} 的 revision 不匹配`,
        {
          expected: input.baseRevision,
          actual: snap.revision,
        },
        RevisionMismatchSuggestedNextAction,
      );
    }
    if (!snap.exists || snap.isDirectory || snap.isBinary) return { snapshot: snap };
    if (isUndefined(snap.content) && !input.maxBytes && !input.range) {
      throw new WorkspaceError(
        "NOT_SUPPORTED",
        `文件超过完整读取上限：${snap.path}`,
        {
          size: snap.size,
          maxFileSizeToReadBytes: this.policy.maxFileSizeToReadBytes,
        },
        "请读取有界范围，或传入 maxBytes。",
      );
    }
    const rawContent = snap.content ?? await readFile(snap.absPath, "utf8");
    const allLines = rawContent.split("\n");
    const totalLines = allLines.length;

    if (input.range?.startLine || input.range?.endLine) {
      // range 读取仍受字节限制，避免超长行撑爆 agent 上下文。
      const sliced = sliceLines(rawContent, input.range.startLine, input.range.endLine);
      const limited = limitContent(sliced.content, input.maxBytes, input.maxChars);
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
        nextStartLine: optionalWhen(hasMore, (endLine + 1)),
        remainingLines: optionalWhen(hasMore, remainingLines),
      };
    }

    const limited = limitContent(rawContent, input.maxBytes, input.maxChars);
    const linesInContent = limited.lineCount;
    const hasMore = limited.truncated && linesInContent < totalLines;
    return {
      snapshot: snap,
      content: limited.content,
      totalLines,
      truncated: limited.truncated,
      hasMore,
      nextStartLine: optionalWhen(hasMore, (linesInContent + 1)),
      remainingLines: optionalWhen(hasMore, (totalLines - linesInContent)),
    };
  }

  /** 返回轻量文件状态和建议的安全读取窗口。 */
  public async stat(
    input: FileStatInput,
    options?: { skipFileFilter?: boolean }
  ): Promise<FileStatResult> {
    // stat 比 read 更轻量，并返回推荐的安全读取窗口。
    const snap = await this.snapshot(input.path, false, options);
    const warnings: string[] = [];

    if (!snap.exists) {
      warnings.push("文件不存在。");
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

    const st = await stat(snap.absPath);
    const kind = st.isFile() ? "file" : st.isDirectory() ? "directory" : "other";
    const estimatedTokens = kind === "file" ? estimateTokensFromBytes(st.size) : null;

    if (kind !== "file") {
      warnings.push(kind === "directory" ? "目标是目录。" : "目标不是常规文件。");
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
      warnings.push("文件看起来是二进制。");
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

    let lineCount: Nullable<number> = null;
    if (st.size <= StatMaxLineCountBytes) {
      lineCount = countTextLines(await readFile(snap.absPath, "utf8"));
    } else {
      warnings.push("文件较大；stat 阶段未计算行数。");
    }

    const endLine = isNull(lineCount) ? StatRecommendedMaxLines : Math.min(lineCount, StatRecommendedMaxLines);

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

  /** 写入文本文件，并返回写入后的 snapshot。 */
  public async write(
    pathInput: string,
    content: string,
    options?: { skipFileFilter?: boolean }
  ): Promise<FileSnapshot> {
    const { abs, rel } = await this.authorize(pathInput, "write", "写入", options);
    await mkdir(path.dirname(abs), { recursive: true });
    await writeFile(abs, content, "utf8");
    return this.snapshot(rel, true, { skipFileFilter: true });
  }

  /** 删除工作区内的单个文件。 */
  public async remove(
    pathInput: string,
    options?: { skipFileFilter?: boolean }
  ): Promise<void> {
    const { abs } = await this.authorize(pathInput, "write", "删除", options);
    await rm(abs, { force: true, recursive: false });
  }

  /** 在工作区内重命名或移动文件。 */
  public async rename(from: string, to: string): Promise<void> {
    const fromAbs = toAbs(this.root, from);
    const toAbsPath = toAbs(this.root, to);
    const fromRel = toRel(this.root, fromAbs);
    const toRelPath = toRel(this.root, toAbsPath);
    if (!(await this.allowed(fromRel, "write")) || !(await this.allowed(toRelPath, "write"))) {
      throw new WorkspaceError("PERMISSION_DENIED", `重命名被拒绝：${fromRel} -> ${toRelPath}`);
    }
    await mkdir(path.dirname(toAbsPath), { recursive: true });
    await rename(fromAbs, toAbsPath);
  }

  /** 列出工作区内符合过滤条件的文件和目录。 */
  public async listFiles(input: ObserveInput = {}): Promise<FileListEntry[]> {
    const out: FileListEntry[] = [];
    const max = input.maxFiles ?? 5000;
    const recursive = !!input.recursive;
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

    const gitCheckIgnoredPaths = async (paths: string[]): Promise<Nullable<Set<string>>> => {
      const candidates = [...new Set(paths.map((item) => normalizeRel(item)).filter(Boolean))];
      if (!excludeGitignored || gitCheckIgnoreUnavailable || candidates.isEmpty) {
        return null;
      }

      try {
        // 优先使用 git 自己的 ignore 引擎，它比本地解析更能覆盖边界情况。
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
        // arch-guard:silent-catch-ok git check-ignore 不可用时回退到本地 gitignore 解析。
        gitCheckIgnoreUnavailable = true;
        return null;
      }
    };

    const ignoredPaths = async (
      paths: string[],
      rules: readonly GitignoreRule[]
    ): Promise<Set<string>> => {
      if (!excludeGitignored || paths.isEmpty) return new Set();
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
      // 目录遍历同时受 maxFiles 和 maxDepth 约束，保持发现过程可预测。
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
        entries = await readdir(dirAbs, { withFileTypes: true });
      } catch {
        // arch-guard:silent-catch-ok 目录读取失败时跳过该子树，保持 listFiles best-effort。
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
        if (!exclude.isEmpty && matchesAny(rel, exclude)) continue;
        const included = include.isEmpty || matchesAny(rel, include);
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

  /** 构建工作区文件快照列表，不默认读取文件正文。 */
  public async observe(input: ObserveInput = {}): Promise<WorkspaceSnapshot> {
    // observe 默认递归扫描整个工作区。
    const entries = await this.listFiles({ ...input, recursive: input.recursive ?? true, maxDepth: input.maxDepth ?? 20 });
    const snapshots: WorkspaceSnapshot["files"] = [];
    for (const entry of entries) {
      if (entry.type !== "file") continue;
      try {
        const snap = await this.snapshot(entry.path, false, { skipFileFilter: true });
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
        // arch-guard:silent-catch-ok 文件可能被 provider/policy 动态拒绝，observe 按 best-effort 跳过。
      }
    }
    const revision = revisionFor("workspace", sha256(snapshots.map((s) => `${s.path}:${s.sha256}`).join("\n")), Date.now(), snapshots.length);
    return { root: this.root, revision, files: snapshots, createdAt: Date.now() };
  }
}
