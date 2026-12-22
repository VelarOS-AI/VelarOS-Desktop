import { constants, createWriteStream } from 'node:fs'
import { mkdir, readdir, stat } from 'node:fs/promises'
import { dirname, isAbsolute, join } from 'node:path'
import { pipeline } from 'node:stream/promises'

import type { Entry } from 'yauzl'
import { openPromise } from 'yauzl'

import { isEmpty } from '@velaros-ai/velaros/core'
import { AppError } from '@velaros-ai/velaros/core/error'

import { FeatureArchiveLimits } from '../../domain/rules/FeatureRules'
import { skillFolders } from './SkillDocuments'

interface ZipExtractionOptions {
  readonly limits: { archiveBytes: number; expandedBytes: number; files: number }
  /** 归档链接只作为入口元数据返回，绝不在磁盘上创建链接。 */
  readonly collectLink?: (path: string) => boolean
}

/** ZIP/.skill 只在私有暂存根展开，包根可直接位于归档内或单层目录链下。 */
export class FeatureArchive {
  public constructor(private readonly directory: string) {}

  public async unpack(path: string, signal: AbortSignal): Promise<string> {
    await extractZip(path, this.directory, signal, { limits: FeatureArchiveLimits })
    return this.packageRoot()
  }

  private async packageRoot(): Promise<string> {
    let directory = this.directory
    for (let depth = 0; depth < FeatureArchiveLimits.rootDepth; depth++) {
      const entries = await readdir(directory, { withFileTypes: true })
      if (
        entries.some(
          (entry) =>
            entry.isFile() &&
            ['feature.json', 'plugin.json', 'package.json', 'SKILL.md'].includes(entry.name)
        )
      )
        return directory
      if (
        entries.some(
          (entry) =>
            entry.isDirectory() &&
            skillFolders.some((folder) => folder.split('/')[0] === entry.name)
        )
      )
        return directory
      if (entries.length !== 1 || !entries[0]!.isDirectory()) break
      directory = join(directory, entries[0]!.name)
    }
    throw new AppError(
      'VALIDATION',
      'Feature archive must contain one Feature or Codex Skill folder with SKILL.md'
    )
  }
}

/** 两种导入方式共用 ZIP 的路径、类型与展开限额校验。 */
export async function extractZip(
  path: string,
  directory: string,
  signal: AbortSignal,
  options: ZipExtractionOptions
): Promise<ReadonlyMap<string, string>> {
  signal.throwIfAborted()
  if ((await stat(path)).size > options.limits.archiveBytes)
    throw new AppError('LIMIT', 'ZIP archive exceeds the compressed size limit')
  const archive = await openPromise(path, {
    validateEntrySizes: true,
    strictFileNames: true,
  }).catch((error: unknown) => {
    signal.throwIfAborted()
    throw AppError.from(error, 'VALIDATION')
  })
  const names = new Set<string>()
  const links = new Map<string, string>()
  let expanded = 0
  let count = 0
  try {
    await mkdir(directory, { recursive: true })
    for await (const entry of archive.eachEntry()) {
      signal.throwIfAborted()
      const type = (entry.externalFileAttributes >>> 16) & constants.S_IFMT
      const relative = entryPath(entry, names)
      expanded += entry.uncompressedSize
      count++
      if (expanded > options.limits.expandedBytes || count > options.limits.files)
        throw new AppError('LIMIT', 'ZIP archive exceeds its resource limits')
      if (
        ![0, constants.S_IFREG, constants.S_IFDIR].includes(type) &&
        !(type === constants.S_IFLNK && options.collectLink)
      )
        throw new AppError('PERMISSION', 'ZIP archive contains unsupported entry types')
      const parts = relative.split('/')
      if (parts.some((part) => ['.git', 'node_modules', '__MACOSX', '.DS_Store'].includes(part)))
        continue
      if (type === constants.S_IFLNK && options.collectLink) {
        if (options.collectLink(relative) && entry.uncompressedSize <= 4096) {
          const stream = await archive.openReadStreamPromise(entry)
          const chunks: Uint8Array[] = []
          for await (const chunk of stream) {
            signal.throwIfAborted()
            chunks.push(chunk)
          }
          links.set(relative, Buffer.concat(chunks).toString('utf8'))
        }
        continue
      }
      const target = join(directory, relative)
      if (entry.fileName.endsWith('/') || type === constants.S_IFDIR) {
        await mkdir(target, { recursive: true })
        continue
      }
      await mkdir(dirname(target), { recursive: true })
      const stream = await archive.openReadStreamPromise(entry)
      const mode = (entry.externalFileAttributes >>> 16) & 0o777
      await pipeline(stream, createWriteStream(target, { flags: 'wx', mode: mode || 0o600 }), {
        signal,
      })
    }
    signal.throwIfAborted()
    return links
  } catch (error) {
    signal.throwIfAborted()
    throw AppError.from(error, 'VALIDATION')
  } finally {
    archive.close()
  }
}

function entryPath(entry: Entry, names: Set<string>): string {
  const path = entry.fileName.replace(/\/$/u, '')
  const parts = path.split('/')
  const key = path.normalize('NFC').toLowerCase()
  if (
    isAbsolute(path) ||
    path.length > 4096 ||
    /[\\<>:"|?*\p{Cc}]/u.test(path) ||
    parts.some(
      (part) =>
        isEmpty(part) ||
        part === '.' ||
        part === '..' ||
        /[. ]$/u.test(part) ||
        /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/iu.test(part)
    ) ||
    names.has(key)
  )
    throw new AppError('PERMISSION', 'ZIP archive contains unsafe or duplicate paths')
  names.add(key)
  return path
}
