import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'

import { Log } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import { getRelativePathInsideWorkspaceRoot as getRelativePathInsideRoot } from '@velaros-ai/workspace'

const MAX_PROJECT_SOURCE_BYTES = 500_000

/**
 * 有界读取项目内源文件 UTF-8 文本（供 CodeGraph 符号解析等使用）。
 */
export async function readProjectSourceUtf8(
  projectRoot: string,
  relativePath: string
): Promise<Nullable<string>> {
  const normalized = relativePath.trim().replace(/\\/g, '/').replace(/^\.\//, '')
  if (!normalized || normalized.includes('..')) return null

  const resolvedRoot = resolve(projectRoot)
  const absolute = resolve(resolvedRoot, normalized)
  if (!getRelativePathInsideRoot(resolvedRoot, absolute)) return null

  try {
    const buffer = await readFile(absolute)
    if (buffer.byteLength > MAX_PROJECT_SOURCE_BYTES) return null
    return buffer.toString('utf-8')
  } catch (error) {
    Log.tag('ProjectSourceReader').debug('读取项目源文件失败', {
      path: normalized,
      error: AppError.getMessage(error),
    })
    return null
  }
}
