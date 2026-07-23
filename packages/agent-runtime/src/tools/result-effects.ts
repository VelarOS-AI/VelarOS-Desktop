import { isArray, isFalse, isNonEmptyArray, isObject, isPositiveNumber, isTrue, toOptional } from '@velaros/core'
import { WorkspaceMutationToolNames } from '@velaros/core/constants/workspaceToolNames'
import type { AgentEvent, StreamToolResultEffects } from '@velaros/core/types'
import { asRecord, readBoolean, readStringScalar } from '@velaros/core/utils/unknownJsonRecord'

// ─── 工具名集合（原位于前端 chatStreamToolState，迁移至此） ──────────────────

// 会写文件的工作区内核工具。
//
// 之前这里硬编码工作区工具名字面量，工具更名时会与 sanitize / dedupe
// 各处不同步。现在工作区内核侧通过 `WorkspaceMutationToolNames` 统一暴露，本集合直接
// 把这些常量纳入，再加上仍走旧路径的项目级 refactor 工具，避免再出现"内核改了名、
// effects 没跟上"的隐性失效。
const WorkspaceFileMutationTools = new Set<string>([
  ...WorkspaceMutationToolNames,
  // 项目级重构工具仍走旧路径，但同样会产生文件变更。
  'search_replace_in_files',
  'rename_symbol',
  'move_file',
  'workbench_editor_files',
])

const BrowserContextMutationTools = new Set([
  'enter_browser_site',
  'leave_browser_site',
  'browser_act',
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
  return WorkspaceFileMutationTools.has(toolName)
}

// ─── 内部工具函数 ─────────────────────────────────────────────────────────────

type NoticeLike = Extract<AgentEvent, { type: 'notice' }>

function readChangedRoot(record: Nullable<Record<string, unknown>>): Nullable<string> {
  if (!record) return null
  return readStringScalar(record['_changedRoot'])
}

function shouldEmitUserActionCardNotice(card: unknown): boolean {
  const record = asRecord(card)
  if (!record) return false

  // 阻塞型行动卡必须走等待确认流程，这样执行会暂停，并继续绑定到当前助手轮次。
  return !isTrue(record?.blocking)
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
  if (!record) return { cleanResult: result, notices: [] }

  const notices: NoticeLike[] = []
  const noticeKeys = [
    'systemToolSuggestion',
    'workspaceAutoApprovalNotice',
    'capabilityAutoApprovalNotice',
    'userActionCards',
    'scheduledTaskProposal',
    'flaggedTaskSuggestion',
  ] as const

  const kindMap: Record<string, NoticeLike['kind']> = {
    systemToolSuggestion: 'system-tool-install',
    workspaceAutoApprovalNotice: 'workspace-auto-approval',
    capabilityAutoApprovalNotice: 'capability-auto-approval',
    userActionCards: 'user-action-card',
    scheduledTaskProposal: 'scheduled-task-proposal',
    flaggedTaskSuggestion: 'flagged-task',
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
 */
function computeEffects(
  toolName: string,
  cleanResult: unknown,
  error?: string
): StreamToolResultEffects {
  if (error) return {}

  const record = asRecord(cleanResult)

  const aggregateBrowserEffects = computeAggregateBrowserEffects(toolName, record)
  if (aggregateBrowserEffects) return aggregateBrowserEffects

  if (
    toolName === 'workbench_switch_workspace' &&
    readStringScalar(record?.['activeSpace']) === 'browser'
  ) return { workspaceRefresh: true, browserContextChanged: true }

  // 浏览器工具
  if (BrowserContextMutationTools.has(toolName)) return { workspaceRefresh: true, browserContextChanged: true }

  // 写文件工具（需判断是否实际有改动）
  if (WorkspaceFileMutationTools.has(toolName)) {
    if (!!readBoolean(record, 'dryRun') || isFalse(record?.changed)) return {}
    const changed = readBoolean(record, 'changed')
    if (isFalse(changed)) return {}
    const fileChanged =
      isTrue(changed) ||
      // 工作区内核：变更文件字段是字符串数组。
      isNonEmptyArray(record?.changedFiles) ||
      // 旧形态：变更文件字段曾是数字。
      isPositiveNumber(record?.changedFiles)
    if (!fileChanged) return {}
    const changedRoot = readChangedRoot(record)
    return { workspaceRefresh: true, fileChanged: true, changedRoot: toOptional(changedRoot) }
  }

  return {}
}

function computeAggregateBrowserEffects(
  toolName: string,
  record: Nullable<Record<string, unknown>>
): Nullable<StreamToolResultEffects> {
  if (toolName === 'browser_files') {
    if (!record) return {}
    if (hasBrowserArtifactWriteSignal(record) || hasBrowserFileWriteSignal(record)) return { workspaceRefresh: true, browserContextChanged: true }
    return {}
  }

  if (toolName === 'browser_extract') {
    if (!record) return {}
    if (hasBrowserArtifactWriteSignal(record)) return { workspaceRefresh: true, browserContextChanged: true }
    if (isPositiveNumber(record['pagesVisited']) && Number(record['pagesVisited']) > 1) return { browserContextChanged: true }
    return {}
  }

  if (toolName === 'browser_recipe') {
    if (!record) return {}
    if (hasBrowserArtifactWriteSignal(record) || hasBrowserRecipeRunArtifactSignal(record)) return { workspaceRefresh: true, browserContextChanged: true }
    if (readBoolean(record, 'dryRun') === false && isPositiveNumber(record['executedStepCount'])) return { browserContextChanged: true }
    return {}
  }

  return null
}

function hasBrowserArtifactWriteSignal(record: Record<string, unknown>): boolean {
  return (
    !!asRecord(record['artifact']) ||
    !!asRecord(record['sourceSnapshot']) ||
    !!readStringScalar(record['savedRelativePath']) ||
    !!readStringScalar(record['savedPath'])
  )
}

function hasBrowserFileWriteSignal(record: Record<string, unknown>): boolean {
  return (
    Object.hasOwn(record, 'created') &&
    !!readStringScalar(record['path']) &&
    isPositiveNumber(record['bytes'])
  )
}

function hasBrowserRecipeRunArtifactSignal(record: Record<string, unknown>): boolean {
  const runArtifact = record['runArtifact']
  const snapshotArtifacts = asRecord(record['snapshotArtifacts'])
  return (
    !!asRecord(runArtifact) ||
    !!asRecord(snapshotArtifacts?.['before']) ||
    !!asRecord(snapshotArtifacts?.['after'])
  )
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
  if (error) return { cleanResult: result, effects: {}, notices: [] }

  const { cleanResult, notices } = extractNoticeFields(result)

  const effects = computeEffects(toolName, cleanResult, error)

  return { cleanResult, effects, notices }
}
