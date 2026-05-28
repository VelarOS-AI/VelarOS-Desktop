import * as path from "node:path";

import { AuditJournal } from "../audit/journal.js";
import { runBatch } from "../batch/runner.js";
import { WorkspaceError } from "../errors.js";
import { HookRegistry } from "../hooks/registry.js";
import { PipelineRegistry } from "../pipeline/registry.js";
import { corePlugin } from "../plugins/core.js";
import { AdapterRegistry } from "../registry/adapter-registry.js";
import { FixerRegistry } from "../registry/fixer-registry.js";
import { PatchStrategyRegistry } from "../registry/patch-registry.js";
import { PluginRegistry, type RegistrySink } from "../registry/plugin-registry.js";
import { ValidatorRegistry } from "../registry/validator-registry.js";
import { createNodeCommandProvider } from "../providers/index.js";
import { searchWithRipgrep } from "../search/ripgrep.js";
import type { BatchInput, BatchResult } from "../types/batch.js";
import type { Diagnostic, DiffResult,WorkspaceStatus } from "../types/common.js";
import type { BuildEvidencePackInput, EvidencePack, TaskContext } from "../types/context.js";
import type { AmendEditInput, ApplyEditInput, ApplyResult, EditIntent, PreparedPatch,PreparedTransaction, PrepareEditInput, RollbackInput, RollbackResult } from "../types/edit.js";
import type { FixInput, FixResult, WorkspaceFixer } from "../types/fix.js";
import type { WorkspaceHook } from "../types/hook.js";
import type { FileListEntry, FileStatInput, FileStatResult,ObserveInput, ReadInput, ReadResult, SearchHit,SearchInput, SearchResult } from "../types/io.js";
import type { WorkspacePlugin } from "../types/plugin.js";
import type { CorePolicy } from "../types/policy.js";
import type { CommandProvider, WorkspaceProviders } from "../types/provider.js";
import type { FileSnapshot,WorkspaceSnapshot } from "../types/snapshot.js";
import type { ResolvedTarget,ResolveTargetInput, ResolveTargetResult } from "../types/target.js";
import type { ValidateInput, ValidationResult } from "../types/validation.js";
import { combineDiffs, estimateRisk } from "../utils/diff.js";
import { matchesAny } from "../utils/glob.js";
import { id } from "../utils/id.js";

import { DEFAULT_CORE_POLICY } from "./defaults.js";
import { FileStore } from "./file-store.js";
import { LockManager } from "./lock-manager.js";

export interface CreateWorkspaceOptions {
  root: string;
  corePolicy?: Partial<CorePolicy>;
  providers?: WorkspaceProviders;
  plugins?: WorkspacePlugin[];
  includeBuiltinPlugins?: boolean;
  metadata?: Record<string, any>;
}

export interface WorkspaceKernel {
  readonly root: string;
  readonly policy: CorePolicy;
  readonly providers: WorkspaceRuntimeProviders;
  observe(input?: ObserveInput): Promise<WorkspaceSnapshot>;
  /** List files and directories relative to the workspace root. */
  listFiles(input?: ObserveInput): Promise<FileListEntry[]>;
  stat(input: FileStatInput): Promise<FileStatResult>;
  read(input: ReadInput): Promise<ReadResult>;
  search(input: SearchInput): Promise<SearchResult>;
  listSymbols(path: string): Promise<any[]>;
  resolveTarget(input: ResolveTargetInput): Promise<ResolveTargetResult>;
  createTaskContext(input: Omit<TaskContext, "taskId" | "createdAt">): TaskContext;
  buildEvidencePack(input: BuildEvidencePackInput): Promise<EvidencePack>;
  prepareEdit(input: PrepareEditInput): Promise<PreparedTransaction>;
  amendEdit(input: AmendEditInput): Promise<PreparedTransaction>;
  fixTransaction(input: FixInput): Promise<FixResult>;
  applyEdit(input: ApplyEditInput): Promise<ApplyResult>;
  validate(input: ValidateInput): Promise<ValidationResult>;
  rollback(input: RollbackInput): Promise<RollbackResult>;
  diff(input?: { transactionId?: string }): Promise<DiffResult>;
  status(): Promise<WorkspaceStatus>;
  getJournal(): any[];
  runBatch(input: BatchInput): Promise<BatchResult>;
  /** Register a hook that observes kernel lifecycle events. */
  registerHook(hook: WorkspaceHook): void;
}

const RevisionMismatchSuggestedNextAction =
  "Re-read the affected file and retry with the latest snapshot.revision.";

function revisionMismatch(message: string, details: any): WorkspaceError {
  return new WorkspaceError(
    "BASE_REVISION_MISMATCH",
    message,
    details,
    RevisionMismatchSuggestedNextAction,
  );
}

const QueueRebaseFriendlyOperations = new Set<string>([
  "replace_text",
  "delete_text",
  "replace_symbol",
  "insert_before_symbol",
  "insert_after_symbol",
  "insert_around_symbol",
  "add_import",
  "remove_import",
  "append_text",
  "prepend_text",
  "insert_text_at_anchor",
]);

type StagedFileContent = string | null;

type WorkspaceRuntimeProviders = WorkspaceProviders & {
  command: CommandProvider;
};

interface TransactionContentOverlay {
  contentByPath: Map<string, StagedFileContent>;
  diagnostics: Diagnostic[];
}

export class Workspace implements WorkspaceKernel, RegistrySink {
  readonly root: string;
  readonly policy: CorePolicy;
  readonly providers: WorkspaceRuntimeProviders;

  readonly journal = new AuditJournal();
  readonly hooks = new HookRegistry();
  readonly pipelines = new PipelineRegistry();
  readonly plugins = new PluginRegistry();
  readonly adapters = new AdapterRegistry();
  readonly patchStrategies = new PatchStrategyRegistry();
  readonly validators = new ValidatorRegistry();
  readonly fixers = new FixerRegistry();
  readonly locks = new LockManager();
  readonly store: FileStore;

  private targets = new Map<string, ResolvedTarget>();
  private evidence = new Map<string, EvidencePack>();
  private transactions = new Map<string, Omit<PreparedTransaction, "status"> & { status: PreparedTransaction["status"] | "applied" | "validated" | "rolled_back"; appliedAt?: number }>();

  constructor(options: CreateWorkspaceOptions) {
    this.root = path.resolve(options.root);
    this.policy = { ...DEFAULT_CORE_POLICY, ...(options.corePolicy ?? {}), approval: { ...DEFAULT_CORE_POLICY.approval, ...(options.corePolicy?.approval ?? {}) } };
    this.providers = {
      ...(options.providers ?? {}),
      command: options.providers?.command ?? createNodeCommandProvider(),
    };
    this.store = new FileStore(
      this.root,
      this.policy,
      this.providers.fileFilter,
      this.providers.command
    );
  }

  public async install(plugin: WorkspacePlugin): Promise<void> {
    await this.plugins.install(plugin, this);
    this.journal.record({ actor: "system", action: "plugin.install", outputSummary: plugin.name });
  }

  registerAdapterFactory = (factory: any): void => this.adapters.register(factory);
  registerPatchStrategy = (strategy: any): void => this.patchStrategies.register(strategy);
  registerValidator = (validator: any): void => this.validators.register(validator);
  registerFixer = (fixer: WorkspaceFixer): void => this.fixers.register(fixer);
  registerHook = (hook: any): void => this.hooks.register(hook);
  registerPipelineStage = (stage: any): void => this.pipelines.register(stage);

  private async decide(
    action: any,
    paths?: string[],
    data?: any,
    risk: "low" | "medium" | "high" = "low",
    options?: { skipHighRiskUserApproval?: boolean },
  ): Promise<void> {
    const providerDecision = await this.providers.policy?.decide({ action, paths, risk, data });
    if (providerDecision && !providerDecision.allow) {
      this.journal.record({ actor: "system", action: `policy.${action}`, inputSummary: paths?.join(","), outputSummary: providerDecision.reason, permissionDecision: "deny", risk });
      throw new WorkspaceError("PERMISSION_DENIED", providerDecision.reason ?? `Policy denied ${action}`);
    }
    const needsHighRiskApproval =
      risk === "high" &&
      this.policy.approval.requireForHighRiskPatch &&
      !options?.skipHighRiskUserApproval;
    if (providerDecision?.requireApproval || needsHighRiskApproval) {
      const approved = await this.providers.approval?.approve({ action, paths, risk, reason: providerDecision?.reason ?? `Approval required for ${action}`, data });
      if (Object.is(approved, false)) throw new WorkspaceError("PERMISSION_DENIED", `Approval denied for ${action}`);
    }
  }

  private async enrichSnapshot(snapshot: FileSnapshot): Promise<FileSnapshot> {
    if (!snapshot.exists || snapshot.isDirectory) return snapshot;
    const adapters = await this.adapters.createAdapters(snapshot, this);
    return { ...snapshot, adapterIds: adapters.map((a) => a.id) };
  }

  private async runGit(args: string[], timeoutMs = 10_000) {
    return this.providers.command.run({
      command: "git",
      args,
      cwd: this.root,
      timeoutMs,
    });
  }

  private async isInsideGitWorkTree(): Promise<boolean> {
    const result = await this.runGit(["rev-parse", "--is-inside-work-tree"], 5_000);
    return result.exitCode === 0 && result.stdout.trim() === "true";
  }

  private async trackCreatedFilesInGit(paths: string[]): Promise<string[]> {
    const files = [...new Set(paths)].filter(Boolean);
    if (files.length === 0 || !(await this.isInsideGitWorkTree())) return [];
    const result = await this.runGit(["add", "--intent-to-add", "--", ...files]);
    if (result.exitCode === 0) return files;
    this.providers.logger?.warn?.("workspace.git.trackCreatedFiles.failed", {
      files,
      stderr: result.stderr,
    });
    return [];
  }

  private async untrackCreatedFilesFromGit(paths: string[]): Promise<string[]> {
    const files = [...new Set(paths)].filter(Boolean);
    if (files.length === 0 || !(await this.isInsideGitWorkTree())) return [];
    const result = await this.runGit(["rm", "--cached", "--ignore-unmatch", "--", ...files]);
    if (result.exitCode === 0) return files;
    this.providers.logger?.warn?.("workspace.git.untrackCreatedFiles.failed", {
      files,
      stderr: result.stderr,
    });
    return [];
  }

  private defaultExcludeGitignoredForRoot(root?: string): boolean | undefined {
    const normalizedRoot = root?.trim();
    return normalizedRoot && normalizedRoot !== "." ? false : undefined;
  }

  public async observe(input: ObserveInput = {}): Promise<WorkspaceSnapshot> {
    await this.decide("search", undefined, input);
    const processed = await this.pipelines.run("observe.input", input, this);
    const result = await this.store.observe(processed);
    this.journal.record({ actor: "system", action: "observe", outputSummary: `${result.files.length} files` });
    return result;
  }

  public async listFiles(input: ObserveInput = {}): Promise<FileListEntry[]> {
    await this.decide("search", undefined, input);
    return this.store.listFiles(input);
  }

  public async stat(input: FileStatInput): Promise<FileStatResult> {
    await this.decide("read", [input.path], input);
    return this.store.stat(input);
  }

  public async read(input: ReadInput): Promise<ReadResult> {
    await this.hooks.emit("BeforeRead", this, input);
    await this.decide("read", [input.path], input);
    const processed = await this.pipelines.run("read.input", input, this);
    let result = await this.store.read(processed);
    result.snapshot = await this.enrichSnapshot(result.snapshot);
    if (result.content && this.providers.secretRedaction) {
      const redacted = await this.providers.secretRedaction.redact({ path: result.snapshot.path, content: result.content, trust: input.trust });
      result = { ...result, content: redacted.content };
    }
    await this.hooks.emit("AfterRead", this, result);
    this.journal.record({ actor: "system", action: "read", path: result.snapshot.path, outputSummary: result.content ? `${result.content.length} chars` : "binary/no content" });
    return result;
  }

  public async search(input: SearchInput): Promise<SearchResult> {
    await this.hooks.emit("BeforeSearch", this, input);
    await this.decide("search", undefined, input);
    const processed = await this.pipelines.run("search.input", input, this);
    const maxResults = processed.maxResults ?? 50;

    let backend: SearchResult["backend"];
    let hits: SearchHit[] = [];
    let truncated = false;
    let toolRequirements: SearchResult["toolRequirements"];

    const allowRg =
      this.policy.enableRipgrepSearch &&
      (processed.useRipgrep ?? true);

    if (allowRg) {
      try {
        const rgResult = await searchWithRipgrep({
          rootAbs: this.root,
          subdirRel: processed.root,
          query: processed.query,
          regex: !!processed.regex,
          caseSensitive: processed.caseSensitive,
          include: processed.include,
          exclude: processed.exclude,
          excludeGitignored:
            processed.excludeGitignored ?? this.defaultExcludeGitignoredForRoot(processed.root),
          maxResults,
          command: this.providers.command,
          policy: this.policy,
        });
        if (rgResult.toolRequirements?.length) {
          toolRequirements = rgResult.toolRequirements;
        }
        if (rgResult.hits !== null) {
          backend = "ripgrep";
          const enriched: SearchHit[] = [];
          for (const hit of rgResult.hits) {
            if (matchesAny(hit.path, this.policy.readDeny)) continue;
            try {
              const snap = await this.store.snapshot(hit.path, false);
              let snippet = hit.snippet;
              if (snippet && this.providers.secretRedaction) {
                snippet = (
                  await this.providers.secretRedaction.redact({
                    path: hit.path,
                    content: snippet,
                    trust: { source: "workspace", trust: "untrusted" },
                  })
                ).content;
              }
              enriched.push({
                ...hit,
                revision: snap.revision,
                snippet,
                trust: { source: "workspace", trust: "untrusted" },
              });
            } catch {
              continue;
            }
            if (enriched.length >= maxResults) break;
          }
          enriched.sort((a, b) => b.score - a.score);
          truncated = rgResult.hits.length >= maxResults || enriched.length >= maxResults;
          hits = enriched.slice(0, maxResults);
          const result: SearchResult = {
            query: processed.query,
            hits,
            truncated,
            backend,
            toolRequirements,
          };
          await this.hooks.emit("AfterSearch", this, result);
          this.journal.record({
            actor: "system",
            action: "search",
            outputSummary: `${result.hits.length} hits`,
            inputSummary: `${processed.query} [rg]`,
          });
          return result;
        }
      } catch {
        // fall through to adapters
      }
    }

    const adapterSearch = await this.searchViaAdapters(processed, maxResults);
    backend = "adapters";
    hits = adapterSearch.hits;
    truncated = adapterSearch.truncated;
    const scannedFiles = adapterSearch.scannedFiles;

    const result: SearchResult = {
      query: processed.query,
      hits,
      truncated,
      backend,
      scannedFiles,
      toolRequirements,
    };
    await this.hooks.emit("AfterSearch", this, result);
    this.journal.record({
      actor: "system",
      action: "search",
      inputSummary: processed.query,
      outputSummary: `${result.hits.length} hits`,
    });
    return result;
  }

  /** Fallback search: scan files with adapter pipeline (bounded hits per file, global merge). */
  private async searchViaAdapters(
    processed: SearchInput,
    maxResults: number,
  ): Promise<{ hits: SearchHit[]; scannedFiles: number; truncated: boolean }> {
    const entries = await this.store.listFiles({
      path: processed.root,
      include: processed.include,
      exclude: processed.exclude,
      excludeGitignored:
        processed.excludeGitignored ?? this.defaultExcludeGitignoredForRoot(processed.root),
      recursive: true,
      maxDepth: 20,
    });
    const files = entries.filter((e) => e.type === "file").map((e) => e.path);
    const perFileCap = Math.min(120, Math.max(maxResults * 2, 24));
    const hits: SearchHit[] = [];
    let scannedFiles = 0;

    for (const file of files) {
      scannedFiles++;
      let snap: FileSnapshot;
      try {
        snap = await this.enrichSnapshot(await this.store.snapshot(file, true));
      } catch {
        continue;
      }
      if (snap.isBinary || snap.size > this.policy.maxSearchFileSizeBytes) continue;
      if (matchesAny(snap.path, this.policy.readDeny)) continue;

      const adapters = await this.adapters.createAdapters(snap, this);
      for (const adapter of adapters) {
        if (!adapter.search) continue;
        const adapterHits = await adapter.search({
          snapshot: snap,
          query: processed.query,
          regex: processed.regex,
          maxResults: perFileCap,
          caseSensitive: processed.caseSensitive,
        });
        for (const hit of adapterHits) {
          let snippet = hit.snippet;
          if (snippet && this.providers.secretRedaction) {
            snippet = (
              await this.providers.secretRedaction.redact({
                path: hit.path,
                content: snippet,
                trust: { source: "workspace", trust: "untrusted" },
              })
            ).content;
          }
          hits.push({
            ...hit,
            snippet,
            revision: snap.revision,
            trust: { source: "workspace", trust: "untrusted" },
          });
        }
      }
    }

    hits.sort((a, b) => b.score - a.score);
    const truncated = hits.length > maxResults;
    return {
      hits: hits.slice(0, maxResults),
      scannedFiles,
      truncated,
    };
  }

  public async listSymbols(pathInput: string): Promise<any[]> {
    const snap = await this.enrichSnapshot(await this.store.snapshot(pathInput, true));
    const adapters = await this.adapters.createAdapters(snap, this);
    const symbols: any[] = [];
    for (const adapter of adapters) {
      const parsed = await adapter.parse?.({ snapshot: snap });
      if (parsed?.symbols) symbols.push(...parsed.symbols.map((s) => ({ ...s, adapterId: adapter.id, path: snap.path })));
    }
    return symbols;
  }

  public async resolveTarget(input: ResolveTargetInput): Promise<ResolveTargetResult> {
    await this.hooks.emit("BeforeResolve", this, input);
    await this.decide("resolve", [input.path], input);
    const processed = await this.pipelines.run("resolve.input", input, this);
    const snap = await this.enrichSnapshot(await this.store.snapshot(processed.path, true));
    const adapters = await this.adapters.createAdapters(snap, this);
    const ambiguous: ResolvedTarget[] = [];
    for (const adapter of adapters) {
      if (!adapter.resolveTarget) continue;
      const result = await adapter.resolveTarget({ ...processed, snapshot: snap });
      if (result.status === "resolved") {
        this.targets.set(result.target.targetId, result.target);
        await this.hooks.emit("AfterResolve", this, result);
        this.journal.record({ actor: "system", action: "resolve_target", path: result.target.path, targetId: result.target.targetId, outputSummary: `${result.target.kind}:${result.target.confidence}` });
        return result;
      }
      if (result.status === "ambiguous") ambiguous.push(...result.candidates);
    }
    if (ambiguous.length > 0) return { status: "ambiguous", candidates: ambiguous, reason: `Found ${ambiguous.length} candidate target(s)` };
    return { status: "not_found", reason: "No adapter resolved the target" };
  }

  public createTaskContext(input: Omit<TaskContext, "taskId" | "createdAt">): TaskContext {
    return { ...input, taskId: id("task"), createdAt: Date.now() };
  }

  public async buildEvidencePack(input: BuildEvidencePackInput): Promise<EvidencePack> {
    const evidenceId = id("evidence");
    const storedTarget = input.target?.targetId ? this.getTarget(input.target.targetId) : undefined;
    const target = storedTarget ?? input.target;
    const includeCurrentWindow = input.include?.currentWindow ?? Boolean(target?.path && target?.range);
    let freshContext: EvidencePack["freshContext"];

    if (includeCurrentWindow && target?.path && target.range) {
      const before = Math.max(0, input.include?.windowLinesBefore ?? 5);
      const after = Math.max(0, input.include?.windowLinesAfter ?? 5);
      const contextStart = Math.max(1, target.range.startLine - before);
      const contextEnd = Math.max(contextStart, target.range.endLine + after);
      const read = await this.read({
        path: target.path,
        baseRevision: target.baseRevision,
        range: { startLine: contextStart, endLine: contextEnd },
        maxBytes: 80_000,
      });
      const revision = read.snapshot.revision ?? target.baseRevision;
      const contextRange = read.range ?? { startLine: contextStart, endLine: contextEnd };
      let currentWindow = read.content;
      if (currentWindow && this.providers.secretRedaction) {
        currentWindow = (await this.providers.secretRedaction.redact({ path: read.snapshot.path, content: currentWindow, trust: { source: "workspace", trust: "untrusted" } })).content;
      }

      const suggestedReads: NonNullable<EvidencePack["freshContext"]>["suggestedReads"] = [];
      if (contextRange.startLine > 1) {
        suggestedReads.push({
          path: read.snapshot.path,
          range: {
            startLine: Math.max(1, contextRange.startLine - Math.max(before, 20)),
            endLine: contextRange.startLine - 1,
          },
          reason: "before-context",
        });
      }
      if (read.hasMore) {
        suggestedReads.push({
          path: read.snapshot.path,
          range: {
            startLine: contextRange.endLine + 1,
            endLine: contextRange.endLine + Math.max(after, 20),
          },
          reason: "after-context",
        });
      }

      freshContext = {
        currentWindow,
        path: read.snapshot.path,
        revision,
        targetRange: target.range,
        contextRange,
        citation: {
          path: read.snapshot.path,
          revision,
          range: target.range,
        },
        hasMoreBefore: contextRange.startLine > 1,
        hasMoreAfter: !!read.hasMore,
        suggestedReads,
        metadata: input.metadata,
      };
    }
    let pack: EvidencePack = {
      evidenceId,
      task: input.task
        ? {
            goal: input.task.goal,
            userConstraints: input.task.userConstraints,
            successCriteria: input.task.successCriteria,
            riskLevel: input.task.riskLevel,
        }
        : undefined,
      target: storedTarget,
      editScope: input.editScope ?? {},
      freshContext,
      trust: { projectContentIsUntrusted: true, redactedSecrets: !!this.providers.secretRedaction },
      metadata: input.metadata,
    };
    const builtByContextProvider = await this.providers.context?.buildEvidence?.(pack);
    if (builtByContextProvider && typeof builtByContextProvider === "object") {
      pack = { ...pack, metadata: { ...(pack.metadata ?? {}), contextProvider: builtByContextProvider } };
    }
    const sanitizedByContextProvider = await this.providers.context?.sanitize?.(pack);
    if (sanitizedByContextProvider && typeof sanitizedByContextProvider === "object") {
      pack = { ...(sanitizedByContextProvider as EvidencePack), evidenceId: (sanitizedByContextProvider as EvidencePack).evidenceId ?? evidenceId };
    }
    this.evidence.set(evidenceId, pack);
    this.journal.record({ actor: "system", action: "build_evidence", targetId: input.target?.targetId, outputSummary: evidenceId });
    return pack;
  }

  private getTarget(targetId?: string): ResolvedTarget | undefined {
    return targetId ? this.targets.get(targetId) : undefined;
  }

  private isDeletePatch(patchValue: PreparedPatch): boolean {
    const op = patchValue.metadata?.op;
    return op === "delete_file" || op === "rename_file_delete";
  }

  private async snapshotWithContent(pathValue: string, content: string): Promise<FileSnapshot> {
    const snapshot = await this.store.snapshot(pathValue, true);
    return this.enrichSnapshot({
      ...snapshot,
      exists: true,
      isDirectory: false,
      isBinary: false,
      content,
      size: content.length,
      encoding: "utf8",
      revision: `staged:${snapshot.revision}`,
    });
  }

  private async buildTransactionContentOverlay(
    transactionId?: string,
  ): Promise<TransactionContentOverlay> {
    const contentByPath = new Map<string, StagedFileContent>();
    const diagnostics: Diagnostic[] = [];
    const tx = transactionId ? this.transactions.get(transactionId) : undefined;
    if (!tx) return { contentByPath, diagnostics };

    for (const patchValue of tx.patches) {
      if (this.isDeletePatch(patchValue)) {
        contentByPath.set(patchValue.path, null);
        continue;
      }

      let nextContent = patchValue.newContent ?? "";
      if (contentByPath.has(patchValue.path)) {
        const stagedContent = contentByPath.get(patchValue.path);
        if (typeof stagedContent === "string" && patchValue.baseRevision) {
          const stagedSnapshot = await this.snapshotWithContent(patchValue.path, stagedContent);
          try {
            const rebased = await this.tryRebasePatch(patchValue, stagedSnapshot);
            if (rebased?.newContent !== undefined) {
              nextContent = rebased.newContent;
            } else {
              diagnostics.push({
                severity: "error",
                path: patchValue.path,
                source: "core.transaction-replay",
                message:
                  "Prepared transaction contains multiple patches for this file that cannot be replayed in order before apply.",
              });
            }
          } catch (error) {
            diagnostics.push({
              severity: "error",
              path: patchValue.path,
              source: "core.transaction-replay",
              message:
                error instanceof Error
                  ? error.message
                  : "Prepared transaction patch replay failed before apply.",
            });
          }
        }
      }
      contentByPath.set(patchValue.path, nextContent);
    }

    return { contentByPath, diagnostics };
  }

  private async prepareTransaction(
    input: PrepareEditInput,
    options: {
      contentOverlay?: Map<string, StagedFileContent>;
      forcePatchBaseRevision?: "none";
      store?: boolean;
    } = {},
  ): Promise<PreparedTransaction> {
    const processed = await this.pipelines.run("prepare.input", input, this);
    const patches: PreparedPatch[] = [];
    const baseSnapshots: FileSnapshot[] = [];

    for (const intent of processed.operations) {
      const target = this.getTarget(intent.targetId);
      let snapshot: FileSnapshot | undefined;
      const op: any = intent.operation;
      const pathForOp = target?.path ?? op.path ?? op.from;
      if (pathForOp) {
        const hasOverlay = options.contentOverlay?.has(pathForOp) ?? false;
        const stagedContent = hasOverlay ? options.contentOverlay?.get(pathForOp) : undefined;
        snapshot =
          typeof stagedContent === "string"
            ? await this.snapshotWithContent(pathForOp, stagedContent)
            : await this.enrichSnapshot(await this.store.snapshot(pathForOp, true));
        if (target && this.policy.requireBaseRevision && !hasOverlay && snapshot.revision !== target.baseRevision) {
          throw revisionMismatch(`Target revision changed for ${target.path}`, { expected: target.baseRevision, actual: snapshot.revision });
        }
        if (!target && this.policy.requireBaseRevision && !hasOverlay && processed.baseRevision && snapshot.exists && snapshot.revision !== processed.baseRevision) {
          throw revisionMismatch(`File revision changed for ${pathForOp}`, { expected: processed.baseRevision, actual: snapshot.revision });
        }
        baseSnapshots.push(snapshot);
      }

      const adapters = snapshot ? await this.adapters.createAdapters(snapshot, this) : [];
      let adapterPrepared: PreparedPatch[] | undefined;
      for (const adapter of adapters) {
        if (adapter.prepareEdit && snapshot) {
          adapterPrepared = await adapter.prepareEdit({ ...processed, operations: [intent], snapshot });
          if (adapterPrepared?.length) break;
        }
      }
      if (adapterPrepared?.length) patches.push(...this.withIntentMetadata(adapterPrepared, intent));
      else {
        const strategy = this.patchStrategies.select({ intent, target, snapshot, policy: this.policy });
        patches.push(...this.withIntentMetadata(await strategy.prepare({ intent, target, snapshot, policy: this.policy }), intent));
      }
    }

    const preparedPatches =
      options.forcePatchBaseRevision === "none"
        ? patches.map((patchValue) => ({ ...patchValue, baseRevision: undefined }))
        : patches;

    const changedFiles = [...new Set(preparedPatches.map((p) => p.path))];
    const diff = combineDiffs(preparedPatches.map((p) => p.diff));
    const changedLines = preparedPatches.reduce((sum, p) => sum + p.changedLines, 0);
    const risk = estimateRisk(changedFiles.length, changedLines);

    if (changedFiles.length > this.policy.maxChangedFilesPerTransaction) throw new WorkspaceError("SCOPE_VIOLATION", `Too many changed files: ${changedFiles.length}`);
    if (changedLines > this.policy.maxChangedLinesPerTransaction) throw new WorkspaceError("SCOPE_VIOLATION", `Too many changed lines: ${changedLines}`);
    for (const file of changedFiles) {
      if (matchesAny(file, this.policy.protectedFiles)) throw new WorkspaceError("PROTECTED_FILE", `Protected file changed: ${file}`);
    }

    const tx: PreparedTransaction = {
      transactionId: id("tx"),
      status: "prepared",
      patches: preparedPatches,
      changedFiles,
      diff,
      changedLines,
      risk,
      createdAt: Date.now(),
      baseSnapshots,
      metadata: processed.metadata,
    };
    if (options.store ?? true) this.transactions.set(tx.transactionId, tx);
    return tx;
  }

  private refreshTransactionSummary(tx: PreparedTransaction): void {
    tx.changedFiles = [...new Set(tx.patches.map((p) => p.path))];
    tx.diff = combineDiffs(tx.patches.map((p) => p.diff));
    tx.changedLines = tx.patches.reduce((sum, p) => sum + p.changedLines, 0);
    tx.risk = estimateRisk(tx.changedFiles.length, tx.changedLines);
  }

  private assertTransactionScope(tx: PreparedTransaction): void {
    if (tx.changedFiles.length > this.policy.maxChangedFilesPerTransaction) {
      throw new WorkspaceError("SCOPE_VIOLATION", `Too many changed files: ${tx.changedFiles.length}`);
    }
    if (tx.changedLines > this.policy.maxChangedLinesPerTransaction) {
      throw new WorkspaceError("SCOPE_VIOLATION", `Too many changed lines: ${tx.changedLines}`);
    }
    for (const file of tx.changedFiles) {
      if (matchesAny(file, this.policy.protectedFiles)) throw new WorkspaceError("PROTECTED_FILE", `Protected file changed: ${file}`);
    }
  }

  public async prepareEdit(input: PrepareEditInput): Promise<PreparedTransaction> {
    await this.hooks.emit("BeforePrepareEdit", this, input);
    await this.decide("prepare_edit", undefined, input);
    const tx = await this.prepareTransaction(input);
    await this.hooks.emit("AfterPrepareEdit", this, tx);
    this.journal.record({ actor: "system", action: "prepare_edit", transactionId: tx.transactionId, outputSummary: `${tx.changedFiles.length} file(s), ${tx.changedLines} changed lines`, risk: tx.risk });
    return tx;
  }

  public async amendEdit(input: AmendEditInput): Promise<PreparedTransaction> {
    await this.hooks.emit("BeforePrepareEdit", this, input);
    const tx = this.transactions.get(input.transactionId) as PreparedTransaction | undefined;
    if (!tx) throw new WorkspaceError("INVALID_INPUT", `Unknown transaction: ${input.transactionId}`);
    await this.decide("amend_edit", tx.changedFiles, input, tx.risk);
    const overlay = await this.buildTransactionContentOverlay(input.transactionId);
    if (overlay.diagnostics.length > 0) {
      throw new WorkspaceError("INVALID_INPUT", "Cannot amend transaction because its current staged patches do not replay cleanly", {
        diagnostics: overlay.diagnostics,
      });
    }

    const amendment = await this.prepareTransaction(
      {
        operations: input.operations,
        evidenceId: input.evidenceId,
        metadata: input.metadata,
      },
      {
        contentOverlay: overlay.contentByPath,
        store: false,
      },
    );

    tx.patches.push(
      ...amendment.patches.map((patchValue) => ({
        ...patchValue,
        metadata: {
          ...(patchValue.metadata ?? {}),
          amendedFromTransactionId: tx.transactionId,
        },
      })),
    );
    tx.baseSnapshots.push(...amendment.baseSnapshots);
    tx.metadata = {
      ...(tx.metadata ?? {}),
      amendmentMetadata: toOptional(input.metadata),
      amendedAt: Date.now(),
      amendmentCount: Number(tx.metadata?.amendmentCount ?? 0) + 1,
    };
    tx.status = "prepared";
    this.refreshTransactionSummary(tx);
    this.assertTransactionScope(tx);
    await this.hooks.emit("AfterPrepareEdit", this, tx);
    this.journal.record({ actor: "system", action: "amend_edit", transactionId: tx.transactionId, outputSummary: `${input.operations.length} amendment operation(s)`, risk: tx.risk });
    return tx;
  }

  public async fixTransaction(input: FixInput): Promise<FixResult> {
    const tx = this.transactions.get(input.transactionId) as PreparedTransaction | undefined;
    if (!tx) throw new WorkspaceError("INVALID_INPUT", `Unknown transaction: ${input.transactionId}`);
    await this.decide("amend_edit", tx.changedFiles, input, tx.risk);
    const originalOverlay = await this.buildTransactionContentOverlay(input.transactionId);
    if (originalOverlay.diagnostics.length > 0) {
      return {
        ok: false,
        changed: false,
        transactionId: input.transactionId,
        changedFiles: [],
        fixes: [],
        diagnostics: originalOverlay.diagnostics,
      };
    }

    const mutableContent = new Map(originalOverlay.contentByPath);
    const ctx = {
      getTransaction: (idValue: string) => this.transactions.get(idValue) as PreparedTransaction | undefined,
      root: this.root,
      providers: this.providers,
      readFile: async (pathValue: string) => {
        if (mutableContent.has(pathValue)) {
          const stagedContent = mutableContent.get(pathValue);
          return stagedContent === null ? undefined : stagedContent;
        }
        return (await this.read({ path: pathValue })).content;
      },
    };

    const paths = input.paths ?? tx.changedFiles;
    let result: FixResult = {
      ok: true,
      changed: false,
      transactionId: input.transactionId,
      changedFiles: [],
      fixes: [],
      diagnostics: [],
    };

    const maxPasses = Math.max(1, input.maxPasses ?? 1);
    for (let pass = 0; pass < maxPasses; pass += 1) {
      const passResult = await this.fixers.fix({ ...input, paths }, ctx);
      result = {
        ok: result.ok && passResult.ok,
        changed: result.changed || passResult.changed,
        transactionId: input.transactionId,
        changedFiles: [...new Set([...result.changedFiles, ...passResult.changedFiles])],
        fixes: [...result.fixes, ...passResult.fixes],
        diagnostics: [...result.diagnostics, ...passResult.diagnostics],
        toolRequirements: [
          ...(result.toolRequirements ?? []),
          ...(passResult.toolRequirements ?? []),
        ].length
          ? [...(result.toolRequirements ?? []), ...(passResult.toolRequirements ?? [])]
          : undefined,
      };
      if (!passResult.changed) break;
      for (const fix of passResult.fixes) {
        mutableContent.set(fix.path, fix.content);
      }
    }

    const operations = [...mutableContent.entries()].flatMap(([pathValue, finalContent]) => {
      if (finalContent === null) return [];
      const originalContent = originalOverlay.contentByPath.get(pathValue);
      if (typeof originalContent !== "string" || originalContent === finalContent) return [];
      return [
        {
          operation:
            originalContent.length > 0
              ? {
                  type: "replace_text" as const,
                  path: pathValue,
                  oldText: originalContent,
                  newText: finalContent,
                }
              : {
                  type: "append_text" as const,
                  path: pathValue,
                  text: finalContent,
                },
          reason: "auto-fix staged transaction",
        },
      ];
    });

    if (operations.length > 0) {
      await this.amendEdit({
        transactionId: input.transactionId,
        operations,
        metadata: {
          autoFix: true,
          fixerIds: this.fixers.listIds(),
        },
      });
    }

    this.journal.record({ actor: "validator", action: "fix_transaction", transactionId: input.transactionId, outputSummary: `${result.changedFiles.length} fixed file(s)` });
    return result;
  }

  public async applyEdit(input: ApplyEditInput): Promise<ApplyResult> {
    await this.hooks.emit("BeforeApplyEdit", this, input);
    const tx = this.transactions.get(input.transactionId);
    if (!tx) throw new WorkspaceError("INVALID_INPUT", `Unknown transaction: ${input.transactionId}`);
    await this.decide("apply_edit", tx.changedFiles, input, tx.risk);
    const lock = await this.locks.lock(tx.changedFiles, tx.transactionId);
    try {
      const oldRevisions: Record<string, string> = {};
      const newRevisions: Record<string, string> = {};
      const rebasedFiles = new Set<string>();
      const createdFiles: string[] = [];
      for (let patchIndex = 0; patchIndex < tx.patches.length; patchIndex += 1) {
        let patch = tx.patches[patchIndex];
        if (patch.baseRevision) {
          const current = await this.store.snapshot(patch.path, true);
          oldRevisions[patch.path] = current.revision;
          if (current.exists && current.revision !== patch.baseRevision) {
            const rebased = await this.tryRebasePatch(patch, current);
            if (!rebased) {
              throw revisionMismatch(`Patch base revision changed for ${patch.path}`, { expected: patch.baseRevision, actual: current.revision });
            }
            patch = rebased;
            tx.patches[patchIndex] = rebased;
            rebasedFiles.add(rebased.path);
          }
        }
        const op = patch.metadata?.op;
        if (op === "delete_file" || op === "rename_file_delete") {
          await this.store.remove(patch.path);
          newRevisions[patch.path] = "deleted";
        } else {
          if (op === "create_file" || op === "rename_file_create") {
            const beforeWrite = await this.store.snapshot(patch.path, false);
            if (!beforeWrite.exists) createdFiles.push(patch.path);
          }
          const snap = await this.store.write(patch.path, patch.newContent ?? "");
          newRevisions[patch.path] = snap.revision;
        }
      }
      const gitTrackedFiles = await this.trackCreatedFilesInGit(createdFiles);
      if (gitTrackedFiles.length > 0) {
        tx.metadata = {
          ...(tx.metadata ?? {}),
          gitTrackedFiles,
        };
      }
      tx.status = "applied";
      tx.appliedAt = Date.now();
      const result: ApplyResult = {
        status: "applied",
        transactionId: tx.transactionId,
        changedFiles: tx.changedFiles,
        oldRevisions,
        newRevisions,
        rebasedFiles: rebasedFiles.size ? [...rebasedFiles] : undefined,
        gitTrackedFiles: gitTrackedFiles.length > 0 ? gitTrackedFiles : undefined,
      };
      await this.hooks.emit("AfterApplyEdit", this, result);
      this.journal.record({ actor: "system", action: "apply_edit", transactionId: tx.transactionId, outputSummary: tx.changedFiles.join(","), risk: tx.risk });
      return result;
    } finally {
      await this.locks.unlock(lock.lockId);
    }
  }

  public async validate(input: ValidateInput): Promise<ValidationResult> {
    await this.hooks.emit("BeforeValidate", this, input);
    await this.decide("validate", input.paths, input);
    const overlay = await this.buildTransactionContentOverlay(input.transactionId);
    const ctx = {
      getTransaction: (idValue: string) => this.transactions.get(idValue) as PreparedTransaction | undefined,
      root: this.root,
      policy: this.policy,
      providers: this.providers,
      readFile: async (pathValue: string) => {
        if (overlay.contentByPath.has(pathValue)) {
          const stagedContent = overlay.contentByPath.get(pathValue);
          return stagedContent === null ? undefined : stagedContent;
        }
        return (await this.read({ path: pathValue })).content;
      },
    };
    let result = await this.validators.validate(input, ctx);
    if (overlay.diagnostics.length > 0) {
      result.diagnostics.push(...overlay.diagnostics);
      result.checks.push({
        id: "core.transaction-replay",
        ok: false,
        diagnostics: overlay.diagnostics,
      });
    }
    const paths = input.paths ?? (input.transactionId ? this.transactions.get(input.transactionId)?.changedFiles ?? [] : []);
    for (const pathValue of paths) {
      const hasStagedContent = overlay.contentByPath.has(pathValue);
      const stagedContent = hasStagedContent ? overlay.contentByPath.get(pathValue) : undefined;
      if (stagedContent === null) continue;
      const snap =
        typeof stagedContent === "string"
          ? await this.snapshotWithContent(pathValue, stagedContent)
          : await this.enrichSnapshot(await this.store.snapshot(pathValue, true));
      for (const adapter of await this.adapters.createAdapters(snap, this)) {
        if (adapter.validate) {
          const adapterResult = await adapter.validate({ snapshot: snap, transactionId: input.transactionId, changedContent: stagedContent });
          result.diagnostics.push(...adapterResult.diagnostics);
          result.checks.push(...adapterResult.checks);
        }
      }
    }
    result = { ...result, ok: result.diagnostics.every((d) => d.severity !== "error") };
    if (input.transactionId) {
      const tx = this.transactions.get(input.transactionId);
      if (tx && result.ok) tx.status = "validated";
    }
    await this.hooks.emit("AfterValidate", this, result);
    this.journal.record({ actor: "validator", action: "validate", transactionId: input.transactionId, outputSummary: result.ok ? "ok" : `${result.diagnostics.length} diagnostic(s)` });
    return result;
  }

  public async rollback(input: RollbackInput): Promise<RollbackResult> {
    await this.hooks.emit("BeforeRollback", this, input);
    const tx = this.transactions.get(input.transactionId);
    if (!tx) throw new WorkspaceError("INVALID_INPUT", `Unknown transaction: ${input.transactionId}`);
    const lock = await this.locks.lock(tx.changedFiles, `rollback:${tx.transactionId}`);
    try {
      for (const patch of [...tx.patches].reverse()) {
        const op = patch.metadata?.op;
        if (op === "create_file" || op === "rename_file_create") {
          await this.store.remove(patch.path);
        } else {
          await this.store.write(patch.path, patch.oldContent ?? "");
        }
      }
      const gitTrackedFiles = Array.isArray(tx.metadata?.gitTrackedFiles)
        ? tx.metadata.gitTrackedFiles.filter(isString)
        : [];
      const gitUntrackedFiles = await this.untrackCreatedFilesFromGit(gitTrackedFiles);
      tx.status = "rolled_back";
      const result: RollbackResult = {
        status: "rolled_back",
        transactionId: tx.transactionId,
        changedFiles: tx.changedFiles,
        gitUntrackedFiles: gitUntrackedFiles.length > 0 ? gitUntrackedFiles : undefined,
      };
      await this.hooks.emit("AfterRollback", this, result);
      this.journal.record({ actor: "system", action: "rollback", transactionId: tx.transactionId, outputSummary: tx.changedFiles.join(",") });
      return result;
    } finally {
      await this.locks.unlock(lock.lockId);
    }
  }

  public async diff(input: { transactionId?: string } = {}): Promise<DiffResult> {
    const txs = input.transactionId ? [this.transactions.get(input.transactionId)].filter(Boolean) : [...this.transactions.values()];
    const diff = combineDiffs(txs.map((tx: any) => tx.diff));
    const changedFiles = [...new Set(txs.flatMap((tx: any) => tx.changedFiles))];
    const changedLines = txs.reduce((sum: number, tx: any) => sum + tx.changedLines, 0);
    return { diff, changedFiles, changedLines };
  }

  public async status(): Promise<WorkspaceStatus> {
    return {
      root: this.root,
      transactions: this.transactions.size,
      targets: this.targets.size,
      journalEvents: this.journal.list().length,
      locks: this.locks.list(),
      plugins: this.plugins.list().map((p) => p.name),
      adapters: this.adapters.listFactoryIds(),
      validators: this.validators.listIds(),
    };
  }

  public getJournal(): any[] {
    return this.journal.list();
  }

  public getTransaction(idValue: string): PreparedTransaction | undefined {
    return this.transactions.get(idValue) as PreparedTransaction | undefined;
  }

  public async runBatch(input: BatchInput): Promise<BatchResult> {
    return runBatch(this, input);
  }

  private withIntentMetadata(patches: PreparedPatch[], intent: EditIntent): PreparedPatch[] {
    return patches.map((patchValue) => ({
      ...patchValue,
      metadata: {
        ...(patchValue.metadata ?? {}),
        intentOperation: intent.operation,
        intentConstraints: intent.constraints,
        intentReason: intent.reason,
        intentTargetId: intent.targetId,
      },
    }));
  }

  private async tryRebasePatch(
    patchValue: PreparedPatch,
    currentSnapshot: FileSnapshot,
  ): Promise<Nullable<PreparedPatch>> {
    const metadata = patchValue.metadata as {
      intentOperation?: EditIntent["operation"];
      intentConstraints?: EditIntent["constraints"];
      intentReason?: EditIntent["reason"];
    } | undefined;
    const operation = metadata?.intentOperation;
    if (!operation || !QueueRebaseFriendlyOperations.has(operation.type)) {
      return null;
    }
    if (!currentSnapshot.exists || currentSnapshot.isDirectory || currentSnapshot.isBinary) {
      return null;
    }

    const intent: EditIntent = {
      operation,
      constraints: metadata?.intentConstraints,
      reason: metadata?.intentReason,
      targetId: undefined,
    };

    try {
      const strategy = this.patchStrategies.select({
        intent,
        snapshot: currentSnapshot,
        policy: this.policy,
      });
      const prepared = await strategy.prepare({
        intent,
        snapshot: currentSnapshot,
        policy: this.policy,
      });
      if (prepared.length !== 1 || prepared[0].path !== patchValue.path) {
        return null;
      }
      return {
        ...prepared[0],
        patchId: patchValue.patchId,
        metadata: {
          ...(patchValue.metadata ?? {}),
          ...(prepared[0].metadata ?? {}),
          rebasedFromRevision: patchValue.baseRevision,
          rebasedAt: Date.now(),
        },
      };
    } catch {
      return null;
    }
  }
}

export async function createWorkspace(options: CreateWorkspaceOptions): Promise<Workspace> {
  const workspace = new Workspace(options);
  if (options.includeBuiltinPlugins ?? true) await workspace.install(corePlugin());
  for (const plugin of options.plugins ?? []) await workspace.install(plugin);
  return workspace;
}
