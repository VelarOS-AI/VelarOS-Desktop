import type { WorkspaceKernel } from "./core/workspace.js";

export interface AgentToolDefinition {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  execute(input: any): Promise<unknown>;
}

const schema = (properties: Record<string, unknown>, required: string[] = []) => ({ type: "object", properties, required, additionalProperties: true });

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
      description: "Read a file or line window. Returns snapshot revision and optional redacted content.",
      inputSchema: schema({ path: { type: "string" }, range: { type: "object" }, baseRevision: { type: "string" } }, ["path"]),
      execute: (input) => workspace.read(input),
    },
    {
      name: "velaros_workspace_search",
      description: "Search workspace text/symbol adapters. This is read-only and safe for broad exploration.",
      inputSchema: schema({ query: { type: "string" }, regex: { type: "boolean" }, maxResults: { type: "number" } }, ["query"]),
      execute: (input) => workspace.search(input),
    },
    {
      name: "velaros_workspace_symbols",
      description: "List symbols extracted by available adapters for a file.",
      inputSchema: schema({ path: { type: "string" } }, ["path"]),
      execute: (input) => workspace.listSymbols(input.path),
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
      inputSchema: schema({ operations: { type: "array" }, evidenceId: { type: "string" } }, ["operations"]),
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
