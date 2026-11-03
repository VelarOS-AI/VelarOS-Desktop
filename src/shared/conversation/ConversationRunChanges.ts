import {
  isArray,
  isBoolean,
  isFiniteNumber,
  isNonBlankString,
  isNull,
  isPlainObject,
  isString,
} from '@velaros-ai/velaros/core'

/**
 * 本轮改动卡沿用可靠 notice 通道：项目会话的一次运行收尾时，主进程拿这一轮开跑前拍下的工作区检查点比收尾时的
 * 工作区，把改了哪些文件、各增删多少行连同有界的逐行补丁发一次；渲染层把它记在这次运行的助手消息上，画成回答
 * 末尾的改动卡。改动不按人归属：运行期间 AI 之外的改动（用户自己、别的程序或会话）也在里面。
 */
export const ConversationRunChangesNotice = 'conversation-run-changes'

/** 文件在这一轮里是新建、删除还是修改；改名按删除加新建算。 */
export type ConversationRunFileStatus = 'added' | 'deleted' | 'modified'

export interface ConversationRunFileChange {
  /** 相对项目根、`/` 分隔。 */
  path: string
  status: ConversationRunFileStatus
  additions: number
  deletions: number
  binary: boolean
  /** 这个文件的统一 diff 补丁；二进制、没有行改动或超出上限时为空串。 */
  patch: string
  /** 有行改动却没带补丁（超出上限）：卡片只给计数。 */
  patchOmitted: boolean
}

/** 资源产物留在文件区；即使 Git 将 SVG、PDF 等识别为文本，也不混进代码审核卡。 */
const RunChangeAssetExtension =
  /\.(?:avif|bmp|gif|heic|heif|ico|icns|jpe?g|png|svgz?|tiff?|webp|psd|ai|eps|pdf|docx?|xlsx?|pptx?|odt|ods|odp|rtf|mp3|wav|ogg|flac|aac|m4a|mp4|webm|mov|mkv|avi|woff2?|ttf|otf|eot|zip|gz|tgz|bz2|xz|7z|rar|tar|exe|dll|so|dylib|bin|wasm|sqlite3?|db)$/iu

/** 新记录在限额前筛选；历史记录显示和审核也沿用同一规则。 */
export function isReviewableRunFileChange(
  file: Pick<ConversationRunFileChange, 'path' | 'binary'>
): boolean {
  // 依赖锁文件仍由 Git 管理，但不占代码审核清单及增删统计。
  const name = file.path.split(/[\\/]/u).pop() ?? ''
  const lockfile =
    /(?:\.lockb?$|^(?:package-lock\.json|npm-shrinkwrap\.json|pnpm-lock\.yaml)$)/iu.test(name)
  return !file.binary && !RunChangeAssetExtension.test(file.path) && !lockfile
}

/** 一次运行的本轮改动。 */
export interface ConversationRunChanges {
  /** 项目根，与会话登记的写法一致；`files` 里的路径相对它。 */
  root: string
  capturedAt: number
  files: ConversationRunFileChange[]
  /** 改动的文件超出清单上限、没有列出的个数。 */
  omittedFiles: number
  /** 比不出来的原因；有它时 `files` 为空，卡片如实说读不出来。 */
  error: Nullable<string>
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
    !isNonBlankString(value.root) ||
    !isFiniteNumber(value.capturedAt) ||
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
  for (const file of value.files) {
    if (!isRunFileChange(file)) return false
    patchChars += file.patch.length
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
    isNonBlankString(value.path) &&
    value.path.length <= ConversationRunChangesLimits.pathChars &&
    FileStatuses.includes(String(value.status)) &&
    isCount(value.additions) &&
    isCount(value.deletions) &&
    isBoolean(value.binary) &&
    isString(value.patch) &&
    value.patch.length <= ConversationRunChangesLimits.patchCharsPerFile &&
    isBoolean(value.patchOmitted)
  )
}

function isCount(value: unknown): value is number {
  return isFiniteNumber(value) && Number.isInteger(value) && value >= 0
}
