import { existsSync } from 'node:fs'
import { delimiter, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

/** Resolved location of the Python helper script + interpreter for this platform. */
export interface ComputerHelperLaunchSpec {
  /** Python interpreter command (venv python if bundled, else system python). */
  pythonCommand: string
  /** Absolute path to the platform helper script. */
  helperScript: string
  /** Directory containing the helper scripts (used as cwd so shared imports resolve). */
  runtimeDir: string
  /** True when a bundled venv interpreter was found (deps pre-installed). */
  bundledVenv: boolean
}

export interface ComputerHelperResolverOptions {
  /** Override resource roots; defaults derive from Electron resourcesPath + cwd. */
  resourceRoots?: string[]
  /** Override platform (testing). */
  platform?: NodeJS.Platform
}

/** Helper script file name per platform. */
function helperScriptName(platform: NodeJS.Platform): string | null {
  if (platform === 'darwin') return 'mac_helper.py'
  if (platform === 'win32') return 'win_helper.py'
  // linux is deferred to Phase 2.
  return null
}

function readElectronResourcesPath(): string | null {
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

/** Directory of this module's compiled output, used to find the sibling runtime/ dir. */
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
  // Dev/test: the runtime/ dir ships inside the package (dist/.. -> runtime).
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

  // A bundled venv (created by the packaging script) ships next to the helpers.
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
 * Resolve the helper script + interpreter for the current platform, or null when
 * the platform is unsupported or no helper script can be found. Spawnability of
 * the interpreter itself is verified later by the sidecar manager.
 */
export function resolveComputerHelper(
  options: ComputerHelperResolverOptions = {}
): ComputerHelperLaunchSpec | null {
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
