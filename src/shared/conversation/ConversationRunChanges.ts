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
 * 本轮更改按绑定项目保存实际文件净变化及独立事务证据，沿用可靠 notice 通道。
 */
export const ConversationRunChangesNotice = 'conversation-run-changes'

/** 文件在这一轮里是新建、删除还是修改；改名按删除加新建算。 */
type ConversationRunFileStatus = 'added' | 'deleted' | 'modified'

export interface ConversationRunFileChange {
  /** 多项目汇总的所属根。 */
  root: string
  /** 观察记录保存首尾净差异；事务记录保存逐次独立补丁。 */
  patches: string[]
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
  /** 读取失败或扫描不完整的原因；已确认的变化仍可保留。 */
  error: Nullable<string>
}

export interface ProjectRunChanges {
  root: string
  /** null 表示 Git 基线不可读取；非 Git 项目为空数组。 */
  baselineDirtyPaths: Nullable<string[]>
  observed: RunFileChanges
  controlled: RunFileChanges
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
      (isNull(project.baselineDirtyPaths) ||
        (isArray(project.baselineDirtyPaths) && project.baselineDirtyPaths.every(isString))) &&
      isRunFileChanges(project.observed) &&
      isRunFileChanges(project.controlled) &&
      [...project.observed.files, ...project.controlled.files].every(
        (file) => file.root === project.root
      )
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
    isArray(value.patches) &&
    (isEmpty(value.patches) ||
      value.additions + value.deletions <= ConversationRunChangesLimits.patchLinesPerFile) &&
    value.patches.every(
      (patch) =>
        isNonBlankString(patch) && patch.length <= ConversationRunChangesLimits.patchCharsPerFile
    )
  )
}

function isCount(value: unknown): value is number {
  return isFiniteNumber(value) && Number.isInteger(value) && value >= 0
}
