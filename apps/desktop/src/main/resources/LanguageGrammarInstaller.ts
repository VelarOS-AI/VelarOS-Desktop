import { createHash } from 'node:crypto'
import { createWriteStream } from 'node:fs'
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import type { ReadableStream as NodeReadableStream } from 'node:stream/web'
import { fileURLToPath } from 'node:url'

import { isNonBlankString, isNull,isNumber, isObject, isPresent, Log } from '@velaros/core'
import { AppError } from '@velaros/core/error'
import { asRecord } from '@velaros/core/utils/unknownJsonRecord'
import type {
  WorkbenchLanguageGrammarCatalog,
  WorkbenchLanguageGrammarInstallState,
  WorkbenchLanguageGrammarRecord,
} from '@velaros/ipc'
import {
  getPluginWorkbenchLanguageServices,
  WORKBENCH_GRAMMAR_RUNTIME_GLOBAL,
} from '@velaros/workbench/language/workbenchLanguageServices'

import { storagePathService } from '../storage/core/PathService'

/**
 * 语法产物清单（scripts/build/packageLanguageGrammars.mjs 生成，与二进制插件 manifest.json 同放
 * artifact base 根下，另用 grammars-manifest.json 名字避免冲突）。
 *
 * ```json
 * { "runtimeGlobal": "__VELAROS_CM__",
 *   "grammars": { "java": { "version": "6.0.2", "file": "grammar-java-6.0.2.js", "sha256": "…", "size": 123 } } }
 * ```
 */
interface GrammarManifestEntry {
  version: string
  file: string
  sha256: string
  size: number
}

/** 已装语法的本地元数据（安装时写入 <id>/meta.json）。 */
interface InstalledGrammarMeta {
  version: string
  sha256: string
}

const GrammarManifestFile = 'grammars-manifest.json'
const GrammarEntryFile = 'index.js'
const GrammarMetaFile = 'meta.json'

const DefaultArtifactBase =
  'https://github.com/Error-Zhang/VelarOS-Desktop/releases/latest/download'

/** 可下载语法 id 集（来自 workbenchLanguageServices 的 plugin 服务：java/cpp/go/rust）。 */
const KnownGrammarIds: readonly string[] = getPluginWorkbenchLanguageServices().map(
  (service) => service.id
)

interface LanguageGrammarInstallerDependencies {
  installRoot?: () => string
  artifactBase?: () => string
  fetchImpl?: typeof fetch
  now?: () => number
}

type ChangeListener = () => void

/**
 * Workbench 语法插件（Java/C++/Go/Rust 等非内置 CodeMirror 语法）下载安装器。
 *
 * install(id)：拉取 manifest → 流式下载单个 JS 产物（进度）→ sha256 校验 → 原子写入
 * <installRoot>/<id>/index.js（+ meta.json）。渲染进程经 velaros-grammar:// 协议加载该文件。
 * 全程状态经 subscribe 推送。
 */
class LanguageGrammarInstaller {
  private readonly log = Log.tag('LanguageGrammarInstaller')
  private readonly installRoot: () => string
  private readonly artifactBase: () => string
  private readonly fetchImpl: typeof fetch
  private readonly now: () => number
  private readonly states = new Map<string, WorkbenchLanguageGrammarInstallState>()
  private readonly inflight = new Map<string, Promise<void>>()
  private readonly listeners = new Set<ChangeListener>()

  constructor(dependencies: LanguageGrammarInstallerDependencies = {}) {
    this.installRoot =
      dependencies.installRoot ?? (() => storagePathService.getLanguageGrammarsDir())
    this.artifactBase =
      dependencies.artifactBase ??
      (() => process.env.VELAROS_PLUGIN_ARTIFACT_BASE?.trim() || DefaultArtifactBase)
    this.fetchImpl = dependencies.fetchImpl ?? fetch
    this.now = dependencies.now ?? Date.now
  }

  public subscribe(listener: ChangeListener): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  /** userData 下语法安装目录的绝对路径（velaros-grammar:// 协议据此读文件）。 */
  public getInstallRoot(): string {
    return this.installRoot()
  }

  /** 合成目录：静态已知 id + 本地安装状态 + 进行中安装状态。 */
  public async listCatalog(): Promise<WorkbenchLanguageGrammarCatalog> {
    const grammars: WorkbenchLanguageGrammarRecord[] = []
    for (const id of KnownGrammarIds) {
      const meta = await this.readInstalledMeta(id)
      const record: WorkbenchLanguageGrammarRecord = { id, installed: isPresent(meta) }
      if (meta) record.version = meta.version
      const install = this.states.get(id)
      if (install) record.install = install
      grammars.push(record)
    }
    return {
      generatedAt: this.now(),
      runtimeGlobal: WORKBENCH_GRAMMAR_RUNTIME_GLOBAL,
      grammars,
    }
  }

  /** 安装语法；同一 id 安装进行中时复用 Promise。 */
  public install(id: string): Promise<void> {
    if (!KnownGrammarIds.includes(id)) return Promise.reject(new AppError('VALIDATION', 'unknown-language-grammar'))
    const running = this.inflight.get(id)
    if (running) return running

    const task = this.runInstall(id)
      .catch((error) => {
        const reason = error instanceof AppError ? error.message : 'install-failed'
        this.log.warn('语法插件安装失败', { id, error })
        this.setState(id, { phase: 'failed', error: reason })
      })
      .finally(() => {
        this.inflight.delete(id)
      })
    this.inflight.set(id, task)
    return task
  }

  private async runInstall(id: string): Promise<void> {
    this.setState(id, { phase: 'downloading' })

    const artifact = await this.resolveArtifact(id)
    const root = this.installRoot()
    const stagingDir = join(root, `.staging-${id}-${this.now()}`)
    const stagingFile = join(stagingDir, GrammarEntryFile)

    try {
      await mkdir(stagingDir, { recursive: true })
      await this.downloadArtifact(id, artifact, stagingFile)

      this.setState(id, { phase: 'verifying' })
      await this.verifyChecksum(stagingFile, artifact.sha256)

      const meta: InstalledGrammarMeta = { version: artifact.version, sha256: artifact.sha256 }
      await writeFile(join(stagingDir, GrammarMetaFile), `${JSON.stringify(meta)}\n`)

      const targetDir = join(root, id)
      await rm(targetDir, { recursive: true, force: true })
      await rename(stagingDir, targetDir)

      this.clearState(id)
    } finally {
      await rm(stagingDir, { recursive: true, force: true }).catch(() => undefined /* arch-guard:silent-catch-ok 尽力清理暂存目录，删除失败非致命 */)
    }
  }

  private async resolveArtifact(id: string): Promise<GrammarManifestEntry & { url: URL }> {
    const base = this.normalizedBase()
    const manifestUrl = new URL(GrammarManifestFile, base)
    const raw = await this.readTextResource(manifestUrl)
    const grammars = asRecord(asRecord(JSON.parse(raw))?.grammars)
    const entry = grammars?.[id]
    if (!isObject(entry)) throw new AppError('VALIDATION', 'grammar-manifest-missing-entry')

    const file = (entry as Record<string, unknown>).file
    const sha256 = (entry as Record<string, unknown>).sha256
    const version = (entry as Record<string, unknown>).version
    const size = (entry as Record<string, unknown>).size
    if (!isNonBlankString(file) || !isNonBlankString(sha256)) {
      throw new AppError('VALIDATION', 'grammar-manifest-invalid')
    }

    return {
      file,
      sha256,
      version: isNonBlankString(version) ? version : '0.0.0',
      size: isNumber(size) ? size : 0,
      url: new URL(file, base),
    }
  }

  private normalizedBase(): string {
    const base = this.artifactBase()
    return base.endsWith('/') ? base : `${base}/`
  }

  private async readTextResource(url: URL): Promise<string> {
    if (url.protocol === 'file:') {
      try {
        return await readFile(fileURLToPath(url), 'utf8')
      } catch {
        throw new AppError('VALIDATION', 'grammar-manifest-unavailable')
      }
    }
    const response = await this.fetchImpl(url).catch(() => null)
    if (!response?.ok) throw new AppError('VALIDATION', 'grammar-manifest-unavailable')
    return response.text()
  }

  private async downloadArtifact(
    id: string,
    artifact: { url: URL; size: number },
    targetPath: string
  ): Promise<void> {
    if (artifact.url.protocol === 'file:') {
      const source = await readFile(fileURLToPath(artifact.url)).catch(() => null)
      if (isNull(source)) throw new AppError('VALIDATION', 'grammar-artifact-unavailable')
      await writeFile(targetPath, source)
      return
    }

    const response = await this.fetchImpl(artifact.url).catch(() => null)
    if (!response?.ok || !response.body) {
      throw new AppError('VALIDATION', 'grammar-artifact-unavailable')
    }

    const contentLength = Number.parseInt(response.headers.get('content-length') ?? '', 10)
    const totalBytes =
      Number.isFinite(contentLength) && contentLength > 0 ? contentLength : artifact.size
    let receivedBytes = 0
    let lastPercent = -1
    const setState = this.setState.bind(this)

    async function* countProgress(chunks: AsyncIterable<Buffer>) {
      for await (const chunk of chunks) {
        receivedBytes += chunk.length
        if (totalBytes > 0) {
          const percent = Math.min(100, Math.floor((receivedBytes / totalBytes) * 100))
          if (percent !== lastPercent) {
            lastPercent = percent
            setState(id, { phase: 'downloading', percent })
          }
        }
        yield chunk
      }
    }

    await pipeline(
      Readable.fromWeb(response.body as NodeReadableStream),
      countProgress,
      createWriteStream(targetPath)
    )
  }

  private async verifyChecksum(filePath: string, expected: string): Promise<void> {
    const buffer = await readFile(filePath)
    const actual = createHash('sha256').update(buffer).digest('hex')
    if (actual !== expected.trim().toLowerCase()) {
      throw new AppError('VALIDATION', 'grammar-checksum-mismatch')
    }
  }

  private async readInstalledMeta(id: string): Promise<Nullable<InstalledGrammarMeta>> {
    const root = this.installRoot()
    const entryPath = join(root, id, GrammarEntryFile)
    const metaPath = join(root, id, GrammarMetaFile)
    const [entry, metaRaw] = await Promise.all([
      readFile(entryPath).then(() => true, () => false),
      readFile(metaPath, 'utf8').catch(() => null),
    ])
    if (!entry) return null
    if (!metaRaw) return { version: '0.0.0', sha256: '' }
    try {
      const parsed = JSON.parse(metaRaw) as InstalledGrammarMeta
      return { version: parsed.version ?? '0.0.0', sha256: parsed.sha256 ?? '' }
    } catch {
      return { version: '0.0.0', sha256: '' }
    }
  }

  private setState(id: string, state: WorkbenchLanguageGrammarInstallState): void {
    this.states.set(id, state)
    this.notify()
  }

  private clearState(id: string): void {
    this.states.delete(id)
    this.notify()
  }

  private notify(): void {
    for (const listener of this.listeners) {
      try {
        listener()
      } catch (error) {
        this.log.warn('语法插件安装状态监听器异常', { error })
      }
    }
  }
}

/** 进程级单例：WorkbenchIpc 注册下载 IPC，velaros-grammar:// 协议据其安装根读文件。 */
const languageGrammarInstaller = new LanguageGrammarInstaller()

export {
  LanguageGrammarInstaller,
  languageGrammarInstaller,
  type LanguageGrammarInstallerDependencies,
}
