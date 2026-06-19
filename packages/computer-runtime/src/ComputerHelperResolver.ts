import { existsSync } from 'node:fs'
import { delimiter, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

type Nullable<T> = T | null

/** 当前平台 Python helper 脚本与解释器的解析结果。 */
export interface ComputerHelperLaunchSpec {
  /** Python 解释器命令；优先使用随包 venv，否则使用系统 Python。 */
  pythonCommand: string
  /** 平台 helper 脚本的绝对路径。 */
  helperScript: string
  /** helper 脚本目录，作为 cwd 以便共享模块导入能解析。 */
  runtimeDir: string
  /** 是否命中了随包 venv 解释器。 */
  bundledVenv: boolean
}

export interface ComputerHelperResolverOptions {
  /** 覆盖资源根目录；默认从 Electron resourcesPath 与当前 cwd 推导。 */
  resourceRoots?: string[]
  /** 覆盖平台，主要供测试使用。 */
  platform?: NodeJS.Platform
}

/** 各平台对应的 helper 脚本文件名。 */
function helperScriptName(platform: NodeJS.Platform): Nullable<string> {
  if (platform === 'darwin') return 'mac_helper.py'
  if (platform === 'win32') return 'win_helper.py'
  if (platform === 'linux') return 'linux_helper.py'
  return null
}

function readElectronResourcesPath(): Nullable<string> {
  const resourcesPath = (process as NodeJS.Process & { resourcesPath?: string }).resourcesPath
  return resourcesPath && resourcesPath.trim() ? resourcesPath : null
}

function readEnvironmentResourceRoots(): string[] {
  const configured = process.env.VELAROS_COMPUTER_RESOURCE_ROOT?.trim()
  if (!configured) return []
  return configured
    .split(delimiter)
    .map((entry) => entry.trim())
    .filter(Boolean)
}

/** 当前模块编译输出目录，用来定位相邻的 runtime/ 目录。 */
function moduleDir(): string {
  if (typeof __dirname === 'string') return __dirname
  return fileURLToPath(new URL('.', import.meta.url))
}

function buildDefaultResourceRoots(): string[] {
  const environmentRoots = readEnvironmentResourceRoots()
  if (environmentRoots.length > 0) return environmentRoots

  const roots = new Set<string>()
  const resourcesPath = readElectronResourcesPath()
  if (resourcesPath) {
    roots.add(join(resourcesPath, 'computer-use'))
    roots.add(join(resourcesPath, 'app.asar.unpacked', 'computer-use'))
  }
  // 开发与测试环境下，runtime/ 目录随 package 放在 dist 的相邻位置。
  roots.add(resolve(moduleDir(), '..', 'runtime'))
  roots.add(resolve(process.cwd(), 'packages', 'computer-runtime', 'runtime'))
  roots.add(resolve(process.cwd(), 'out', 'resources', 'computer-use'))
  return [...roots]
}

function resolvePythonCommand(runtimeDir: string, platform: NodeJS.Platform): {
  command: string
  bundledVenv: boolean
} {
  const configured = process.env.VELAROS_COMPUTER_PYTHON?.trim()
  if (configured) return { command: configured, bundledVenv: false }

  // 打包脚本会把随包 venv 放在 helper 目录旁边。
  const venvPython =
    platform === 'win32'
      ? join(runtimeDir, 'venv', 'Scripts', 'python.exe')
      : join(runtimeDir, 'venv', 'bin', 'python')
  if (existsSync(venvPython)) return { command: venvPython, bundledVenv: true }

  return {
    command: platform === 'win32' ? 'python' : 'python3',
    bundledVenv: false,
  }
}

/**
 * 解析当前平台的 helper 脚本和解释器。
 *
 * 平台不支持或找不到脚本时返回 null；解释器是否可启动由 sidecar manager 后续验证。
 */
export function resolveComputerHelper(
  options: ComputerHelperResolverOptions = {}
): Nullable<ComputerHelperLaunchSpec> {
  const platform = options.platform ?? process.platform
  const scriptName = helperScriptName(platform)
  if (!scriptName) return null

  const roots = options.resourceRoots ?? buildDefaultResourceRoots()
  for (const root of roots) {
    const helperScript = join(root, scriptName)
    if (existsSync(helperScript)) {
      const { command, bundledVenv } = resolvePythonCommand(root, platform)
      return {
        pythonCommand: command,
        helperScript,
        runtimeDir: root,
        bundledVenv,
      }
    }
  }

  return null
}
