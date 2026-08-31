#!/usr/bin/env node
// 用途：把 MarkItDown sidecar runtime 打包进桌面应用资源目录。
import { spawn } from 'node:child_process'
import { access } from 'node:fs/promises'
import { constants } from 'node:fs'
import { chmod, cp, mkdir, rm, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { resolveGeneratedPath } from '../generatedPaths.mjs'
import { ResourcePlugins } from './resourcePluginCatalog.mjs'

const MarkItDownVersion = ResourcePlugins.find(({ id }) => id === 'markitdown').version
const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const packageName = `markitdown-${process.platform}-${process.arch}`
const outputRoot = resolveGeneratedPath(repoRoot, 'electron', 'resources', 'markitdown')
const outputPackageRoot = join(outputRoot, packageName)

async function exists(path) {
  try {
    await access(path, constants.F_OK)
    return true
  } catch {
    return false
  }
}

async function run(command, args, options = {}) {
  await new Promise((resolveRun, rejectRun) => {
    const child = spawn(command, args, {
      cwd: repoRoot,
      stdio: 'inherit',
      ...options,
    })
    child.on('error', rejectRun)
    child.on('exit', (code, signal) => {
      if (code === 0) {
        resolveRun()
        return
      }
      rejectRun(
        new Error(
          `${command} ${args.join(' ')} failed with ${signal ? `signal ${signal}` : `exit code ${code}`}`
        )
      )
    })
  })
}

async function resolvePythonCommand() {
  const configured = process.env.VELAROS_MARKITDOWN_PYTHON?.trim()
  if (configured) return configured

  // setup-python 会把所选版本注册为 python。Windows 的 py 启动器可能忽略 PATH，
  // 转而选择 hosted runner 更新的系统版本，因此只能作为最后回退。
  const candidates = process.platform === 'win32' ? ['python', 'py'] : ['python3', 'python']
  for (const candidate of candidates) {
    try {
      await run(candidate, ['--version'], { stdio: 'ignore' })
      return candidate
    } catch {
      // Try the next Python launcher.
    }
  }

  throw new Error('Python is required to bundle MarkItDown resources.')
}

function venvPythonPath(venvDir) {
  return process.platform === 'win32'
    ? join(venvDir, 'Scripts', 'python.exe')
    : join(venvDir, 'bin', 'python')
}

async function writePackageManifest(packageRoot) {
  await writeFile(
    join(packageRoot, 'package.json'),
    `${JSON.stringify(
      {
        name: packageName,
        version: MarkItDownVersion,
        private: true,
        velaros: {
          tool: 'markitdown',
          source: `markitdown[all]==${MarkItDownVersion}`,
        },
      },
      null,
      2
    )}\n`
  )
}

async function writeLaunchWrapper(packageRoot) {
  const binDir = join(packageRoot, 'bin')
  await mkdir(binDir, { recursive: true })

  const entrypointLoader =
    'import sys; from importlib.metadata import distribution; ep = next(e for e in distribution("markitdown").entry_points if e.group == "console_scripts" and e.name == "markitdown"); sys.exit(ep.load()())'

  if (process.platform === 'win32') {
    await writeFile(
      join(binDir, 'markitdown.cmd'),
      `@echo off\r\nset "SCRIPT_DIR=%~dp0"\r\n"%SCRIPT_DIR%..\\venv\\Scripts\\python.exe" -c "${entrypointLoader.replaceAll('"', '\\"')}" %*\r\n`
    )
    return
  }

  const launcher = join(binDir, 'markitdown')
  await writeFile(
    launcher,
    `#!/usr/bin/env sh
set -eu
SCRIPT_DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
exec "$SCRIPT_DIR/../venv/bin/python" -c '${entrypointLoader.replaceAll("'", "'\\''")}' "$@"
`
  )
  await chmod(launcher, 0o755).catch(() => undefined)
}

async function copyPreparedRuntime(sourceRoot) {
  await mkdir(outputRoot, { recursive: true })
  await rm(outputPackageRoot, { recursive: true, force: true })
  await cp(sourceRoot, outputPackageRoot, { recursive: true })
  if (!(await exists(join(outputPackageRoot, 'package.json')))) {
    await writePackageManifest(outputPackageRoot)
  }
  await writeLaunchWrapper(outputPackageRoot)
}

async function createRuntimeFromPip() {
  const python = await resolvePythonCommand()
  const venvDir = join(outputPackageRoot, 'venv')
  await mkdir(outputRoot, { recursive: true })
  await rm(outputPackageRoot, { recursive: true, force: true })
  await mkdir(outputPackageRoot, { recursive: true })

  await run(python, ['-m', 'venv', venvDir])
  const venvPython = venvPythonPath(venvDir)
  await run(venvPython, ['-m', 'pip', 'install', '--upgrade', 'pip'])
  await run(venvPython, ['-m', 'pip', 'install', `markitdown[all]==${MarkItDownVersion}`])
  await writePackageManifest(outputPackageRoot)
  await writeLaunchWrapper(outputPackageRoot)
}

const preparedRuntimeRoot = process.env.VELAROS_MARKITDOWN_RESOURCE_SOURCE?.trim()
if (preparedRuntimeRoot) {
  await copyPreparedRuntime(resolve(preparedRuntimeRoot))
} else {
  await createRuntimeFromPip()
}

console.log(`Bundled MarkItDown resource: ${packageName}`)
