import { constants, type Dirent } from 'node:fs'
import { access, readdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, dirname, isAbsolute, join } from 'node:path'

import { app } from 'electron'
import { execa } from 'execa'

import { VelarSailIconDataUrl } from '@shared/constants/brandIcon'
import {
  type SystemDefaultEditorDefinition,
  SystemDefaultEditorDefinitions,
  SystemDefaultEditorLightId,
  SystemDefaultEditorSystemId,
} from '@shared/constants/defaultEditor'
import type { SystemDefaultEditorOption } from '@shared/types'
import { platformCompatibility } from '@shared/utils/PlatformCompatibilityHelper'

import type { ShellEnvService } from '../../../storage/core/ShellEnv'

const DarwinApplicationSearchTimeoutMs = 2_500
const DarwinApplicationDirectoryScanDepth = 2
const MissingPathErrorCodes = new Set(['ENOENT', 'ENOTDIR'])

function isMissingPathError(error: unknown): boolean {
  if (!(error instanceof Error) || !('code' in error)) {
    return false
  }

  const code = (error as NodeJS.ErrnoException).code
  return isString(code) && MissingPathErrorCodes.has(code)
}

/**
 * 系统默认编辑器存储。
 *
 * 负责探测内置编辑器定义是否可用，包括 macOS 应用包、命令行入口和图标。
 * 探测结果会缓存在 Promise 中，避免系统设置面板频繁触发磁盘/metadata 查询。
 */
class DefaultEditorStore {
  private readonly log = Log.tag('DefaultEditorStore')
  private cachedOptions: Nullable<Promise<SystemDefaultEditorOption[]>> = null

  constructor(private readonly shellEnvService: ShellEnvService) {}

  /** 列出可用默认编辑器选项。 */
  public async listDefaultEditors(): Promise<SystemDefaultEditorOption[]> {
    if (!this.cachedOptions) {
      this.cachedOptions = this.loadDefaultEditors()
    }

    return this.cachedOptions
  }

  /** 加载所有编辑器定义，并过滤掉不可显示或不可用的编辑器。 */
  private async loadDefaultEditors(): Promise<SystemDefaultEditorOption[]> {
    const shellEnv = await this.loadShellEnv()
    const options = await Promise.all(
      SystemDefaultEditorDefinitions.map((definition) =>
        this.inspectDefaultEditor(definition, shellEnv)
      )
    )

    return options.filter((option) => option.id !== SystemDefaultEditorSystemId && option.available)
  }

  /** 检查单个编辑器是否可用，并尽量读取图标。 */
  private async inspectDefaultEditor(
    definition: SystemDefaultEditorDefinition,
    shellEnv: NodeJS.ProcessEnv
  ): Promise<SystemDefaultEditorOption> {
    if (
      definition.id === SystemDefaultEditorSystemId ||
      definition.id === SystemDefaultEditorLightId
    ) {
      return {
        id: definition.id,
        label: definition.label,
        available: true,
        applicationPath: null,
        commandPath: null,
        iconDataUrl: definition.id === SystemDefaultEditorLightId ? VelarSailIconDataUrl : null,
      }
    }

    const applicationPath = definition.darwinApplication
      ? await this.findDarwinApplicationPath(definition.darwinApplication)
      : null
    const commandPath = definition.command
      ? await this.resolveCommandPath(definition.command, shellEnv)
      : null
    const iconPath = applicationPath ?? commandPath

    return {
      id: definition.id,
      label: definition.label,
      available: !!applicationPath || !!commandPath,
      applicationPath,
      commandPath,
      iconDataUrl: iconPath ? await this.loadIconDataUrl(iconPath) : null,
    }
  }

  /** 获取登录 shell 环境；失败时回退到当前进程环境。 */
  private async loadShellEnv(): Promise<NodeJS.ProcessEnv> {
    try {
      return await this.shellEnvService.getShellEnv()
    } catch (error) {
      this.log.debug('读取 shell 环境以检测默认编辑器失败', { error })
      return { ...process.env }
    }
  }

  /**
   * 查找 macOS 应用包路径。
   *
   * 先查常见目录，再用 metadata 命令补充系统索引里的应用位置。
   */
  private async findDarwinApplicationPath(applicationName: string): Promise<Nullable<string>> {
    const bundleName = `${applicationName}.app`
    const candidatePaths = platformCompatibility.getDarwinApplicationSearchPaths(
      applicationName,
      homedir()
    )

    for (const candidatePath of candidatePaths) {
      if (await this.pathExists(candidatePath)) {
        return candidatePath
      }
    }

    const scannedPath = await this.findDarwinApplicationInSearchRoots(
      bundleName,
      applicationName,
      Array.from(new Set(candidatePaths.map((candidatePath) => dirname(candidatePath))))
    )
    if (scannedPath) {
      return scannedPath
    }

    return this.findDarwinApplicationWithMetadata(bundleName)
  }

  /** 在常见应用目录内浅层扫描应用包，覆盖 Toolbox/自定义子目录安装。 */
  private async findDarwinApplicationInSearchRoots(
    bundleName: string,
    applicationName: string,
    searchRoots: string[]
  ): Promise<Nullable<string>> {
    for (const searchRoot of searchRoots) {
      const match = await this.findDarwinApplicationInDirectory(
        searchRoot,
        bundleName,
        applicationName,
        0
      )
      if (match) {
        return match
      }
    }

    return null
  }

  /** 在目录内查找应用包；优先精确匹配，其次接受同名前缀应用。 */
  private async findDarwinApplicationInDirectory(
    directory: string,
    bundleName: string,
    applicationName: string,
    depth: number
  ): Promise<Nullable<string>> {
    let entries: Dirent[]
    try {
      entries = await readdir(directory, { withFileTypes: true })
    } catch (error) {
      if (!isMissingPathError(error)) {
        this.log.debug('扫描默认编辑器应用目录失败', { directory, error })
      }
      return null
    }

    let prefixMatch: Nullable<string> = null
    const childDirectories: string[] = []

    for (const entry of entries) {
      const entryPath = join(directory, entry.name)
      const isDirectoryLike = entry.isDirectory() || entry.isSymbolicLink()
      if (!isDirectoryLike) {
        continue
      }

      if (entry.name === bundleName) {
        return entryPath
      }

      if (this.isDarwinApplicationBundleNameMatch(entry.name, applicationName)) {
        prefixMatch ??= entryPath
        continue
      }

      if (depth < DarwinApplicationDirectoryScanDepth && !entry.name.endsWith('.app')) {
        childDirectories.push(entryPath)
      }
    }

    if (prefixMatch) {
      return prefixMatch
    }

    for (const childDirectory of childDirectories) {
      const match = await this.findDarwinApplicationInDirectory(
        childDirectory,
        bundleName,
        applicationName,
        depth + 1
      )
      if (match) {
        return match
      }
    }

    return null
  }

  private isDarwinApplicationBundleNameMatch(bundleName: string, applicationName: string): boolean {
    const normalizedBundleName = bundleName.toLowerCase()
    const normalizedApplicationName = applicationName.toLowerCase()

    return (
      normalizedBundleName.endsWith('.app') &&
      normalizedBundleName.startsWith(normalizedApplicationName)
    )
  }

  /** 通过 macOS metadata 搜索应用包。 */
  private async findDarwinApplicationWithMetadata(bundleName: string): Promise<Nullable<string>> {
    const commandSpec = platformCompatibility.getDarwinApplicationMetadataSearchSpec(bundleName)
    if (!commandSpec) {
      return null
    }

    try {
      const { stdout } = await execa(commandSpec.file, commandSpec.args, {
        maxBuffer: 96 * 1024,
        timeout: DarwinApplicationSearchTimeoutMs,
      })
      const candidates = stdout
        .split('\n')
        .map((line) => line.trim())
        .filter((line) => basename(line) === bundleName)

      for (const candidate of candidates) {
        if (await this.pathExists(candidate)) {
          return candidate
        }
      }
    } catch (error) {
      this.log.debug('查询 macOS 应用元数据索引失败', {
        bundleName,
        error,
      })
      return null
    }

    return null
  }

  /** 在 PATH 中解析编辑器命令。 */
  private async resolveCommandPath(
    command: string,
    env: NodeJS.ProcessEnv
  ): Promise<Nullable<string>> {
    if (isAbsolute(command) || platformCompatibility.isPathLikeCommand(command)) {
      return (await this.isExecutable(command)) ? command : null
    }

    const lookupEnv = {
      ...process.env,
      ...env,
      PATH: env.PATH ?? env.Path ?? process.env.PATH,
    }
    const pathEntries = platformCompatibility.getPathEntries(lookupEnv)
    const executableCandidates = platformCompatibility.buildExecutableCandidates(command, lookupEnv)

    for (const pathEntry of pathEntries) {
      for (const executableCandidate of executableCandidates) {
        const candidate = join(pathEntry, executableCandidate)
        if (await this.isExecutable(candidate)) {
          return candidate
        }
      }
    }

    return null
  }

  /** 读取应用/命令图标并转成 data URL。 */
  private async loadIconDataUrl(path: string): Promise<Nullable<string>> {
    try {
      const icon = await app.getFileIcon(path, { size: 'large' })
      return icon.isEmpty() ? null : icon.toDataURL()
    } catch (error) {
      this.log.debug('读取默认编辑器图标失败', { path, error })
      return null
    }
  }

  /** 判断路径是否存在。 */
  private async pathExists(path: string): Promise<boolean> {
    try {
      await access(path, constants.F_OK)
      return true
    } catch (error) {
      if (isMissingPathError(error)) {
        return false
      }

      this.log.debug('检查默认编辑器路径是否存在失败', { path, error })
      return false
    }
  }

  /** 判断路径是否可执行。 */
  private async isExecutable(path: string): Promise<boolean> {
    try {
      await access(path, constants.X_OK)
      return true
    } catch (error) {
      if (isMissingPathError(error)) {
        return false
      }

      this.log.debug('检查默认编辑器可执行位失败', { path, error })
      return false
    }
  }
}

export { DefaultEditorStore, DefaultEditorStore as SystemDefaultEditorStore }
