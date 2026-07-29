import type { CheckRunContext } from '@velaros-ai/arch-guard/plugin'
import { matchesAnyGlob } from '@velaros-ai/arch-guard/plugin'
import { toRelativePosix } from '@velaros-ai/arch-guard/plugin'
import { stripCodeComments } from '@velaros-ai/arch-guard/plugin'

import { collectSourceFilesForCheck } from '../_helpers'

interface LineScannerOptions {
  include?: readonly string[]
  exclude?: readonly string[]
  roots?: readonly string[]
  extensions?: readonly string[]
  /** 是否在扫描前去除注释，避免规则误命中注释行。默认 true。 */
  stripComments?: boolean
}

interface ScannedLine {
  file: string
  /** 相对项目根的归一路径，用于消息输出。 */
  relativeFile: string
  /** 1-based 行号。 */
  line: number
  text: string
}

/**
 * 把多个 code-style 规则共享的"按行扫描"逻辑抽出。
 *
 * - 通过 SharedCache 拿源码，避免每条规则各自 IO。
 * - 支持 include/exclude 全局 glob。
 * - 默认剥注释。
 */
function* scanLines(
  context: CheckRunContext,
  options: LineScannerOptions
): Generator<ScannedLine> {
  const files = collectSourceFilesForCheck(context, {
    roots: options.roots,
    extensions: options.extensions,
    include: options.include,
    exclude: options.exclude,
  })

  const strip = options.stripComments !== false

  for (const file of files) {
    const raw = context.cache.readSource(file)
    const stripped = strip ? stripCodeComments(raw) : raw
    const lines = stripped.split('\n')
    const relativeFile = toRelativePosix(context.rootDir, file)
    for (let i = 0; i < lines.length; i += 1) {
      yield { file, relativeFile, line: i + 1, text: lines[i] ?? '' }
    }
  }
}

/** 简化匹配：测试某行是否命中任何 glob include/exclude（用于额外细粒度规则范围）。 */
function pathMatchesFilters(
  relativeFile: string,
  include?: readonly string[],
  exclude?: readonly string[]
): boolean {
  if (include && include.length > 0 && !matchesAnyGlob(relativeFile, include)) return false
  if (exclude && exclude.length > 0 && matchesAnyGlob(relativeFile, exclude)) return false
  return true
}

export { pathMatchesFilters, scanLines }
export type { LineScannerOptions, ScannedLine }
