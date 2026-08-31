#!/usr/bin/env node
// 用途：把 Computer Use Python sidecar 和依赖打包成可分发的平台包。
// Bundle the Computer Use desktop-control Python helpers (+ a venv with their
// dependencies) into build/electron/resources/computer-use/computeruse-<platform>-<arch>,
// mirroring packageMarkItDownResources.mjs so that packagePluginArtifacts.mjs can
// turn it into a downloadable marketplace plugin (install-to-use). The packaged
// venv means the installed plugin runs the sidecar without the user installing
// any Python packages onto their machine.
import { spawn } from 'node:child_process'
import { constants } from 'node:fs'
import { access, cp, mkdir, rm, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { resolveGeneratedPath } from '../generatedPaths.mjs'
import { ResourcePlugins } from './resourcePluginCatalog.mjs'

const ComputerUseVersion = ResourcePlugins.find(({ id }) => id === 'computeruse').version
const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
// Computer Use 的运行时源已归 Platform package 所有。从当前实际安装的 package export
// 定位 runtime，才能保证开发、发行候选与用户安装都打包同一份已锁定版本；
// 继续指向 Desktop 内已移除的 packages/computer-runtime 会让 Mod 启用但资源永远 missing。
const computerRuntimeEntry = import.meta.resolve('@velaros-ai/computer/runtime')
const runtimeSourceDir = fileURLToPath(new URL('../../runtime/', computerRuntimeEntry))
const outputRoot = resolveGeneratedPath(repoRoot, 'electron', 'resources', 'computer-use')
const packageName = `computeruse-${process.platform}-${process.arch}`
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
    const child = spawn(command, args, { cwd: repoRoot, stdio: 'inherit', ...options })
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
  const configured = process.env.VELAROS_COMPUTER_PYTHON?.trim()
  if (configured) return configured

  const candidates = process.platform === 'win32' ? ['py', 'python'] : ['python3', 'python']
  for (const candidate of candidates) {
    try {
      await run(candidate, ['--version'], { stdio: 'ignore' })
      return candidate
    } catch {
      // Try the next launcher.
    }
  }
  throw new Error('Python is required to bundle Computer Use resources.')
}

function venvPythonPath(venvDir) {
  return process.platform === 'win32'
    ? join(venvDir, 'Scripts', 'python.exe')
    : join(venvDir, 'bin', 'python')
}

function requirementsFile() {
  if (process.platform === 'win32') return 'requirements-win.txt'
  if (process.platform === 'linux') return 'requirements-linux.txt'
  return 'requirements.txt'
}

async function writePackageManifest() {
  await writeFile(
    join(outputPackageRoot, 'package.json'),
    `${JSON.stringify(
      {
        name: packageName,
        version: ComputerUseVersion,
        private: true,
        velaros: { tool: 'computeruse', source: 'computer-runtime' },
      },
      null,
      2
    )}\n`
  )
}

async function main() {
  if (!(await exists(runtimeSourceDir))) {
    throw new Error(`Computer Use runtime source not found at ${runtimeSourceDir}`)
  }

  // Wipe the whole tool dir (not just the platform subdir) so no stale flat
  // helpers from older layouts leak into the plugin artifact.
  await rm(outputRoot, { recursive: true, force: true })
  await mkdir(outputPackageRoot, { recursive: true })
  // Copy the helper scripts + requirements into the platform package root.
  await cp(runtimeSourceDir, outputPackageRoot, { recursive: true })

  if (process.env.VELAROS_COMPUTER_SKIP_VENV === '1') {
    await writePackageManifest()
    console.log('Bundled Computer Use helpers (venv skipped via VELAROS_COMPUTER_SKIP_VENV=1).')
    return
  }

  const python = await resolvePythonCommand()
  const venvDir = join(outputPackageRoot, 'venv')
  await run(python, ['-m', 'venv', venvDir])
  const venvPython = venvPythonPath(venvDir)
  await run(venvPython, ['-m', 'pip', 'install', '--upgrade', 'pip'])
  await run(venvPython, ['-m', 'pip', 'install', '-r', join(outputPackageRoot, requirementsFile())])
  await writePackageManifest()

  console.log(`Bundled Computer Use resource: ${packageName}`)
}

await main()
