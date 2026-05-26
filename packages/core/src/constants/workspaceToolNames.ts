/**
 * 工作区内核工具的稳定名字常量。
 *
 * 这些名字是工作区"查改分离"协议的协议性标识符：
 *  - sanitize 用 `read` 识别哪些 tool-result 需要做 stale 重写
 *  - 证据账本（`ContextEvidenceLedger`）按 `read` / `applyEdit` 等区分证据 kind
 *  - 会话内 revision 跟踪、动态上下文取回都按这些名字做模式匹配
 *
 * 必须跟 `@velaros/workspace` 的 `createAgentTools()` 工具名一字不差。
 * 凡是"按工具名做行为判断"的代码请从这里
 * 引入常量，不要再写裸字符串字面量——以前 sanitize 里硬编码的 `'velaros_workspace_read'`
 * 在工具更名时会静默失效，这种约定式字符串依赖正是要消除的隐患。
 */
export const WorkspaceKernelToolNames = {
  status: 'velaros_workspace_status',
  read: 'velaros_workspace_read',
  stat: 'velaros_workspace_file_stat',
  search: 'velaros_workspace_search',
  listFiles: 'velaros_workspace_list_files',
  symbols: 'velaros_workspace_symbols',
  resolveTarget: 'velaros_workspace_resolve_target',
  buildEvidence: 'velaros_workspace_build_evidence',
  diff: 'velaros_workspace_diff',
  prepareEdit: 'velaros_workspace_prepare_edit',
  amendEdit: 'velaros_workspace_amend_edit',
  commitEdit: 'velaros_workspace_commit_edit',
  applyEdit: 'velaros_workspace_apply_edit',
  validate: 'velaros_workspace_validate',
  rollback: 'velaros_workspace_rollback',
  runBatch: 'velaros_workspace_run_batch',
} as const

/** 工作区内核工具的精确名字字面量联合。 */
export type WorkspaceKernelToolName =
  (typeof WorkspaceKernelToolNames)[keyof typeof WorkspaceKernelToolNames]

/**
 * 工作区"查"侧工具名（不会写盘）。
 *
 * 设计意图：把 search / list / inspect 这类工具结果纳入"工作区发现证据"——它们本身没有
 * revision，但模型在长对话里可能依赖这些发现的结果定位文件，需要让上下文系统知道
 * 它们也属于"工作区相关的产物"，从而被检索索引和上下文压缩感知到。
 *
 * 当前状态（2026-05 审计）：常量已稳定，但 `ContextEvidenceLedger.extractToolEvidence`
 * 还没有为发现类工具产证据；本常量预留给后续把它们接进证据账本时使用，避免到时
 * 又一次散落字面量。如果短期内确定不引入这套证据，可以删掉本常量、由调用方就地
 * 引用 `WorkspaceKernelToolNames.search` 等具体名字——不要让它沉淀成「定义了但
 * 谁都不用」的死字典。
 */
export const WorkspaceDiscoveryToolNames: readonly WorkspaceKernelToolName[] = [
  WorkspaceKernelToolNames.search,
  WorkspaceKernelToolNames.stat,
  WorkspaceKernelToolNames.listFiles,
  WorkspaceKernelToolNames.symbols,
  WorkspaceKernelToolNames.resolveTarget,
  WorkspaceKernelToolNames.buildEvidence,
  WorkspaceKernelToolNames.diff,
  WorkspaceKernelToolNames.status,
] as const

/** 工作区"改"侧工具名（会推进 revision、触发 cooldown）。 */
export const WorkspaceMutationToolNames: readonly WorkspaceKernelToolName[] = [
  WorkspaceKernelToolNames.commitEdit,
  WorkspaceKernelToolNames.amendEdit,
  WorkspaceKernelToolNames.applyEdit,
  WorkspaceKernelToolNames.rollback,
  WorkspaceKernelToolNames.runBatch,
] as const
