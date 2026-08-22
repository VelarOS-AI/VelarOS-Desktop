import { realpath } from 'node:fs/promises'
import { extname, isAbsolute, relative, resolve } from 'node:path'

import { isEmpty } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'

const SupportedCommandEntryExtensions = new Set(['.js', '.mjs', '.cjs'])

function assertContainedPath(root: string, target: string): void {
  const relativePath = relative(root, target)
  if (isEmpty(relativePath) || (!relativePath.startsWith('..') && !isAbsolute(relativePath))) return
  throw new AppError('SECURITY', '外部 Mod command entry 越出了 Mod 包边界。', undefined, {
    root,
    target,
  })
}

/** 只在 storage 边界解析真实路径，拦住绝对路径、符号链接与 `..` 越界。 */
async function resolveExternalModCommandEntry(
  packDirectory: string,
  entry: string
): Promise<{ packDirectory: string; entryPath: string }> {
  if (isAbsolute(entry)) {
    throw new AppError('SECURITY', '外部 Mod command entry 必须是包内相对路径。')
  }
  const canonicalRoot = await realpath(packDirectory)
  const canonicalEntry = await realpath(resolve(canonicalRoot, entry))
  assertContainedPath(canonicalRoot, canonicalEntry)
  if (!SupportedCommandEntryExtensions.has(extname(canonicalEntry).toLowerCase())) {
    throw new AppError('VALIDATION', '外部 Mod command entry 只支持 .js / .mjs / .cjs。')
  }
  return { packDirectory: canonicalRoot, entryPath: canonicalEntry }
}

export { resolveExternalModCommandEntry }
