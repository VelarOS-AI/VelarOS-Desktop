type RuntimePlatform = NodeJS.Platform

interface PlatformCompatibilityOptions {
  env?: NodeJS.ProcessEnv
  platform?: RuntimePlatform
}

interface ShellCommandSpecOptions extends PlatformCompatibilityOptions {
  shellPath?: string
}

interface DefaultAppDataPathOptions extends PlatformCompatibilityOptions {
  homeDir?: string
}

interface CommandSpec {
  file: string
  args: string[]
}

interface EditorCommandDefinition {
  darwinApplication?: string
  command?: string
}

interface BackgroundShellLaunchOptions {
  command: string
  logPath: string
  pidMarker: string
  shellPath: string
}

type PathTextSeparator = '/' | '\\'
type DirectorySymlinkType = 'dir' | 'junction'

const UnicodeSpacesPattern = /[\u00A0\u2000-\u200A\u202F\u205F\u3000]/g
const DefaultWindowsExecutableExtensions = ['.EXE', '.CMD', '.BAT', '.COM']

function readCurrentProcess(): Nullable<{ platform?: RuntimePlatform; env?: NodeJS.ProcessEnv }> {
  const currentProcess = (
    globalThis as typeof globalThis & {
      process?: { platform?: RuntimePlatform; env?: NodeJS.ProcessEnv }
    }
  ).process

  return currentProcess || null
}

export class PlatformCompatibility {
  private readonly platform: RuntimePlatform
  private readonly env: NodeJS.ProcessEnv

  constructor(options: PlatformCompatibilityOptions = {}) {
    const currentProcess = readCurrentProcess()
    this.platform = options.platform ?? currentProcess?.platform ?? 'linux'
    this.env = options.env ?? currentProcess?.env ?? {}
  }

  public getPlatform(): RuntimePlatform {
    return this.platform
  }

  public isAbsolutePathText(path: string): boolean {
    const normalized = path.trim()

    return normalized.startsWith('/') || this.isWindowsAbsolutePathText(normalized)
  }

  public isPathLikeCommand(command: string): boolean {
    return (
      this.isAbsolutePathText(command)
      || command.includes('/')
      || command.includes('\\')
    )
  }

  public toPortablePathText(path: string): string {
    return path.replace(/\\/g, '/')
  }

  public trimTrailingPathTextSeparators(path: string): string {
    const trimmed = path.trim()
    if (!trimmed) return ''

    if (/^[\\/]+$/.test(trimmed)) return trimmed[0] === '\\' ? '\\' : '/'

    return trimmed.replace(/[\\/]+$/g, '')
  }

  public stripLeadingPathTextSeparators(path: string): string {
    return path.replace(/^[\\/]+/g, '')
  }

  public stripWrappingPathTextSeparators(path: string): string {
    return path.replace(/^[\\/]+|[\\/]+$/g, '')
  }

  public normalizePathTextForComparison(path: string): string {
    return this.trimTrailingPathTextSeparators(this.toPortablePathText(path.trim()))
  }

  public splitPathTextSegments(path: string): string[] {
    return this.normalizePathTextForComparison(path).split('/').filter(Boolean)
  }

  public getPathTextBaseName(path: string): string {
    const normalizedPath = this.normalizePathTextForComparison(path)
    const segments = normalizedPath.split('/').filter(Boolean)

    return segments.at(-1) ?? normalizedPath
  }

  public choosePathTextSeparator(path: string): PathTextSeparator {
    return path.includes('\\') && !path.includes('/') ? '\\' : '/'
  }

  public joinPathText(rootPath: string, ...segments: string[]): string {
    const root = this.trimTrailingPathTextSeparators(rootPath)
    const separator = this.choosePathTextSeparator(rootPath)
    const suffix = segments
      .map((segment) =>
        this.stripWrappingPathTextSeparators(segment.trim()).replace(/[\\/]+/g, separator)
      )
      .filter(Boolean)
      .join(separator)

    return suffix ? `${root}${separator}${suffix}` : root
  }

  public normalizeUserPathInput(inputPath: string, homeDir?: string): string {
    const normalizedPath = inputPath.replace(UnicodeSpacesPattern, ' ').replace(/^@/, '')
    const normalizedHome = homeDir?.trim()

    if (!normalizedHome) return normalizedPath

    if (normalizedPath === '~') return normalizedHome

    if (/^~[\\/]/.test(normalizedPath)) return this.joinPathText(normalizedHome, normalizedPath.slice(2))

    return normalizedPath
  }

  public getPathEntries(env: NodeJS.ProcessEnv = this.env): string[] {
    const delimiter = this.isWindows() ? ';' : ':'

    return this.getPathEnvironmentValue(env)
      .split(delimiter)
      .map((entry) => entry.trim())
      .filter(Boolean)
  }

  public buildExecutableCandidates(commandName: string, env: NodeJS.ProcessEnv = this.env): string[] {
    return this.isWindows()
      ? this.buildWindowsExecutableCandidates(commandName, env.PATHEXT)
      : [commandName]
  }

  public getShellCommandSpec(command: string, options: ShellCommandSpecOptions = {}): CommandSpec {
    if (this.isWindows()) return {
        file: this.getWindowsCommandShell(options.env),
        args: ['/d', '/s', '/c', command],
      }

    return {
      file: options.shellPath || this.getPreferredPosixShellPath(options.env),
      args: ['-lc', command],
    }
  }

  public getLoginShellCandidates(env: NodeJS.ProcessEnv = this.env): string[] {
    if (this.isWindows()) return []

    return [env.SHELL, '/bin/zsh', '/bin/bash'].filter(
      (value, index, values): value is string => !!value && values.indexOf(value) === index
    )
  }

  public getPreferredPosixShellPath(env: NodeJS.ProcessEnv = this.env): string {
    return env.SHELL || '/bin/zsh'
  }

  public shouldUseDetachedProcessGroup(): boolean {
    return !this.isWindows()
  }

  public getProcessKillPid(pid: number): number {
    return this.isWindows() ? pid : -pid
  }

  public getDirectorySymlinkType(): DirectorySymlinkType {
    return this.isWindows() ? 'junction' : 'dir'
  }

  public getElectronExecutableName(): string {
    return this.isWindows() ? 'electron.cmd' : 'electron'
  }

  public getOpenExternalFallbackSpec(url: string, env: NodeJS.ProcessEnv = this.env): CommandSpec {
    if (this.isMacOS()) return {
        file: 'open',
        args: [url],
      }

    if (this.isWindows()) return {
        file: this.getWindowsCommandShell(env),
        args: ['/c', 'start', '', url],
      }

    return {
      file: 'xdg-open',
      args: [url],
    }
  }

  public getOpenApplicationCommandSpec(
    application: string,
    args: string[] = [],
    targetPath?: string,
    env: NodeJS.ProcessEnv = this.env
  ): CommandSpec {
    if (this.isMacOS()) return {
        file: 'open',
        args: [
          '-a',
          application,
          ...(targetPath ? [targetPath] : []),
          ...(!args.isEmpty ? ['--args', ...args] : []),
        ],
      }

    if (this.isWindows()) return {
        file: this.getWindowsCommandShell(env),
        args: ['/c', 'start', '', application, ...(targetPath ? [targetPath] : []), ...args],
      }

    return {
      file: application,
      args: [...(targetPath ? [targetPath] : []), ...args],
    }
  }

  public getOpenPathWithEditorCommandSpec(
    path: string,
    editor: EditorCommandDefinition
  ): Nullable<CommandSpec> {
    if (this.isMacOS() && editor.darwinApplication) return {
        file: 'open',
        args: ['-a', editor.darwinApplication, path],
      }

    if (editor.command) return {
        file: editor.command,
        args: [path],
      }

    return null
  }

  public getDefaultAppDataPath(
    appName: string,
    options: DefaultAppDataPathOptions = {}
  ): string {
    const env = options.env ?? this.env
    const homeDir = options.homeDir?.trim()

    if (this.isWindows()) {
      const root =
        env.APPDATA?.trim()
        || (homeDir ? this.joinPathText(homeDir, 'AppData', 'Roaming') : '')
      return root ? this.joinPathText(root, appName) : appName
    }

    if (this.isMacOS()) return homeDir
        ? this.joinPathText(homeDir, 'Library', 'Application Support', appName)
        : appName

    const root = env.XDG_CONFIG_HOME?.trim() || (homeDir ? this.joinPathText(homeDir, '.config') : '')
    return root ? this.joinPathText(root, appName) : appName
  }

  public quoteShellArg(value: string): string {
    if (this.isWindows()) return `"${value.replace(/"/g, '""')}"`

    return `'${value.replace(/'/g, "'\\''")}'`
  }

  public getDefaultInspectableCommands(): string[] {
    const defaults = ['git', 'gh', 'rg', 'python3', 'pip', 'node']

    if (this.isMacOS()) return [...defaults, 'brew']
    if (this.isWindows()) return [...defaults, 'winget', 'choco', 'scoop']

    return defaults
  }

  public handleAllWindowsClosed(quit: () => void): void {
    if (!this.isMacOS()) {
      quit()
    }
  }

  public getDarwinApplicationSearchPaths(applicationName: string, homeDir: string): string[] {
    if (!this.isMacOS()) return []

    const bundleName = `${applicationName}.app`
    return [
      this.joinPathText('/Applications', bundleName),
      this.joinPathText(homeDir, 'Applications', bundleName),
      this.joinPathText('/System/Applications', bundleName),
      this.joinPathText('/System/Applications/Utilities', bundleName),
    ]
  }

  public getDarwinApplicationMetadataSearchSpec(bundleName: string): Nullable<CommandSpec> {
    return this.isMacOS()
      ? { file: '/usr/bin/mdfind', args: ['-name', bundleName] }
      : null
  }

  public getBackgroundShellLaunchCommand(options: BackgroundShellLaunchOptions): Nullable<string> {
    if (this.isWindows()) return null

    const quotedShell = this.quotePosixSingle(options.shellPath)
    const quotedLogPath = this.quotePosixSingle(options.logPath)
    const quotedCommand = this.quotePosixSingle(`exec ${options.command}`)

    return `nohup ${quotedShell} -lc ${quotedCommand} >> ${quotedLogPath} 2>&1 & printf "${options.pidMarker}%s\\n" "$!"`
  }

  public getTerminateCommand(pid: number, force = false): Nullable<string> {
    if (this.isWindows()) return null

    return force ? `kill -KILL ${pid}` : `kill -TERM ${pid}`
  }

  public getFallbackTerminateCommand(command: string): Nullable<string> {
    if (this.isWindows()) return null

    const normalized = command.replace(/\s+/g, ' ').trim().slice(0, 120)
    if (!normalized) return null

    return `pkill -f ${this.quotePosixSingle(normalized)}`
  }

  public getOpenPortInspectionCommandSpec(): Nullable<CommandSpec> {
    return this.isWindows()
      ? null
      : { file: 'lsof', args: ['-nP', '-iTCP', '-sTCP:LISTEN', '-FpcnT'] }
  }

  public getProcessListCommandSpec(): Nullable<CommandSpec> {
    return this.isWindows()
      ? null
      : {
          file: 'ps',
          args: ['-axo', 'pid=,ppid=,user=,lstart=,stat=,%cpu=,rss=,ucomm=,command='],
        }
  }

  public getProcessStartTimeCommandSpec(pid: number): Nullable<CommandSpec> {
    if (this.isWindows() || !Number.isInteger(pid) || pid <= 0) return null

    return { file: 'ps', args: ['-p', String(pid), '-o', 'lstart='] }
  }

  public getDarwinCpuUsageCommandSpec(): Nullable<CommandSpec> {
    return this.isMacOS()
      ? { file: 'top', args: ['-l', '1', '-n', '0'] }
      : null
  }

  public getSwapStatsCommandSpec(): Nullable<CommandSpec> {
    return this.isMacOS()
      ? { file: 'sysctl', args: ['vm.swapusage'] }
      : null
  }

  private isWindows(): boolean {
    return this.platform === 'win32'
  }

  private isMacOS(): boolean {
    return this.platform === 'darwin'
  }

  private isWindowsAbsolutePathText(path: string): boolean {
    const normalized = path.trim()

    return normalized.startsWith('\\\\') || /^[A-Za-z]:[\\/]/.test(normalized)
  }

  private getPathEnvironmentValue(env: NodeJS.ProcessEnv): string {
    return env.PATH ?? env.Path ?? env.path ?? ''
  }

  private getWindowsPathExts(pathExtValue?: string): string[] {
    return (pathExtValue?.trim() || DefaultWindowsExecutableExtensions.join(';'))
      .split(';')
      .map((value) => value.trim())
      .filter(Boolean)
      .map((value) => (value.startsWith('.') ? value : `.${value}`))
  }

  private buildWindowsExecutableCandidates(
    commandName: string,
    pathExtValue?: string
  ): string[] {
    const pathExts = this.getWindowsPathExts(pathExtValue)
    const loweredCommand = commandName.toLowerCase()

    if (pathExts.some((ext) => loweredCommand.endsWith(ext.toLowerCase()))) return [commandName]

    return Array.from(new Set([commandName, ...pathExts.map((ext) => `${commandName}${ext}`)]))
  }

  private getWindowsCommandShell(env: NodeJS.ProcessEnv = this.env): string {
    return env.ComSpec ?? env.COMSPEC ?? 'cmd.exe'
  }

  private quotePosixSingle(value: string): string {
    return `'${value.replace(/'/g, "'\\''")}'`
  }
}

export const platformCompatibility = new PlatformCompatibility()

export type { CommandSpec }
