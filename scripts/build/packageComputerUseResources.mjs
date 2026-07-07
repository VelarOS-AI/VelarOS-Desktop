#!/usr/bin/env node
// 用途：把 Computer Use Python sidecar 和依赖打包进桌面应用资源目录。
// Bundle the Computer Use desktop-control Python helpers (+ a venv with their
// dependencies) into out/resources/computer-use so the packaged app can run the
// sidecar without requiring the user to install Python packages. Mirrors
// packageMarkItDownResources.mjs.
import { spawn } from 'node:child_process'
import { constants } from 'node:fs'
import { access, cp, mkdir, rm, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const runtimeSourceDir = join(repoRoot, 'packages', 'computer-runtime', 'runtime')
const outputRoot = join(repoRoot, 'out', 'resources', 'computer-use')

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

async function main() {
  if (!(await exists(runtimeSourceDir))) {
    throw new Error(`Computer Use runtime source not found at ${runtimeSourceDir}`)
  }

  await mkdir(outputRoot, { recursive: true })
  await rm(outputRoot, { recursive: true, force: true })
  // Copy the helper scripts + requirements into the resource root.
  await cp(runtimeSourceDir, outputRoot, { recursive: true })

  if (process.env.VELAROS_COMPUTER_SKIP_VENV === '1') {
    console.log('Bundled Computer Use helpers (venv skipped via VELAROS_COMPUTER_SKIP_VENV=1).')
    return
  }

  const python = await resolvePythonCommand()
  const venvDir = join(outputRoot, 'venv')
  await run(python, ['-m', 'venv', venvDir])
  const venvPython = venvPythonPath(venvDir)
  await run(venvPython, ['-m', 'pip', 'install', '--upgrade', 'pip'])
  await run(venvPython, ['-m', 'pip', 'install', '-r', join(outputRoot, requirementsFile())])
  await writeFile(
    join(outputRoot, 'package.json'),
    `${JSON.stringify({ name: 'computer-use-runtime', private: true }, null, 2)}\n`
  )

  console.log(`Bundled Computer Use resources at ${outputRoot}`)
}

await main()
