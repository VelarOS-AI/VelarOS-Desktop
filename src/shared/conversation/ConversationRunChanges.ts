import {
  isArray,
  isBoolean,
  isFiniteNumber,
  isNonBlankString,
  isNull,
  isPlainObject,
  isString,
  isUndefined,
} from '@velaros-ai/velaros/core'

/**
 * 本轮更改沿用可靠 notice 通道，记录在对应运行的助手消息上。新记录只汇总本次运行的受控写入；
 * 目录快照仅作为旧记录兼容格式，不用于补齐非受控写入。逐次补丁独立保留，不冒充跨会话净差异。
 */
export const ConversationRunChangesNotice = 'conversation-run-changes'

/** 文件在这一轮里是新建、删除还是修改；改名按删除加新建算。 */
type ConversationRunFileStatus = 'added' | 'deleted' | 'modified'

export interface ConversationRunFileChange {
  /** 多项目汇总的所属根；旧记录缺省时沿用汇总的 root。 */
  root?: string
  /** 逐次受控写入的独立补丁，不推算跨写入净差异。 */
  patches?: string[]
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
  /** 行统计缺失时显示未知，独立于补丁是否省略；旧记录由展示端判断。 */
  statsOmitted?: boolean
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
  /** 新记录只含受控写入；缺省是旧版目录快照。 */
  source?: 'controlled'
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
    (!isUndefined(value.source) && value.source !== 'controlled') ||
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
    patchChars +=
      file.patch.length + (file.patches?.reduce((total, patch) => total + patch.length, 0) ?? 0)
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
    (isUndefined(value.root) ||
      (isNonBlankString(value.root) &&
        value.root.length <= ConversationRunChangesLimits.pathChars)) &&
    isNonBlankString(value.path) &&
    value.path.length <= ConversationRunChangesLimits.pathChars &&
    FileStatuses.includes(String(value.status)) &&
    isCount(value.additions) &&
    isCount(value.deletions) &&
    isBoolean(value.binary) &&
    isString(value.patch) &&
    value.patch.length <= ConversationRunChangesLimits.patchCharsPerFile &&
    isBoolean(value.patchOmitted) &&
    (isUndefined(value.statsOmitted) || isBoolean(value.statsOmitted)) &&
    (isUndefined(value.patches) ||
      (isArray(value.patches) &&
        value.patches.length <= ConversationRunChangesLimits.patchFiles &&
        value.patches.every(
          (patch) =>
            isString(patch) && patch.length <= ConversationRunChangesLimits.patchCharsPerFile
        )))
  )
}

function isCount(value: unknown): value is number {
  return isFiniteNumber(value) && Number.isInteger(value) && value >= 0
}
