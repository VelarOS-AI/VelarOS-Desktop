import { createHash, randomUUID } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import { mkdir, open, readdir, readFile, rename, rm } from 'node:fs/promises'
import { join } from 'node:path'

import type { DesktopPluginManifest } from '@velaros/ipc'
import { t as inspect, x as extract } from 'tar'

import { AppError } from '@velaros-ai/velaros/core/error'

import { PluginLimits, PluginManifestSchema } from '../../domain/rules/PluginRules'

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

  public directory(generation: string): string {
    return join(this.root, 'packages', generation)
  }

  public manifest(directory: string): DesktopPluginManifest {
    return PluginManifestSchema.parse(
      JSON.parse(readFileSync(join(directory, 'plugin.json'), 'utf8'))
    )
  }

  public async prepare(
    manifest: DesktopPluginManifest,
    response: Response,
    expected: { size: number; sha256: string },
    signal: AbortSignal
  ): Promise<{ generation: string; directory: string }> {
    const generation = randomUUID()
    const staging = join(this.root, 'staging', generation)
    const directory = this.directory(generation)
    await mkdir(staging, { recursive: true, mode: 0o700 })
    try {
      const content = join(staging, 'content')
      await mkdir(content)
      const archive = join(staging, 'plugin.tar.gz')
      if (!response.ok || !response.body)
        throw new AppError('NETWORK', `Plugin download failed: ${response.status}`)
      const hash = createHash('sha256')
      const file = await open(archive, 'wx', 0o600)
      let bytes = 0
      try {
        for await (const chunk of response.body) {
          signal.throwIfAborted()
          bytes += chunk.length
          if (bytes > expected.size)
            throw new AppError('LIMIT', 'Plugin archive exceeds its declared size')
          hash.update(chunk)
          await file.writeFile(chunk)
        }
      } finally {
        await file.close()
      }
      if (bytes !== expected.size || hash.digest('hex') !== expected.sha256)
        throw new AppError('VALIDATION', 'Plugin archive checksum or size mismatch')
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
            !path ||
            path.includes('\\') ||
            path.includes(':') ||
            path.startsWith('/') ||
            path.split('/').some((part) => !part || part === '.' || part === '..') ||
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
      await extract({
        file: archive,
        cwd: content,
        strict: true,
        noChmod: false,
        preservePaths: false,
      })
      signal.throwIfAborted()
      const installed = this.manifest(content)
      if (JSON.stringify(installed) !== JSON.stringify(manifest))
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
