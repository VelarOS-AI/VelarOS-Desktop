import { constants, createWriteStream } from 'node:fs'
import { mkdir, readdir, stat } from 'node:fs/promises'
import { dirname, isAbsolute, join } from 'node:path'
import { pipeline } from 'node:stream/promises'

import type { Entry } from 'yauzl'
import { openPromise } from 'yauzl'

import { isEmpty } from '@velaros-ai/velaros/core'
import { AppError } from '@velaros-ai/velaros/core/error'

import { FeatureArchiveLimits } from '../../domain/rules/FeatureRules'

/** ZIP/.skill 只在私有暂存根展开，包根可直接位于归档内或单层目录链下。 */
export class FeatureArchive {
  public constructor(private readonly directory: string) {}

  public async unpack(path: string, signal: AbortSignal): Promise<string> {
    signal.throwIfAborted()
    if ((await stat(path)).size > FeatureArchiveLimits.archiveBytes)
      throw new AppError('LIMIT', 'Feature archive exceeds the compressed size limit')
    const archive = await openPromise(path, {
      validateEntrySizes: true,
      strictFileNames: true,
    }).catch((error: unknown) => {
      signal.throwIfAborted()
      throw AppError.from(error, 'VALIDATION')
    })
    const names = new Set<string>()
    let expanded = 0
    let count = 0
    try {
      await mkdir(this.directory, { recursive: true })
      for await (const entry of archive.eachEntry()) {
        signal.throwIfAborted()
        const relative = this.entryPath(entry, names)
        expanded += entry.uncompressedSize
        count++
        if (expanded > FeatureArchiveLimits.expandedBytes || count > FeatureArchiveLimits.files)
          throw new AppError('LIMIT', 'Feature archive exceeds its resource limits')
        const parts = relative.split('/')
        if (parts.some((part) => ['.git', 'node_modules', '__MACOSX', '.DS_Store'].includes(part)))
          continue
        const target = join(this.directory, relative)
        const type = (entry.externalFileAttributes >>> 16) & constants.S_IFMT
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
      return await this.packageRoot()
    } catch (error) {
      signal.throwIfAborted()
      throw AppError.from(error, 'VALIDATION')
    } finally {
      archive.close()
    }
  }

  private entryPath(entry: Entry, names: Set<string>): string {
    const path = entry.fileName.replace(/\/$/u, '')
    const parts = path.split('/')
    const type = (entry.externalFileAttributes >>> 16) & constants.S_IFMT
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
      ![0, constants.S_IFREG, constants.S_IFDIR].includes(type) ||
      names.has(key)
    )
      throw new AppError(
        'PERMISSION',
        'Feature archive contains unsafe or duplicate paths or unsupported links'
      )
    names.add(key)
    return path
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
      if (entries.length !== 1 || !entries[0]!.isDirectory()) break
      directory = join(directory, entries[0]!.name)
    }
    throw new AppError(
      'VALIDATION',
      'Feature archive must contain one Feature or Codex Skill folder with SKILL.md'
    )
  }
}
