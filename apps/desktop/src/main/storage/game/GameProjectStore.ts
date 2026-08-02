import { createHash, randomUUID } from 'node:crypto'
import { existsSync, lstatSync, readFileSync, realpathSync } from 'node:fs'
import {
  lstat,
  mkdir,
  open,
  readdir,
  readFile,
  realpath,
  rename,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'

import { isNotNull, isNull, isPlainObject } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import {
  type GameManifestDocument,
  type GameManifestDocumentChange,
  type GameManifestDocumentStore,
  GameProjectFileName,
  type GameProjectOverview,
  summarizeGameProject,
} from '@velaros-ai/game/composition'

const MaxManifestBytes = 5 * 1024 * 1024
/** 清单扫描的条目上界；越界当场失败，绝不静默少扫（少扫 = 多一份同 id 清单）。 */
const MaxScannedEntries = 100_000
const IgnoredScanDirectories = new Set([
  'build',
  'coverage',
  'dist',
  'node_modules',
  'out',
  'target',
  'vendor',
])

function isInsideRoot(root: string, candidate: string): boolean {
  const pathFromRoot = relative(root, candidate)
  return (
    pathFromRoot === '' ||
    (!pathFromRoot.startsWith(`..${sep}`) && pathFromRoot !== '..' && !isAbsolute(pathFromRoot))
  )
}

function toProjectPath(root: string, absolutePath: string): string {
  return relative(root, absolutePath).split(sep).join('/')
}

function revisionFor(text: string): string {
  return createHash('sha256').update(text).digest('hex')
}

/**
 * 工程根的三态，**刻意不折叠成 `Source | null`**。
 *
 * 三态各对应一种失败方向：`ready` 正常；`bootstrap` = 目录在、工程清单还没建（首次进入 game
 * 空间的常态，语义编辑器必须可用才能自举）；`null` = 清单在但不可信（非普通文件 / 符号链接 /
 * 超体量 / 越界），此时整套 game 能力 fail-closed。折叠后两种情形长得一样，于是「还没建」
 * 会被当成「不可信」拒掉——那正是 game 空间实际不可用的根因之一。
 */
type DesktopGameProjectSource =
  | {
      readonly status: 'ready'
      readonly documents: DesktopGameManifestDocumentStore
      readonly projectFile: string
      readonly projectRoot: string
      readonly projectText: string
    }
  | {
      readonly status: 'bootstrap'
      readonly documents: DesktopGameManifestDocumentStore
      readonly projectFile: string
      readonly projectRoot: string
    }

class DesktopGameManifestDocumentStore implements GameManifestDocumentStore {
  private readonly realRoot: string

  public constructor(projectRoot: string) {
    this.realRoot = realpathSync(projectRoot)
  }

  public async read(path: string): Promise<GameManifestDocument | null> {
    let absolutePath: string
    try {
      absolutePath = await this.resolveExisting(path)
    } catch (error) {
      if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return null
      throw error
    }
    const text = await readFile(absolutePath, 'utf8')
    if (Buffer.byteLength(text) > MaxManifestBytes) {
      throw new AppError('VALIDATION', `游戏清单 ${path} 超过 ${MaxManifestBytes} bytes 上限。`)
    }
    return {
      path,
      text,
      revision: revisionFor(text),
    }
  }

  public async listManifests(): Promise<readonly GameManifestDocument[]> {
    const paths: string[] = []
    await this.collectManifestPaths(this.realRoot, paths, { visited: 0 })
    const documents = await Promise.all(paths.sort().map((path) => this.read(path)))
    return documents.filter((document): document is GameManifestDocument => document !== null)
  }

  public async writeBatch(changes: readonly GameManifestDocumentChange[]): Promise<void> {
    const duplicatePaths = new Set<string>()
    const seen = new Set<string>()
    for (const change of changes) {
      if (seen.has(change.path)) duplicatePaths.add(change.path)
      seen.add(change.path)
    }
    if (duplicatePaths.size > 0) {
      throw new AppError(
        'VALIDATION',
        `同一批游戏清单写入包含重复路径：${[...duplicatePaths].join(', ')}`
      )
    }

    const prepared = await Promise.all(
      changes.map(async (change) => {
        if (Buffer.byteLength(change.text) > MaxManifestBytes) {
          throw new AppError(
            'VALIDATION',
            `游戏清单 ${change.path} 超过 ${MaxManifestBytes} bytes 上限。`
          )
        }
        // 创建档（编辑器自举首批）：目标必须不存在，`previousText` 为 null，回滚 = 删除。
        // revision 不参与比对——`create` 本身就是「以不存在为前提」的更强断言。
        if (change.create) {
          const absolutePath = await this.resolveForCreate(change.path)
          return {
            ...change,
            absolutePath,
            previousText: null,
            temporaryPath: join(
              dirname(absolutePath),
              `.${basename(absolutePath)}.${randomUUID()}.game-tmp`
            ),
          }
        }
        const absolutePath = await this.resolveExisting(change.path)
        const metadata = await lstat(absolutePath)
        if (!metadata.isFile() || metadata.isSymbolicLink()) {
          throw new AppError('PERMISSION', `游戏清单写入只接受工程根内的普通文件：${change.path}`)
        }
        const previousText = await readFile(absolutePath, 'utf8')
        const actualRevision = revisionFor(previousText)
        if (actualRevision !== change.expectedRevision) {
          throw new AppError(
            'VALIDATION',
            `游戏清单 revision 冲突：${change.path} 已被其他编辑修改；请重读后再试。`,
            undefined,
            {
              path: change.path,
              expectedRevision: change.expectedRevision,
              actualRevision,
            }
          )
        }
        return {
          ...change,
          absolutePath,
          previousText,
          temporaryPath: join(
            dirname(absolutePath),
            `.${basename(absolutePath)}.${randomUUID()}.game-tmp`
          ),
        }
      })
    )

    const applied: typeof prepared = []
    try {
      await Promise.all(
        prepared.map((entry) =>
          writeFile(entry.temporaryPath, entry.text, {
            encoding: 'utf8',
            flag: 'wx',
          })
        )
      )
      for (const entry of prepared) {
        // 创建档在这一步复检「仍然不存在」：从 prepare 到 commit 之间有人抢先建了同名文件时，
        // rename 会静默覆盖它。缺这一条就等于把创建语义降级成覆盖写。
        if (isNull(entry.previousText)) {
          await this.assertPathAbsent(entry.absolutePath, entry.path)
          continue
        }
        const latestRevision = revisionFor(await readFile(entry.absolutePath, 'utf8'))
        if (latestRevision !== entry.expectedRevision) {
          throw new AppError(
            'VALIDATION',
            `游戏清单 revision 冲突：${entry.path} 在提交前再次发生变化；本批次未写入。`,
            undefined,
            {
              path: entry.path,
              expectedRevision: entry.expectedRevision,
              actualRevision: latestRevision,
            }
          )
        }
      }
      for (const entry of prepared) {
        await rename(entry.temporaryPath, entry.absolutePath)
        applied.push(entry)
      }
    } catch (error) {
      for (const entry of applied.reverse()) {
        // 回滚方向按 prepare 期记录的前态决定：创建档删掉，覆盖档还原原文。
        const rollback = isNull(entry.previousText)
          ? rm(entry.absolutePath, { force: true })
          : this.atomicRestore(entry.absolutePath, entry.previousText)
        await rollback.catch(() => undefined)
      }
      throw error
    } finally {
      await Promise.all(
        prepared.map((entry) => rm(entry.temporaryPath, { force: true }).catch(() => undefined))
      )
    }
  }

  private async resolveExisting(projectPath: string): Promise<string> {
    if (isAbsolute(projectPath)) {
      throw new AppError('PERMISSION', `游戏清单路径必须相对工程根：${projectPath}`)
    }
    const candidate = resolve(this.realRoot, projectPath)
    if (!isInsideRoot(this.realRoot, candidate)) {
      throw new AppError('PERMISSION', `游戏清单路径越过工程根：${projectPath}`)
    }
    await this.assertNoSymbolicLinks(candidate, projectPath)
    const resolvedPath = await realpath(candidate)
    if (!isInsideRoot(this.realRoot, resolvedPath)) {
      throw new AppError('PERMISSION', `游戏清单符号链接越过工程根：${projectPath}`)
    }
    return resolvedPath
  }

  /**
   * 解析一个**尚不存在**的清单路径，并把缺失的父目录逐段建好。
   *
   * 安全边界与 {@link resolveExisting} 逐条对齐（相对路径、限根、逐段拒符号链接、体量上限在
   * 调用方），只把「必须已存在」换成「必须不存在」——创建语义没法借用 `realpath`（它对缺席
   * 路径直接 ENOENT）。目录逐段 `mkdir` 后立刻 `lstat` 复核，避免中途被换成符号链接。
   */
  private async resolveForCreate(projectPath: string): Promise<string> {
    if (isAbsolute(projectPath)) {
      throw new AppError('PERMISSION', `游戏清单路径必须相对工程根：${projectPath}`)
    }
    const candidate = resolve(this.realRoot, projectPath)
    if (!isInsideRoot(this.realRoot, candidate)) {
      throw new AppError('PERMISSION', `游戏清单路径越过工程根：${projectPath}`)
    }
    const segments = relative(this.realRoot, candidate).split(sep).filter(Boolean)
    let current = this.realRoot
    for (const segment of segments.slice(0, -1)) {
      current = join(current, segment)
      try {
        await mkdir(current)
      } catch (error) {
        if (!(error instanceof Error) || !('code' in error) || error.code !== 'EEXIST') throw error
      }
      const metadata = await lstat(current)
      if (!metadata.isDirectory() || metadata.isSymbolicLink()) {
        throw new AppError('PERMISSION', `游戏清单目录不得经过符号链接或非目录路径：${projectPath}`)
      }
    }
    await this.assertPathAbsent(candidate, projectPath)
    return candidate
  }

  /** 断言路径此刻不存在；存在即拒绝（创建语义不覆盖既有文件，也不跟随符号链接）。 */
  private async assertPathAbsent(candidate: string, projectPath: string): Promise<void> {
    try {
      await lstat(candidate)
    } catch (error) {
      if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return
      throw error
    }
    throw new AppError(
      'VALIDATION',
      `游戏清单 ${projectPath} 已存在；本次写入声明为创建，不覆盖既有文件。`
    )
  }

  private async assertNoSymbolicLinks(candidate: string, projectPath: string): Promise<void> {
    const pathFromRoot = relative(this.realRoot, candidate)
    let current = this.realRoot
    for (const segment of pathFromRoot.split(sep).filter(Boolean)) {
      current = join(current, segment)
      if (!(await lstat(current)).isSymbolicLink()) continue
      throw new AppError('PERMISSION', `游戏清单路径不得经过符号链接：${projectPath}`)
    }
  }

  /**
   * 工程内清单的有界遍历。
   *
   * 扫描面必须与「模型能把 `.scene.json` / `.prefab.json` 写到哪里」一致——它调 `project:edit`
   * 时并不受 `scenes/` `prefabs/` 约束（真机就写在了 `levels/`），只扫两个固定目录等于
   * 让「一个 id 只有一个载体」这条不变量在半个工程里失效。
   *
   * 三条边界：`entry.isDirectory()` 对符号链接为假，所以不跟随链接；依赖/构建/点开头目录整段
   * 跳过；条目总数越界当场失败——**宁可报「工程太大、判不了」也不静默少扫一半**（少扫的后果
   * 正是凭空多出一份同 id 清单）。
   */
  private async collectManifestPaths(
    directoryPath: string,
    output: string[],
    budget: { visited: number }
  ): Promise<void> {
    for (const entry of await readdir(directoryPath, { withFileTypes: true })) {
      budget.visited += 1
      if (budget.visited > MaxScannedEntries) {
        throw new AppError(
          'VALIDATION',
          `游戏工程根内的文件超过 ${MaxScannedEntries} 个，无法判定清单 id 是否唯一；请把游戏工程收进更小的目录再重试。`
        )
      }
      const absolutePath = join(directoryPath, entry.name)
      if (entry.isDirectory()) {
        if (entry.name.startsWith('.') || IgnoredScanDirectories.has(entry.name)) continue
        await this.collectManifestPaths(absolutePath, output, budget)
        continue
      }
      if (
        entry.isFile() &&
        (entry.name.endsWith('.prefab.json') || entry.name.endsWith('.scene.json'))
      ) {
        output.push(toProjectPath(this.realRoot, absolutePath))
      }
    }
  }

  private async atomicRestore(path: string, text: string): Promise<void> {
    const temporaryPath = join(dirname(path), `.${basename(path)}.${randomUUID()}.game-rollback`)
    await writeFile(temporaryPath, text, { encoding: 'utf8', flag: 'wx' })
    await rename(temporaryPath, path)
  }
}

/**
 * 内置静态服务的文件端口 —— **它只读「清单声明过的那几条路径」，边界仍在本仓这一侧**。
 *
 * 「哪些路径被声明过」由 `@velaros-ai/game` 的内置服务按清单算（那是领域判断，进包）；
 * 「这条路径能不能读」由这里判（限根 / 逐段拒符号链接 / 只读普通文件 / 体量上限）。两边都
 * 收窄一次是刻意的纵深：包那侧算错一格也读不出工程外的东西，宿主这侧放宽一格也拿不到
 * 没被声明的文件。
 *
 * 复用 {@link DesktopGameManifestDocumentStore.read} 的路径解析而不是另写一套：那套解析
 * 已经在清单读写上服役并踩平过符号链接与越根，两套判据必然漂。
 */
function createDesktopGameFileReader(
  projectRoot: string
): (projectPath: string) => Promise<Nullable<Uint8Array>> {
  const realRoot = realpathSync(projectRoot)
  return async (projectPath: string): Promise<Nullable<Uint8Array>> => {
    if (isAbsolute(projectPath)) {
      throw new AppError('PERMISSION', `游戏资产路径必须相对工程根：${projectPath}`)
    }
    const candidate = resolve(realRoot, projectPath)
    if (!isInsideRoot(realRoot, candidate)) {
      throw new AppError('PERMISSION', `游戏资产路径越过工程根：${projectPath}`)
    }
    let current = realRoot
    for (const segment of relative(realRoot, candidate).split(sep).filter(Boolean)) {
      current = join(current, segment)
      let metadata
      try {
        metadata = await lstat(current)
      } catch (error) {
        if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return null
        throw error
      }
      if (metadata.isSymbolicLink()) {
        throw new AppError('PERMISSION', `游戏资产路径不得经过符号链接：${projectPath}`)
      }
      if (current === candidate && !metadata.isFile()) {
        throw new AppError('PERMISSION', `游戏资产只接受工程根内的普通文件：${projectPath}`)
      }
      if (current !== candidate && !metadata.isDirectory()) {
        throw new AppError('PERMISSION', `游戏资产路径经过非目录段：${projectPath}`)
      }
    }
    return new Uint8Array(await readFile(candidate))
  }
}

function loadDesktopGameProjectSource(
  requestedProjectRoot: string
): DesktopGameProjectSource | null {
  const projectRoot = realpathSync(requestedProjectRoot)
  const projectFile = join(projectRoot, GameProjectFileName)
  if (!existsSync(projectFile))
    return {
      status: 'bootstrap',
      projectRoot,
      projectFile,
      documents: new DesktopGameManifestDocumentStore(projectRoot),
    }
  const projectMetadata = lstatSync(projectFile)
  if (!projectMetadata.isFile() || projectMetadata.isSymbolicLink()) return null
  const realProjectFile = realpathSync(projectFile)
  if (!isInsideRoot(projectRoot, realProjectFile)) return null
  const projectText = readFileSync(realProjectFile, 'utf8')
  if (Buffer.byteLength(projectText) > MaxManifestBytes) return null
  return {
    status: 'ready',
    projectRoot,
    projectFile,
    projectText,
    documents: new DesktopGameManifestDocumentStore(projectRoot),
  }
}

/**
 * 舞台读工程摘要的结果 —— **「没有」与「坏了」分开回**。
 *
 * 上一版这个函数回 `Nullable<GameProjectOverview>`，于是两件完全不同的事被压成同一个 null：
 * 目录里根本没有 `game.project.json`（下一步是建一份），和清单在、但少个逗号/不合 schema
 * （下一步是修它）。舞台拿到 null 只会说前者——对后者而言那句话事实是错的，给出的下一步
 * 也做不成，而启动键同时被藏起来且不说原因。
 */
type DesktopGameProjectOverviewRead =
  | { readonly manifest: 'missing' }
  | { readonly manifest: 'unreadable' }
  | { readonly manifest: 'ready'; readonly overview: GameProjectOverview }

/**
 * 读一份**只读**工程摘要给舞台用。
 *
 * 领域解析全在 `@velaros-ai/game` 里（薄壳可拆铁律：壳只做端口适配，不复制 schema 知识），
 * 这里只负责「把工程根上的文本捞出来」并如实回答清单处于哪一档。任何一步读不通都不回
 * 半份摘要——`ready` 档的每个字段都可信，其余两档一个字段都不给。
 */
async function readDesktopGameProjectOverview(
  projectRoot: string
): Promise<DesktopGameProjectOverviewRead> {
  let source: Nullable<DesktopGameProjectSource>
  try {
    source = loadDesktopGameProjectSource(projectRoot)
  } catch {
    // arch-guard:silent-catch-ok 工程根本身不可解析：清单文件在不在决定这是「没有」还是「坏了」。
    return { manifest: hasDesktopGameProjectManifest(projectRoot) ? 'unreadable' : 'missing' }
  }
  // null = 清单文件在，但不可信（软链 / 越界 / 超限）——那是坏，不是没有。
  if (!source) return { manifest: 'unreadable' }
  if (source.status !== 'ready') return { manifest: 'missing' }
  try {
    const sceneDocuments = await source.documents.listManifests()
    const overview = summarizeGameProject({ projectText: source.projectText, sceneDocuments })
    return isNotNull(overview) ? { manifest: 'ready', overview } : { manifest: 'unreadable' }
  } catch {
    // arch-guard:silent-catch-ok 清单扫描越界/读失败同样按「清单读不出来」处理。
    return { manifest: 'unreadable' }
  }
}

async function prepareDesktopGameArtifactRoot(
  projectRoot: string,
  artifactRoot: string
): Promise<void> {
  const requestedRoot = resolve(projectRoot)
  const requestedArtifactRoot = resolve(artifactRoot)
  if (
    !isInsideRoot(requestedRoot, requestedArtifactRoot) ||
    requestedArtifactRoot === requestedRoot
  ) {
    throw new AppError('PERMISSION', `游戏产物目录必须位于工程根内：${artifactRoot}`)
  }
  const realRoot = await realpath(projectRoot)
  const candidate = resolve(realRoot, relative(requestedRoot, requestedArtifactRoot))

  let current = realRoot
  for (const segment of relative(realRoot, candidate).split(sep).filter(Boolean)) {
    current = join(current, segment)
    try {
      await mkdir(current)
    } catch (error) {
      if (!(error instanceof Error) || !('code' in error) || error.code !== 'EEXIST') throw error
    }
    const metadata = await lstat(current)
    if (!metadata.isDirectory() || metadata.isSymbolicLink()) {
      throw new AppError('PERMISSION', `游戏产物目录不得经过符号链接或非目录路径：${artifactRoot}`)
    }
  }

  const resolvedArtifactRoot = await realpath(candidate)
  if (!isInsideRoot(realRoot, resolvedArtifactRoot)) {
    throw new AppError('PERMISSION', `游戏产物目录越过工程根：${artifactRoot}`)
  }
}

/**
 * dev server 命令的**开跑前**体检 —— 用一次读盘换掉一次 60 秒静默超时。
 *
 * 判据（第六轮，真机第一手）：`game.project.json` 的 `dev.server.command` 缺省是 `bun run dev`，
 * 而语义编辑器建出来的工程只有清单文件——没有 `package.json` 就没有 `dev` 脚本，进程 50ms 就退，
 * 宿主却还在盯着日志等满 60 秒，最后回一句「游戏编译失败：等待游戏 dev server 就绪超时」。
 * 一个 60 秒的静默超时是最贵的失败形态，而这一档在开跑前就能确定地判出来。
 *
 * 只回事实，不下判决（判决在 GameTools 的 `assertDevCommandRunnable` 里，因为文案是给模型看的）。
 * 读不到 / 读坏 package.json 一律当「没有可校验的脚本表」，绝不因为体检本身失败而拦住启动。
 */
interface DesktopGameDevCommandProbe {
  readonly hasPackageManifest: boolean
  readonly hasNodeModules: boolean
  readonly scriptNames: readonly string[]
}

async function probeDesktopGameDevCommand(
  projectRoot: string
): Promise<DesktopGameDevCommandProbe> {
  const manifestPath = join(projectRoot, 'package.json')
  let manifestText: Nullable<string> = null
  try {
    manifestText = await readFile(manifestPath, 'utf8')
  } catch {
    // arch-guard:silent-catch-ok 读不到即「没有 package.json」，由调用方决定说什么。
  }
  const hasNodeModules = await lstat(join(projectRoot, 'node_modules'))
    .then((metadata) => metadata.isDirectory())
    .catch(() => false)
  if (isNull(manifestText)) return { hasPackageManifest: false, hasNodeModules, scriptNames: [] }

  let scripts: unknown
  try {
    scripts = (JSON.parse(manifestText) as { scripts?: unknown }).scripts
  } catch {
    // arch-guard:silent-catch-ok package.json 坏了不是本工具该断言的事；当作脚本表未知。
    return { hasPackageManifest: true, hasNodeModules, scriptNames: [] }
  }
  const scriptNames = isPlainObject(scripts) ? Object.keys(scripts) : []
  return { hasPackageManifest: true, hasNodeModules, scriptNames }
}

async function readDesktopGameLogTail(path: string, maxBytes: number): Promise<string> {
  try {
    const metadata = await stat(path)
    const length = Math.min(maxBytes, metadata.size)
    const handle = await open(path, 'r')
    try {
      const buffer = Buffer.alloc(length)
      await handle.read(buffer, 0, length, Math.max(0, metadata.size - length))
      return buffer.toString('utf8')
    } finally {
      await handle.close()
    }
  } catch {
    return ''
  }
}

/**
 * 工程清单此刻在不在 —— **给「run 内档位复检」用的廉价探针**。
 *
 * 与 {@link loadDesktopGameProjectSource} 分开是刻意的：那个函数要 realpath + lstat + 读全文
 * 算指纹，而复检发生在每次访问 `ctx.game` 时（自举档一轮可能几十次）。这里只回答一个布尔，
 * 真正的重建仍走完整装载。判据在 GameTools 的门面注释里。
 */
function hasDesktopGameProjectManifest(projectRoot: string): boolean {
  try {
    return existsSync(join(realpathSync(projectRoot), GameProjectFileName))
  } catch {
    // arch-guard:silent-catch-ok 工程根消失/不可解析一律按「没有工程清单」处理，由完整装载 fail-closed。
    return false
  }
}

export {
  createDesktopGameFileReader,
  hasDesktopGameProjectManifest,
  loadDesktopGameProjectSource,
  prepareDesktopGameArtifactRoot,
  probeDesktopGameDevCommand,
  readDesktopGameLogTail,
  readDesktopGameProjectOverview,
}
export type { DesktopGameDevCommandProbe, DesktopGameProjectSource }
