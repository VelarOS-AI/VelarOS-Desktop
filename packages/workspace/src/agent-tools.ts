import type { WorkspaceKernel } from "./core/workspace.js";
import type { ObserveInput, SearchInput, ReadInput } from "./types/io.js";

export interface AgentToolDefinition {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  execute(input: any): Promise<unknown>;
}

const schema = (properties: Record<string, unknown>, required: string[] = []) => ({
  type: "object",
  properties,
  required,
  additionalProperties: true,
});

async function executeRead(workspace: WorkspaceKernel, input: ReadInput & { paths?: string[] }) {
  if (Array.isArray(input.paths) && input.paths.length > 0) {
    const { paths, ...rest } = input;
    const files = await Promise.all(
      paths.map((path: string) => workspace.read({ ...rest, path })),
    );
    return { count: files.length, files };
  }
  return workspace.read(input);
}

export function createAgentTools(workspace: WorkspaceKernel): AgentToolDefinition[] {
  return [
    {
      name: "velaros_workspace_status",
      description: "Return workspace kernel status, installed plugins, validators, locks, targets, and transaction counts.",
      inputSchema: schema({}),
      execute: () => workspace.status(),
    },
    {
      name: "velaros_workspace_read",
      description:
        "Read file content from disk with snapshot.revision for stable edits. Use either path (single file) or paths (batch). Pass range.maxBytes/maxChars bounds.",
      inputSchema: schema({
        path: { type: "string", description: "Relative path when reading one file" },
        paths: { type: "array", items: { type: "string" }, description: "Batch paths (mutually exclusive with path)" },
        range: { type: "object" },
        baseRevision: { type: "string" },
        maxBytes: { type: "number" },
        trust: { type: "object" },
      }),
      execute: (input: ReadInput & { paths?: string[] }) => executeRead(workspace, input),
    },
    {
      name: "velaros_workspace_list_files",
      description: "List directory entries under the workspace root (observe-style listing).",
      inputSchema: schema({
        path: { type: "string" },
        include: { type: "array", items: { type: "string" } },
        exclude: { type: "array", items: { type: "string" } },
        maxFiles: { type: "number" },
        recursive: { type: "boolean" },
        maxDepth: { type: "number" },
      }),
      execute: (input: ObserveInput) => workspace.listFiles(input),
    },
    {
      name: "velaros_workspace_search",
      description:
        "Search workspace file contents; prefers ripgrep when command provider is available, otherwise scans with adapters.",
      inputSchema: schema(
        {
          query: { type: "string" },
          root: { type: "string" },
          include: { type: "array", items: { type: "string" } },
          exclude: { type: "array", items: { type: "string" } },
          maxResults: { type: "number" },
          regex: { type: "boolean" },
          caseSensitive: { type: "boolean" },
          useRipgrep: { type: "boolean" },
        },
        ["query"],
      ),
      execute: (input: SearchInput) => workspace.search(input),
    },
    {
      name: "velaros_workspace_symbols",
      description: "List symbols extracted by available adapters for a file.",
      inputSchema: schema({ path: { type: "string" } }, ["path"]),
      execute: (input: { path: string }) => workspace.listSymbols(input.path),
    },
    {
      name: "velaros_workspace_resolve_target",
      description: "Resolve a user/model target into a versioned targetId. Editing should use targetId rather than line numbers.",
      inputSchema: schema({ path: { type: "string" }, target: { type: "object" }, expectedMatches: { type: "number" } }, ["path"]),
      execute: (input) => workspace.resolveTarget(input),
    },
    {
      name: "velaros_workspace_build_evidence",
      description: "Build a compact versioned EvidencePack from a resolved target. Context systems may replace or enrich this externally.",
      inputSchema: schema({ task: { type: "object" }, target: { type: "object" }, include: { type: "object" }, editScope: { type: "object" } }),
      execute: (input) => workspace.buildEvidencePack(input),
    },
    {
      name: "velaros_workspace_prepare_edit",
      description: "Prepare an edit transaction and return a diff. Does not write files.",
      inputSchema: schema({ operations: { type: "array" }, evidenceId: { type: "string" }, baseRevision: { type: "string" } }, ["operations"]),
      execute: (input) => workspace.prepareEdit(input),
    },
    {
      name: "velaros_workspace_apply_edit",
      description: "Apply a prepared transaction after revision and lock checks.",
      inputSchema: schema({ transactionId: { type: "string" } }, ["transactionId"]),
      execute: (input) => workspace.applyEdit(input),
    },
    {
      name: "velaros_workspace_validate",
      description: "Validate a transaction or paths using registered validators and adapter validators.",
      inputSchema: schema({ transactionId: { type: "string" }, paths: { type: "array" }, postconditions: { type: "array" } }),
      execute: (input) => workspace.validate(input),
    },
    {
      name: "velaros_workspace_rollback",
      description: "Rollback an applied transaction using the transaction patch history.",
      inputSchema: schema({ transactionId: { type: "string" } }, ["transactionId"]),
      execute: (input) => workspace.rollback(input),
    },
    {
      name: "velaros_workspace_diff",
      description: "Return transaction diff information.",
      inputSchema: schema({ transactionId: { type: "string" } }),
      execute: (input) => workspace.diff(input),
    },
    {
      name: "velaros_workspace_run_batch",
      description: "Run a batch DAG of read/search/resolve/prepare/apply/validate tasks with bounded concurrency.",
      inputSchema: schema({ tasks: { type: "array" }, concurrency: { type: "number" }, atomic: { type: "boolean" } }, ["tasks"]),
      execute: (input) => workspace.runBatch(input),
    },
  ];
}
