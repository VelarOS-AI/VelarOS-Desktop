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

import { isNull } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import {
  type GameManifestDocument,
  type GameManifestDocumentChange,
  type GameManifestDocumentStore,
  GameProjectFileName,
} from '@velaros-ai/game/composition'

const MaxManifestBytes = 5 * 1024 * 1024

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

  public async list(directory: 'prefabs'): Promise<readonly GameManifestDocument[]> {
    let directoryPath: string
    try {
      directoryPath = await this.resolveExisting(directory)
    } catch (error) {
      if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return []
      throw error
    }
    const paths: string[] = []
    await this.collectManifestPaths(directoryPath, paths)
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
        const rollback =
          isNull(entry.previousText)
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
        throw new AppError(
          'PERMISSION',
          `游戏清单目录不得经过符号链接或非目录路径：${projectPath}`
        )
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

  private async collectManifestPaths(directoryPath: string, output: string[]): Promise<void> {
    for (const entry of await readdir(directoryPath, { withFileTypes: true })) {
      const absolutePath = join(directoryPath, entry.name)
      if (entry.isDirectory()) {
        await this.collectManifestPaths(absolutePath, output)
        continue
      }
      if (entry.isFile() && entry.name.endsWith('.prefab.json')) {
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
  hasDesktopGameProjectManifest,
  loadDesktopGameProjectSource,
  prepareDesktopGameArtifactRoot,
  readDesktopGameLogTail,
}
export type { DesktopGameProjectSource }
