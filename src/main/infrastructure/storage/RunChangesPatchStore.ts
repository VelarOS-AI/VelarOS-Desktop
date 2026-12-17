import { mkdir, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

import { isArray, isPlainObject, isString, Log } from '@velaros-ai/velaros/core'

import { sha256Hex } from '../../utils/storage'

const log = Log.tag('RunChangesPatchStore')

/** 补丁目录名，挂在会话运行目录下。 */
const PatchDirectoryName = 'run-changes'
/** 保留最近这么多个运行的补丁，更旧的写入时回收。 */
const RetainedRuns = 200
const RecordVersion = 1
/** 单条记录上限：与投影里的补丁总量同级，超出就不落盘。 */
const MaxRecordChars = 4 * 1024 * 1024
const FileNameSuffix = '.json'

/** 一个文件在本轮里的逐次补丁。 */
export interface RunChangesPatchEntry {
  root: string
  path: string
  patches: readonly string[]
}

export interface RunChangesPatchStoreApi {
  readonly directory: string
  /** 写入整个运行的补丁；返回是否真的落到盘上。 */
  write(ref: string, entries: readonly RunChangesPatchEntry[]): Promise<boolean>
  /** 读回单个文件的补丁；没有、损坏或越界都返回 null。 */
  read(ref: string, root: string, path: string): Promise<readonly string[] | null>
}

/** 主进程与改动采集线程用同一个函数算目录，避免两侧各拼一条路径。 */
export function conversationRunChangesPatchDir(conversationRuntimeDir: string): string {
  return join(conversationRuntimeDir, PatchDirectoryName)
}

/** 引用只由会话与运行两段安全字符组成，不允许任何路径段进来。 */
export function isRunChangesPatchRef(value: unknown): value is string {
  return isString(value) && /^[A-Za-z0-9_-]{1,64}\/[A-Za-z0-9_-]{1,64}$/u.test(value)
}

/** 文件名取摘要，引用本身永远不参与拼路径。 */
function fileName(ref: string): string {
  return sha256Hex(ref).slice(0, 40) + FileNameSuffix
}

function recordKey(root: string, path: string): string {
  return root + '\n' + path
}

export function createRunChangesPatchStore(
  conversationRuntimeDir: string
): RunChangesPatchStoreApi {
  const directory = conversationRunChangesPatchDir(conversationRuntimeDir)

  /** 回收旧运行：只动本目录下的 .json，失败不影响本次写入。 */
  const prune = async (): Promise<void> => {
    try {
      const names = (await readdir(directory)).filter((name) => name.endsWith(FileNameSuffix))
      if (names.length <= RetainedRuns) return
      const dated = await Promise.all(
        names.map(async (name) => {
          try {
            return { name, at: (await stat(join(directory, name))).mtimeMs }
          } catch (error) {
            // 文件在列举与 stat 之间被删掉：当作最旧，交给回收统一处理。
            log.debug('补丁文件状态读取失败', { name, error })
            return { name, at: 0 }
          }
        })
      )
      dated.sort((left, right) => right.at - left.at)
      for (const stale of dated.slice(RetainedRuns))
        await rm(join(directory, stale.name), { force: true })
    } catch (error) {
      log.debug('补丁目录回收失败', { error })
    }
  }

  return {
    directory,
    write: async (ref, entries) => {
      if (!isRunChangesPatchRef(ref) || entries.length === 0) return false
      const files: Record<string, string[]> = {}
      let chars = 0
      for (const entry of entries) {
        if (!entry.patches.length) continue
        const patches = [...entry.patches]
        chars += patches.reduce((total, patch) => total + patch.length, 0)
        files[recordKey(entry.root, entry.path)] = patches
      }
      if (!Object.keys(files).length || chars > MaxRecordChars) return false
      // 读取端限制的是完整 JSON；路径和补丁转义也占用记录空间。
      const text = JSON.stringify({ version: RecordVersion, files })
      if (text.length > MaxRecordChars) return false
      const target = join(directory, fileName(ref))
      const temporary = target + '.' + String(process.pid) + '.tmp'
      try {
        await mkdir(directory, { recursive: true })
        await writeFile(temporary, text, 'utf8')
        await rename(temporary, target)
      } catch (error) {
        try {
          await rm(temporary, { force: true })
        } catch (cleanupError) {
          log.debug('临时补丁文件清理失败', { error: cleanupError })
        }
        log.caught('本轮补丁写入失败，保留内联补丁', error)
        return false
      }
      await prune()
      return true
    },
    read: async (ref, root, path) => {
      if (!isRunChangesPatchRef(ref)) return null
      let text: string
      try {
        text = await readFile(join(directory, fileName(ref)), 'utf8')
      } catch {
        return null
      }
      if (text.length > MaxRecordChars) return null
      let parsed: unknown
      try {
        parsed = JSON.parse(text)
      } catch {
        return null
      }
      if (!isPlainObject(parsed) || parsed.version !== RecordVersion) return null
      if (!isPlainObject(parsed.files)) return null
      const patches = parsed.files[recordKey(root, path)]
      if (!isArray(patches)) return null
      if (!patches.every((patch) => isString(patch) && patch.length > 0)) return null
      return patches as string[]
    },
  }
}
