import { createHash } from 'node:crypto'
import { constants, type Dirent } from 'node:fs'
import { access, mkdir, readdir, readFile, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, dirname, extname, isAbsolute, join } from 'node:path'

import { app, type NativeImage } from 'electron'
import { execa } from 'execa'

import { VelarSailIconDataUrl } from '@shared/constants/brandIcon'
import {
  type SystemDefaultEditorDefinition,
  SystemDefaultEditorDefinitions,
  SystemDefaultEditorLightId,
  SystemDefaultEditorSystemId,
} from '@shared/constants/defaultEditor'
import { getSystemDefaultEditorIconDataUrl } from '@shared/constants/defaultEditorIcons'
import { AppError } from '@shared/error'
import type { SystemDefaultEditorOption } from '@shared/types'
import { platformCompatibility } from '@shared/utils/PlatformCompatibilityHelper'

import { storagePathService } from '../../../storage/core/PathService'
import type { ShellEnvService } from '../../../storage/core/ShellEnv'

const DarwinApplicationSearchTimeoutMs = 2_500
const DarwinApplicationDirectoryScanDepth = 2
const EditorIconSize = 64
const FailedEditorIconCacheSentinel = '__FAILED__'
const EditorIconCacheDirName = 'editor-icons'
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
  private readonly iconMemoryCache = new Map<string, string>()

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
    const options: SystemDefaultEditorOption[] = []

    for (const definition of SystemDefaultEditorDefinitions) {
      options.push(await this.inspectDefaultEditor(definition, shellEnv))
    }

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
    return {
      id: definition.id,
      label: definition.label,
      available: !!applicationPath || !!commandPath,
      applicationPath,
      commandPath,
      iconDataUrl:
        (await this.loadEditorSystemIconDataUrl(definition, applicationPath, commandPath)) ??
        getSystemDefaultEditorIconDataUrl(definition.id),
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

  /** 从系统安装的应用/可执行文件读取真实图标。 */
  private async loadEditorSystemIconDataUrl(
    definition: SystemDefaultEditorDefinition,
    applicationPath: Nullable<string>,
    commandPath: Nullable<string>
  ): Promise<Nullable<string>> {
    if (!applicationPath && !commandPath) {
      return null
    }

    const cacheKey = applicationPath || commandPath || definition.id
    const cached = this.iconMemoryCache.get(cacheKey)
    if (cached === FailedEditorIconCacheSentinel) {
      return null
    }
    if (cached) {
      return cached
    }

    const diskPath = this.getEditorIconCachePath(cacheKey)
    const diskIcon = await this.readCachedEditorIconDataUrl(diskPath)
    if (diskIcon) {
      this.iconMemoryCache.set(cacheKey, diskIcon)
      return diskIcon
    }

    try {
      const iconBuffer = await this.extractEditorIconBuffer(
        definition,
        applicationPath,
        commandPath
      )
      if (!iconBuffer) {
        throw new AppError('NOT_FOUND', `No editor icon found for ${definition.label}`)
      }

      const dataUrl = `data:image/png;base64,${Buffer.from(iconBuffer).toString('base64')}`
      this.iconMemoryCache.set(cacheKey, dataUrl)
      await this.writeCachedEditorIcon(diskPath, iconBuffer)

      return dataUrl
    } catch (error) {
      this.log.debug('读取默认编辑器系统图标失败', {
        editor: definition.id,
        applicationPath,
        commandPath,
        error,
      })
      this.iconMemoryCache.set(cacheKey, FailedEditorIconCacheSentinel)
      return null
    }
  }

  private async readCachedEditorIconDataUrl(diskPath: string): Promise<Nullable<string>> {
    try {
      const buffer = await readFile(diskPath)
      return `data:image/png;base64,${buffer.toString('base64')}`
    } catch (error) {
      if (!isMissingPathError(error)) {
        this.log.debug('读取默认编辑器图标缓存失败', { diskPath, error })
      }
      return null
    }
  }

  private async writeCachedEditorIcon(diskPath: string, iconBuffer: Uint8Array): Promise<void> {
    try {
      await mkdir(dirname(diskPath), { recursive: true })
      await writeFile(diskPath, Buffer.from(iconBuffer))
    } catch (error) {
      this.log.debug('写入默认编辑器图标缓存失败', { diskPath, error })
    }
  }

  private getEditorIconCachePath(cacheKey: string): string {
    return join(this.getEditorIconCacheDir(), `${this.getEditorIconCacheFileName(cacheKey)}.png`)
  }

  private getEditorIconCacheDir(): string {
    return join(storagePathService.getRootDir(), EditorIconCacheDirName)
  }

  private getEditorIconCacheFileName(cacheKey: string): string {
    const hash = createHash('md5').update(cacheKey).digest('hex').slice(0, 12)
    const safe = cacheKey.replace(/[^a-zA-Z0-9._-]/g, '').slice(0, 40)

    return safe ? `${safe}-${hash}` : hash
  }

  private async extractEditorIconBuffer(
    definition: SystemDefaultEditorDefinition,
    applicationPath: Nullable<string>,
    commandPath: Nullable<string>
  ): Promise<Nullable<Uint8Array>> {
    if (process.platform === 'darwin') {
      return this.extractDarwinEditorIconBuffer(definition, applicationPath)
    }

    if (process.platform === 'win32') {
      const iconSourcePath = commandPath
        ? await this.resolveWindowsIconSourcePath(definition, commandPath)
        : null
      return this.extractElectronFileIconBuffer([iconSourcePath, commandPath])
    }

    return this.extractElectronFileIconBuffer([applicationPath, commandPath])
  }

  private async extractDarwinEditorIconBuffer(
    definition: SystemDefaultEditorDefinition,
    applicationPath: Nullable<string>
  ): Promise<Nullable<Uint8Array>> {
    const { fileIconToBuffer } = await import('file-icon')
    const candidates = this.compactUnique([
      applicationPath,
      definition.darwinApplication,
      definition.label,
    ])

    for (const candidate of candidates) {
      try {
        return await fileIconToBuffer(candidate, { size: EditorIconSize })
      } catch (error) {
        this.log.debug('读取 macOS 应用图标候选失败，继续尝试下一个候选', {
          candidate,
          error,
        })
      }
    }

    return null
  }

  private async extractElectronFileIconBuffer(
    candidates: Array<LooseOptional<string>>
  ): Promise<Nullable<Uint8Array>> {
    for (const candidate of this.compactUnique(candidates)) {
      try {
        const image = await app.getFileIcon(candidate, { size: 'large' })
        const buffer = this.nativeImageToPngBuffer(image)
        if (buffer) {
          return buffer
        }
      } catch (error) {
        this.log.debug('读取 Electron 文件图标候选失败，继续尝试下一个候选', {
          candidate,
          error,
        })
      }
    }

    return null
  }

  private nativeImageToPngBuffer(image: NativeImage): Nullable<Buffer> {
    if (image.isEmpty()) {
      return null
    }

    const resized = image.resize({
      width: EditorIconSize,
      height: EditorIconSize,
      quality: 'best',
    })
    const png = resized.toPNG()

    return png.length > 0 ? png : null
  }

  private compactUnique(values: Array<LooseOptional<string>>): string[] {
    const result: string[] = []
    for (const value of values) {
      if (!value || result.includes(value)) {
        continue
      }

      result.push(value)
    }

    return result
  }

  private async resolveWindowsIconSourcePath(
    definition: SystemDefaultEditorDefinition,
    commandPath: string
  ): Promise<Nullable<string>> {
    if (extname(commandPath).toLowerCase() === '.exe') {
      return commandPath
    }

    const commandDirectory = dirname(commandPath)
    const scriptTarget = await this.resolveWindowsCommandScriptTarget(commandPath)
    if (scriptTarget) {
      return scriptTarget
    }

    const executableNames = this.getWindowsEditorExecutableCandidates(definition)
    const searchDirectories = [
      commandDirectory,
      join(commandDirectory, '..'),
      join(commandDirectory, '..', '..'),
      join(commandDirectory, '..', '..', '..'),
    ]

    for (const directory of searchDirectories) {
      for (const executableName of executableNames) {
        const candidate = join(directory, executableName)
        if (await this.isExecutable(candidate)) {
          return candidate
        }
      }
    }

    return null
  }

  private async resolveWindowsCommandScriptTarget(commandPath: string): Promise<Nullable<string>> {
    const extension = extname(commandPath).toLowerCase()
    if (extension !== '.cmd' && extension !== '.bat') {
      return null
    }

    try {
      const source = await readFile(commandPath, 'utf8')
      const match = /(?:"([^"]+\.exe)"|'([^']+\.exe)'|([^\s"']+\.exe))/i.exec(source)
      const rawTarget = match?.[1] ?? match?.[2] ?? match?.[3]
      if (!rawTarget) {
        return null
      }

      const target = this.resolveWindowsCommandScriptPath(commandPath, rawTarget)
      return (await this.isExecutable(target)) ? target : null
    } catch (error) {
      if (!isMissingPathError(error)) {
        this.log.debug('解析 Windows 编辑器命令脚本失败', { commandPath, error })
      }
      return null
    }
  }

  private resolveWindowsCommandScriptPath(commandPath: string, rawTarget: string): string {
    const commandDirectory = dirname(commandPath)
    const normalizedTarget = rawTarget.replace(/^%~dp0[\\/]?/i, '')

    return isAbsolute(normalizedTarget)
      ? normalizedTarget
      : join(commandDirectory, normalizedTarget)
  }

  private getWindowsEditorExecutableCandidates(
    definition: SystemDefaultEditorDefinition
  ): string[] {
    const command = definition.command ?? definition.id
    const label = definition.label.replace(/\s+/g, '')

    return Array.from(
      new Set([
        `${command}.exe`,
        `${label}.exe`,
        `${label.toLowerCase()}.exe`,
        `${command}64.exe`,
        `${label}64.exe`,
      ])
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
