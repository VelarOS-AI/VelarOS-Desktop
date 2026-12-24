import { randomUUID } from 'node:crypto'
import { createReadStream, readdirSync, readFileSync } from 'node:fs'
import { Readable } from 'node:stream'
import { mkdir, mkdtempDisposable, readdir, readFile, rename, rm } from 'node:fs/promises'
import { dirname, join } from 'node:path'

import { assertBilingualFeature } from '@velaros/ipc/feature-contract'
import type { DesktopPluginManifest } from '@velaros/ipc'
import { t as inspect, x as extract } from 'tar'

import { AppError } from '@velaros-ai/velaros/core/error'

import { FeatureArchiveLimits, isPortableFeaturePath } from '../../domain/rules/FeatureRules'
import {
  PluginDistributionSchema,
  PluginLimits,
  PluginManifestSchema,
} from '../../domain/rules/PluginRules'
import {
  type ArchiveDownloadProgress,
  type ArchiveIntegrity,
  writeVerifiedArchive,
} from './ArchiveDownload'

/** 分发归档只用于安装准备，安装真值与版本租约由 Feature 注册表持有。 */
export class PluginStore {
  public constructor(
    private readonly root: string,
    private readonly catalogRoot: string
  ) {}

  public catalog(): readonly DesktopPluginManifest[] {
    return readdirSync(this.catalogRoot, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => this.manifest(join(this.catalogRoot, entry.name)))
      .sort((a, b) => a.id.localeCompare(b.id))
  }

  /** 已签名 Pro 介质携带与 Cloud 相同的发行索引和归档。 */
  public seeds() {
    const path = join(
      dirname(this.catalogRoot),
      'plugin-archives',
      `manifest-${process.platform}-${process.arch}.json`
    )
    try {
      return PluginDistributionSchema.parse(JSON.parse(readFileSync(path, 'utf8'))).plugins
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return {}
      throw error
    }
  }

  public seedResponse(file: string): Response {
    const body = createReadStream(join(dirname(this.catalogRoot), 'plugin-archives', file))
    return new Response(Readable.toWeb(body) as ReadableStream<Uint8Array>)
  }

  public directory(generation: string): string {
    return join(this.root, 'packages', generation)
  }

  public manifest(directory: string): DesktopPluginManifest {
    const manifest = PluginManifestSchema.parse(
      JSON.parse(readFileSync(join(directory, 'plugin.json'), 'utf8'))
    )
    assertBilingualFeature(manifest)
    return manifest
  }

  /** Cloud 提供受控响应，登记方只能在回调期间读取已通过发行校验的私有 ZIP。 */
  public async withAuthorArchive<T>(
    response: Response,
    expected: ArchiveIntegrity,
    signal: AbortSignal,
    progress: LooseOptional<ArchiveDownloadProgress>,
    register: (archivePath: string) => Promise<T>
  ): Promise<T> {
    // Electron 的受控传输可返回没有 URL 的 Response。若传输了最终地址，拒绝 HTTPS 降级。
    if (response.url && new URL(response.url).protocol !== 'https:') {
      await response.body?.cancel()
      throw new AppError('SECURITY', 'Author Feature archive requires HTTPS')
    }
    const staging = join(this.root, 'staging')
    await mkdir(staging, { recursive: true, mode: 0o700 })
    await using temporary = await mkdtempDisposable(join(staging, 'author-'))
    const path = join(temporary.path, 'feature.zip')
    await writeVerifiedArchive(path, response, expected, {
      maxBytes: FeatureArchiveLimits.archiveBytes,
      signal,
      progress,
    })
    signal.throwIfAborted()
    progress?.installing()
    signal.throwIfAborted()
    return await register(path)
  }

  public async prepare(
    manifest: DesktopPluginManifest,
    response: Response,
    expected: ArchiveIntegrity,
    signal: AbortSignal,
    progress?: ArchiveDownloadProgress
  ): Promise<{ generation: string; directory: string }> {
    const generation = randomUUID()
    const staging = join(this.root, 'staging', generation)
    const directory = this.directory(generation)
    await mkdir(staging, { recursive: true, mode: 0o700 })
    try {
      const content = join(staging, 'content')
      await mkdir(content)
      const archive = join(staging, 'plugin.tar.gz')
      await writeVerifiedArchive(archive, response, expected, {
        maxBytes: PluginLimits.archiveBytes,
        signal,
        progress,
      })
      let expanded = 0
      let count = 0
      const names = new Set<string>()
      let failure: AppError | undefined
      // 先完整核验路径和类型再解压；不允许链接、设备文件及重复覆盖。
      await inspect({
        file: archive,
        strict: true,
        onReadEntry: (entry) => {
          const path = entry.path.replace(/^\.\//u, '').replace(/\/$/u, '')
          const key = path.normalize('NFC').toLowerCase()
          expanded += entry.size
          count++
          if (
            !isPortableFeaturePath(path) ||
            !['File', 'Directory'].includes(entry.type) ||
            names.has(key) ||
            expanded > PluginLimits.expandedBytes ||
            count > PluginLimits.files
          )
            failure ??= new AppError(
              'VALIDATION',
              'Plugin archive contains unsafe entries or exceeds limits'
            )
          names.add(key)
          if (signal.aborted)
            failure ??= new AppError('CANCELLED', 'Plugin installation was cancelled')
        },
      })
      if (failure) throw failure
      signal.throwIfAborted()
      progress?.installing()
      await extract({
        file: archive,
        cwd: content,
        strict: true,
        noChmod: false,
        preservePaths: false,
      })
      signal.throwIfAborted()
      const installed = this.manifest(content)
      if (
        installed.id !== manifest.id ||
        installed.version !== manifest.version ||
        installed.runtime !== manifest.runtime ||
        installed.skills[0] !== manifest.skills[0] ||
        installed.permissions.some((permission) => !manifest.permissions.includes(permission))
      )
        throw new AppError('CONFLICT', 'Plugin archive does not match the catalog manifest')
      // 资源和内部说明必须来自同一完整包，安装过程不从应用目录补拼 Skill。
      for (const skill of installed.skills)
        await readFile(join(content, skill, 'package.json'), 'utf8')
      await mkdir(join(this.root, 'packages'), { recursive: true, mode: 0o700 })
      await rename(content, directory)
    } catch (error) {
      try {
        await rm(staging, { recursive: true, force: true })
      } catch (cleanupError) {
        throw new AggregateError(
          [error, cleanupError],
          'Plugin archive preparation and staging cleanup failed'
        )
      }
      throw error
    }
    try {
      await rm(staging, { recursive: true, force: true })
    } catch (cleanupError) {
      // 回执交付前目录仍属于准备者；不能让调用方拿不到它却留下无人负责的已移动内容。
      try {
        await this.discard(generation)
      } catch (rollbackError) {
        throw new AggregateError(
          [cleanupError, rollbackError],
          `Plugin staging cleanup and prepared directory rollback failed: ${directory}`
        )
      }
      throw cleanupError
    }
    return { generation, directory }
  }

  public async discard(generation: string): Promise<void> {
    await rm(this.directory(generation), { recursive: true, force: true })
  }

  /** 仅在启动、会话开始前回收上一进程留下的代次。 */
  public async collect(): Promise<void> {
    const directory = join(this.root, 'packages')
    await mkdir(directory, { recursive: true, mode: 0o700 })
    for (const name of await readdir(directory)) await this.discard(name)
    await rm(join(this.root, 'staging'), { recursive: true, force: true })
  }
}
