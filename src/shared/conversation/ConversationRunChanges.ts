import {
  isArray,
  isBoolean,
  isEmpty,
  isFiniteNumber,
  isNonBlankString,
  isNull,
  isPlainObject,
  isString,
} from '@velaros-ai/velaros/core'

/**
 * 本轮提交按绑定项目分组，沿用可靠 notice 通道。
 */
export const ConversationRunChangesNotice = 'conversation-run-changes'

/** 单次提交中的文件状态；同一文件多次提交时显示为修改。 */
type ConversationRunFileStatus = 'added' | 'deleted' | 'modified'

export interface ConversationRunFileChange {
  /** 多项目汇总的所属根。 */
  root: string
  /** 按提交顺序保留逐次补丁；补丁另存到盘上时为空。 */
  patches: string[]
  /**
   * 补丁已另存到盘上时的引用（`sessionId/runId`）。带它的文件 `patches` 为空，
   * 卡片展开时再按需读取，会话历史不再背着补丁体积。
   */
  patchRef?: LooseOptional<string>
  /** 相对项目根、`/` 分隔。 */
  path: string
  status: ConversationRunFileStatus
  additions: number
  deletions: number
  binary: boolean
  /** 有行改动却没带补丁（超出上限）：卡片只给计数。 */
  patchOmitted: boolean
  /** 行统计缺失时显示未知，独立于补丁是否省略。 */
  statsOmitted: boolean
}

/** 一次运行的本轮改动。 */
export interface RunFileChanges {
  files: ConversationRunFileChange[]
  /** 改动的文件超出清单上限、没有列出的个数。 */
  omittedFiles: number
  /** 读取提交回执失败的原因。 */
  error: Nullable<string>
}

export interface ProjectRunChanges extends RunFileChanges {
  root: string
}

export interface ConversationRunChanges {
  capturedAt: number
  projects: ProjectRunChanges[]
}

/** notice 载荷：本轮改动，外加它所在的运行。 */
export interface ConversationRunChangesProjection extends ConversationRunChanges {
  runId: string
}

/** 清单与补丁都有界：一次格式化全仓之类的大改动也撑不爆恢复日志与会话记录。 */
export const ConversationRunChangesLimits = Object.freeze({
  files: 1000,
  pathChars: 4096,
  /** 最多给这么多个文件带补丁，按清单顺序。 */
  patchFiles: 200,
  /** 单个文件的增删行数超过它就不带补丁。 */
  patchLinesPerFile: 4000,
  patchCharsPerFile: 256 * 1024,
  patchCharsTotal: 1024 * 1024,
  /** 补丁引用只是两段标识，比路径上限小得多。 */
  patchRefChars: 200,
  errorChars: 500,
})

const FileStatuses: readonly string[] = ['added', 'deleted', 'modified']

/**
 * 校验跨进程传来、或随会话从盘上读回的本轮改动：形状不对、超出上限的一律不认，不让它改动消息或画出半张卡。
 */
export function isConversationRunChanges(value: unknown): value is ConversationRunChanges {
  if (
    !isPlainObject(value) ||
    !isFiniteNumber(value.capturedAt) ||
    !isArray(value.projects) ||
    value.projects.length > ConversationRunChangesLimits.files
  )
    return false
  return value.projects.every(
    (project) =>
      isPlainObject(project) &&
      isNonBlankString(project.root) &&
      project.root.length <= ConversationRunChangesLimits.pathChars &&
      isRunFileChanges(project) &&
      project.files.every((file) => file.root === project.root)
  )
}

function isRunFileChanges(value: unknown): value is RunFileChanges {
  if (
    !isPlainObject(value) ||
    !isCount(value.omittedFiles) ||
    !(
      isNull(value.error) ||
      (isString(value.error) && value.error.length <= ConversationRunChangesLimits.errorChars)
    ) ||
    !isArray(value.files) ||
    value.files.length > ConversationRunChangesLimits.files
  )
    return false
  let patchChars = 0
  let patchedFileCount = 0
  for (const file of value.files) {
    if (!isRunFileChange(file)) return false
    if (!isEmpty(file.patches)) patchedFileCount += 1
    const filePatchChars = file.patches.reduce((total, patch) => total + patch.length, 0)
    if (
      patchedFileCount > ConversationRunChangesLimits.patchFiles ||
      filePatchChars > ConversationRunChangesLimits.patchCharsPerFile
    )
      return false
    patchChars += filePatchChars
  }
  return patchChars <= ConversationRunChangesLimits.patchCharsTotal
}

export function isConversationRunChangesProjection(
  value: unknown
): value is ConversationRunChangesProjection {
  return isPlainObject(value) && isNonBlankString(value.runId) && isConversationRunChanges(value)
}

function isRunFileChange(value: unknown): value is ConversationRunFileChange {
  return (
    isPlainObject(value) &&
    isNonBlankString(value.root) &&
    value.root.length <= ConversationRunChangesLimits.pathChars &&
    isNonBlankString(value.path) &&
    value.path.length <= ConversationRunChangesLimits.pathChars &&
    isString(value.status) &&
    FileStatuses.includes(value.status) &&
    isCount(value.additions) &&
    isCount(value.deletions) &&
    isBoolean(value.binary) &&
    isBoolean(value.patchOmitted) &&
    isBoolean(value.statsOmitted) &&
    isPatchRef(value.patchRef) &&
    isArray(value.patches) &&
    (isEmpty(value.patches) || isMissing(value.patchRef)) &&
    (isEmpty(value.patches) ||
      value.additions + value.deletions <= ConversationRunChangesLimits.patchLinesPerFile) &&
    value.patches.every(
      (patch) =>
        isNonBlankString(patch) && patch.length <= ConversationRunChangesLimits.patchCharsPerFile
    )
  )
}

/** 引用可以没有；有就必须是一段有界标识，不认路径形状。 */
function isPatchRef(value: unknown): boolean {
  if (isMissing(value)) return true
  return isNonBlankString(value) && value.length <= ConversationRunChangesLimits.patchRefChars
}

function isMissing(value: unknown): boolean {
  return value === undefined || isNull(value)
}

function isCount(value: unknown): value is number {
  return isFiniteNumber(value) && Number.isInteger(value) && value >= 0
}
