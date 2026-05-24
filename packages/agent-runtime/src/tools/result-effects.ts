import { WorkspaceMutationToolNames } from '@velaros/core/constants/workspaceToolNames'
import type { AgentEvent, StreamToolResultEffects } from '@velaros/core/types'
import { asRecord, readBoolean } from '@velaros/core/utils/unknownJsonRecord'

// ─── 工具名集合（原位于前端 chatStreamToolState，迁移至此） ──────────────────

const WorkspaceMutationTools = new Set(['manage_workspace_roots'])

// 会写文件的工作区内核工具。
//
// 之前这里硬编码 `velaros_workspace_*` 字符串字面量，工具更名时会与 sanitize / dedupe
// 各处不同步。现在工作区内核侧通过 `WorkspaceMutationToolNames` 统一暴露，本集合直接
// 把这些常量纳入，再加上仍走旧路径的项目级 refactor 工具，避免再出现"内核改了名、
// effects 没跟上"的隐性失效。
const WorkspaceFileMutationTools = new Set<string>([
  ...WorkspaceMutationToolNames,
  // 项目级重构工具仍走旧路径，但同样会产生文件变更。
  'search_replace_in_files',
  'rename_symbol',
  'move_file',
])

// 保留内核迁移前已有会话中的旧工具名。
const LegacyWorkspaceFileMutationTools = new Set([
  'write_file',
  'edit_file',
  'edit_symbol',
  'batch_edit',
  'replace_lines',
  'add_import',
  'delete_file',
])

const BrowserContextMutationTools = new Set([
  'enter_browser_site',
  'leave_browser_site',
  'browser_perform_target_action',
  'browser_write_file',
  'browser_write_artifact',
  'browser_save_page_snapshot',
  'browser_generate_recipe_skeleton',
  'browser_generate_recipe_skeleton_from_snapshot',
  'browser_run_recipe_skeleton',
  'browser_rerun_recipe_from_run',
])

// ─── 工具集合查询（供外部复用） ───────────────────────────────────────────────

export function isWorkspaceFileMutationTool(toolName: string): boolean {
  return WorkspaceFileMutationTools.has(toolName) || LegacyWorkspaceFileMutationTools.has(toolName)
}

/** @deprecated Legacy shim kept for backward compat — all mutations now go through kernel. */
export function isWorkspaceFileSuccessfulMutationTool(toolName: string): boolean {
  return WorkspaceFileMutationTools.has(toolName) || LegacyWorkspaceFileMutationTools.has(toolName)
}

// ─── 内部工具函数 ─────────────────────────────────────────────────────────────

type NoticeLike = Extract<AgentEvent, { type: 'notice' }>

function readChangedRoot(record: Nullable<Record<string, unknown>>): Nullable<string> {
  if (!record) return null
  const v = record['_changedRoot']
  return isNonBlankString(v) ? v : null
}

function shouldEmitUserActionCardNotice(card: unknown): boolean {
  const record = asRecord(card)
  if (!record) {
    return false
  }

  // blocking action cards must be delivered through awaiting-confirmation so the
  // run is paused and the card remains tied to the active assistant turn.
  return readBoolean(record, 'blocking') !== true
}

/**
 * 从 result 对象中提取 notice 字段，返回干净的结果（移除这些字段）与对应的 notice 事件列表。
 * 对非对象类型直接穿透。
 */
function extractNoticeFields(result: unknown): {
  cleanResult: unknown
  notices: NoticeLike[]
} {
  const record = asRecord(result)
  if (!record) {
    return { cleanResult: result, notices: [] }
  }

  const notices: NoticeLike[] = []
  const noticeKeys = [
    'systemToolSuggestion',
    'workspaceAutoApprovalNotice',
    'workspaceSwitchSuggestion',
    'capabilityAutoApprovalNotice',
    'userActionCards',
  ] as const

  const kindMap: Record<string, NoticeLike['kind']> = {
    systemToolSuggestion: 'system-tool-install',
    workspaceAutoApprovalNotice: 'workspace-auto-approval',
    workspaceSwitchSuggestion: 'workspace-switch',
    capabilityAutoApprovalNotice: 'capability-auto-approval',
    userActionCards: 'user-action-card',
  }

  const cleanRecord: Record<string, unknown> = {}
  for (const [key, val] of Object.entries(record)) {
    if ((noticeKeys as readonly string[]).includes(key)) {
      if (key === 'userActionCards' && isArray(val)) {
        val.forEach((card) => {
          if (shouldEmitUserActionCardNotice(card)) {
            notices.push({ type: 'notice', kind: kindMap[key], payload: card })
          }
        })
      } else if (val && isObject(val)) {
        notices.push({ type: 'notice', kind: kindMap[key], payload: val })
      }
    } else {
      cleanRecord[key] = val
    }
  }

  return { cleanResult: cleanRecord, notices }
}

/**
 * 根据工具名和（已清理后的）结果计算副作用语义。
 *
 * @param hasSwitchSuggestion manage_workspace_roots 结果中是否有 workspaceSwitchSuggestion
 *        （已被提取，用于判断 workspaceRefresh 逻辑）
 */
function computeEffects(
  toolName: string,
  cleanResult: unknown,
  hasSwitchSuggestion: boolean,
  error?: string
): StreamToolResultEffects {
  if (error) return {}

  const record = asRecord(cleanResult)

  // 浏览器工具
  if (BrowserContextMutationTools.has(toolName)) {
    return { workspaceRefresh: true, browserContextChanged: true }
  }

  // 写文件工具（需判断是否实际有改动）
  if (WorkspaceFileMutationTools.has(toolName)) {
    if (!!readBoolean(record, 'dryRun') || Object.is(readBoolean(record, 'changed'), false)) {
      return {}
    }
    const changed = readBoolean(record, 'changed')
    if (Object.is(changed, false)) return {}
    const fileChanged =
      Object.is(changed, true) ||
      // @velaros/workspace kernel: changedFiles is string[]
      (isArray(record?.changedFiles) && record.changedFiles.length > 0) ||
      // Legacy: changedFiles was a number
      (isNumber(record?.changedFiles) && record.changedFiles > 0)
    if (!fileChanged) return {}
    const changedRoot = readChangedRoot(record)
    return { workspaceRefresh: true, fileChanged: true, changedRoot: toOptional(changedRoot) }
  }

  // manage_workspace_roots
  if (WorkspaceMutationTools.has(toolName)) {
    if (hasSwitchSuggestion) return {}
    if (!record) return {}
    const action = record['action']
    const switched = readBoolean(record, 'switched')
    if ((action === 'add' || action === 'switch') && Object.is(switched, false)) return {}
    return action === 'list' ? {} : { workspaceRefresh: true, workspaceMutated: true }
  }

  return {}
}

// ─── 导出 ─────────────────────────────────────────────────────────────────────

export interface ToolResultMeta {
  /** 移除了所有 notice 字段的干净结果，用于 IPC 传输和 history */
  cleanResult: unknown
  /** 副作用语义，由后端计算后随 tool-result 事件传给前端 */
  effects: StreamToolResultEffects
  /** 独立 notice 事件列表，由 ToolExecutor 逐一推送至总线 */
  notices: NoticeLike[]
}

/**
 * 主入口：提取 notice 字段、计算 effects，返回 ToolResultMeta。
 * 出错时仅返回原始结果，不做解析（避免错误路径引入额外副作用）。
 */
export function resolveToolResultMeta(
  toolName: string,
  result: unknown,
  error?: string
): ToolResultMeta {
  if (error) {
    return { cleanResult: result, effects: {}, notices: [] }
  }

  const { cleanResult, notices } = extractNoticeFields(result)

  // 判断原始结果里是否有 workspaceSwitchSuggestion（影响 effects 计算）
  const hasSwitchSuggestion = notices.some((n) => n.kind === 'workspace-switch')

  const effects = computeEffects(toolName, cleanResult, hasSwitchSuggestion, error)

  return { cleanResult, effects, notices }
}
