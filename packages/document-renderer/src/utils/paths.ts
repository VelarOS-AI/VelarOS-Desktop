/**
 * 路径判定与资源定位的原语：包含判断、符号链接判断、PDF 标准字体的位置。
 *
 * 按目录分隔符校验边界；尚不存在的路径先解开已有祖先及悬空链接。
 */
import { lstat, readlink, realpath } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { pathToFileURL } from 'node:url'

import { AppError } from '@velaros-ai/core'

import { DocumentRendererErrorCodes } from '../contract/constants.js'

import { DocumentRendererTuning } from './tuning.js'

/** 真实路径是盘上的写法，按字面比大小写：同一个物理文件的别名不许绕过判定。 */
export function isPathInsideProjectRoot(projectRoot: string, target: string): boolean {
  const path = relative(projectRoot, target)
  return path === '' || (path !== '..' && !path.startsWith(`..${sep}`) && !isAbsolute(path))
}

/** 越界当场拒绝，抛 PATH_DENIED；调用方把它收成回执，`label` 点名是哪一条路径。 */
export function assertPathInsideProjectRoot(projectRoot: string, target: string, label: string): void {
  if (isPathInsideProjectRoot(projectRoot, target)) return
  throw new AppError(DocumentRendererErrorCodes.pathDenied, `${label} 解析后落在 projectRoot 之外。`)
}

/** 这个路径本身是不是符号链接；路径还不存在时算不是。 */
export async function isSymbolicLink(path: string): Promise<boolean> {
  try {
    return (await lstat(path)).isSymbolicLink()
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return false
    throw error
  }
}

/** PDF 标准字体所在的目录 URL：资源根由产品启动器用环境变量指定，没设就返回缺席值，交给 pdfjs 自己找。 */
export function pdfStandardFontDataUrl(): Optional<string> {
  const resourcesRoot = process.env.VELAROS_DOCUMENT_RENDERER_RESOURCES_ROOT?.trim()
  if (!resourcesRoot) return undefined
  return `${pathToFileURL(join(resourcesRoot, 'pdfjs-standard-fonts')).href}/`
}

/**
 * 解开路径上所有的符号链接，给判定「在不在根里」「是不是敏感路径」用。
 * 路径还不存在时解开最近一个存在的祖先，再把余下各段接回；途中或末端是悬空的符号链接时照它指向的路径继续解，
 * 这样按结果判定的就是写入真正会落到的位置，而不是链接本身。链接成环、读不了链接时返回规整后的字面路径。
 */
export async function resolveRealPath(path: string): Promise<string> {
  const literal = resolve(path)
  const trailing: string[] = []
  let current = literal
  let hops = 0
  while (true) {
    const real = await realpath(current).catch(() => null)
    if (real !== null) return trailing.length === 0 ? real : join(real, ...[...trailing].reverse())
    const target = await readlink(current).catch(() => null)
    if (target !== null) {
      hops += 1
      if (hops > DocumentRendererTuning.paths.maximumDanglingLinkHops) return literal
      current = resolve(dirname(current), target)
      continue
    }
    const parent = dirname(current)
    if (parent === current) return literal
    trailing.push(basename(current))
    current = parent
  }
}
