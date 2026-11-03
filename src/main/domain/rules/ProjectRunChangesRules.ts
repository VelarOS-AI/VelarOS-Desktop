import { isEmpty } from '@velaros-ai/velaros/core'

import {
  ConversationRunChangesLimits,
  type ConversationRunFileChange,
  type ConversationRunFileStatus,
} from '../../../shared/conversation/ConversationRunChanges'

/** 收尾时清单里的一个文件：还没有补丁。 */
export type RunChangeListing = Omit<ConversationRunFileChange, 'patch' | 'patchOmitted'>

/**
 * 私有 ref 命名空间：本轮改动的检查点只挂在这里，一次运行一个，收尾比完就删；绝不碰用户的分支、HEAD、
 * index 与 stash。与旧检查点（`refs/velaros/checkpoints`）分开，那些残留的旧 ref 不动。
 */
const RunCheckpointRefNamespace = 'refs/velaros/run-changes'

/** git 对象 id（sha1 40 位 / sha256 64 位）。 */
export const GitObjectIdPattern = /^[0-9a-f]{40,64}$/u

/**
 * 本轮改动的比对参数：用户的 diff 配置（外部 diff 驱动、textconv、颜色、改名探测）一律压住，输出只由这里决定；
 * `--relative` 只看项目根之内、路径相对项目根——项目可能只是某个大仓的子目录。
 */
export const RunChangeDiffArgs: readonly string[] = [
  '-c',
  'core.quotepath=false',
  'diff',
  '--no-color',
  '--no-ext-diff',
  '--no-textconv',
  '--no-renames',
  '--relative',
]

/** 检查点提交的作者与提交者；不读用户的 git 身份，没配身份的仓库也拍得成。 */
export const RunCheckpointCommitIdentity: Readonly<Record<string, string>> = Object.freeze({
  GIT_AUTHOR_NAME: 'VelarOS',
  GIT_AUTHOR_EMAIL: 'velaros@local',
  GIT_COMMITTER_NAME: 'VelarOS',
  GIT_COMMITTER_EMAIL: 'velaros@local',
})

/** 这个会话的检查点 ref 都在它下面：拍新检查点时顺手清掉应用中途退出留下的。 */
export function runCheckpointRefPrefix(sessionId: string): string {
  return `${RunCheckpointRefNamespace}/${sanitizeRefSegment(sessionId)}`
}

export function runCheckpointRef(sessionId: string, checkpointId: string): string {
  return `${runCheckpointRefPrefix(sessionId)}/${sanitizeRefSegment(checkpointId)}`
}

/** ref 的一段不能有空格、`~^:?*[\\` 这些字符，也不能以 `.`、`-` 开头：保守地换掉。 */
function sanitizeRefSegment(value: string): string {
  const cleaned = value.replaceAll(/[^A-Za-z0-9._-]/gu, '-').replace(/^[.-]+/u, '')
  return cleaned || 'x'
}

/**
 * `-z --raw --no-abbrev` 与 `-z --numstat` 两份输出合成一份清单，按 numstat 的顺序（git 按路径排好）。
 * `-z` 下路径原样给出（不转义、不加引号），NUL 分隔：raw 每项是 `:旧模式 新模式 旧对象 新对象 状态` 加路径，
 * numstat 每项是 `增加\t删除\t路径`，二进制文件的增删是 `-`。
 */
export function parseRunChangeListing(rawText: string, numstatText: string): RunChangeListing[] {
  const statusByPath = new Map<string, ConversationRunFileStatus>()
  const fields = rawText.split('\0')
  for (let index = 0; index + 1 < fields.length; index += 2) {
    const meta = fields[index]!
    const path = fields[index + 1]!
    if (!meta.startsWith(':') || !path) continue
    statusByPath.set(path, readRunFileStatus(meta.slice(1).split(' ')[4] ?? ''))
  }

  const files: RunChangeListing[] = []
  for (const record of numstatText.split('\0')) {
    // 路径本身可以含制表符，所以只切前两刀。
    const firstTab = record.indexOf('\t')
    const secondTab = firstTab < 0 ? -1 : record.indexOf('\t', firstTab + 1)
    const path = secondTab < 0 ? '' : record.slice(secondTab + 1)
    if (!path || path.length > ConversationRunChangesLimits.pathChars) continue
    const additions = record.slice(0, firstTab)
    const deletions = record.slice(firstTab + 1, secondTab)
    const binary = additions === '-' && deletions === '-'
    files.push({
      path,
      status: statusByPath.get(path) ?? 'modified',
      additions: binary ? 0 : readLineCount(additions),
      deletions: binary ? 0 : readLineCount(deletions),
      binary,
    })
  }
  return files
}

/** 按清单顺序决定哪些文件去取补丁：有行改动、改动行数不超上限，最多这么多个。 */
export function selectRunChangePatchPaths(files: readonly RunChangeListing[]): string[] {
  return files
    .filter((file) => {
      const lines = file.additions + file.deletions
      return !file.binary && lines > 0 && lines <= ConversationRunChangesLimits.patchLinesPerFile
    })
    .slice(0, ConversationRunChangesLimits.patchFiles)
    .map((file) => file.path)
}

/**
 * 给清单配上取回来的补丁：按清单顺序计入总预算，单个或累计超限的不带，那个文件只给计数（`patchOmitted`）。
 * 没有行改动的文件（二进制、只改了权限、新建的空文件）本来就没有补丁，不算省略。
 */
export function attachRunChangePatches(
  files: readonly RunChangeListing[],
  patches: ReadonlyMap<string, string>
): ConversationRunFileChange[] {
  let totalChars = 0
  return files.map((file) => {
    const patch = patches.get(file.path) ?? ''
    const fits =
      !isEmpty(patch) &&
      patch.length <= ConversationRunChangesLimits.patchCharsPerFile &&
      totalChars + patch.length <= ConversationRunChangesLimits.patchCharsTotal
    if (fits) totalChars += patch.length
    const hasLineChanges = !file.binary && file.additions + file.deletions > 0
    return { ...file, patch: fits ? patch : '', patchOmitted: hasLineChanges && !fits }
  })
}

function readRunFileStatus(code: string): ConversationRunFileStatus {
  if (code.startsWith('A')) return 'added'
  if (code.startsWith('D')) return 'deleted'
  return 'modified'
}

function readLineCount(value: string): number {
  const parsed = Number.parseInt(value, 10)
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0
}
