#!/usr/bin/env node
// 用途：打包期间只暴露当前平台的 better-sqlite3 预编译文件，并在结束后恢复开发依赖树。
import { spawn } from 'node:child_process'
import { mkdir, readFile, readdir, rename, rm } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { resolveGeneratedPath } from '../generatedPaths.mjs'
import { finalizeWindowsUpdate } from './finalizeWindowsUpdate.mjs'
import { packageComputerUseResources } from './packageComputerUseResources.mjs'
import { prepareNodeRuntimePackages } from './nodeRuntimePackages.mjs'
import { prepareStandardPython } from './pythonRuntime.mjs'

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const requireFromBuildScript = createRequire(import.meta.url)
const electronBuilderCli = requireFromBuildScript.resolve('electron-builder/cli.js')
const prebuildRoot = join(repoRoot, 'node_modules', 'better-sqlite3', 'prebuilds')
const cacheRoot = resolveGeneratedPath(repoRoot, 'buildCache', 'better-sqlite3-prebuilds')
const canvasScopeRoot = join(repoRoot, 'node_modules', '@napi-rs')
const canvasCacheRoot = resolveGeneratedPath(repoRoot, 'buildCache', 'canvas-native-packages')
const nodeRuntimeRoot = resolveGeneratedPath(repoRoot, 'buildCache', 'node-runtime')
const supportedPlatforms = new Set(['darwin', 'linux', 'win32'])
const supportedArchitectures = new Set(['arm64', 'x64'])

async function moveFileIfAbsent(source, destination) {
  await rename(source, destination).catch((error) => {
    if (error?.code !== 'EEXIST') throw error
  })
}

async function restoreCachedPrebuilds() {
  await mkdir(prebuildRoot, { recursive: true })
  const cached = await readdir(cacheRoot).catch(() => [])
  for (const name of cached) {
    await moveFileIfAbsent(join(cacheRoot, name), join(prebuildRoot, name))
  }
  await rm(cacheRoot, { recursive: true, force: true })
}

async function restoreCachedCanvasPackages() {
  await mkdir(canvasScopeRoot, { recursive: true })
  const cached = await readdir(canvasCacheRoot).catch(() => [])
  for (const name of cached) {
    await moveFileIfAbsent(join(canvasCacheRoot, name), join(canvasScopeRoot, name))
  }
  await rm(canvasCacheRoot, { recursive: true, force: true })
}

function currentCanvasPackageName() {
  if (process.platform === 'darwin') return `canvas-darwin-${process.arch}`
  if (process.platform === 'win32') return `canvas-win32-${process.arch}-msvc`
  const configuredLibc = process.env.VELAROS_LIBC
  const detectedLibc = process.report.getReport().header.glibcVersionRuntime ? 'gnu' : 'musl'
  const libc = configuredLibc ?? detectedLibc
  if (libc !== 'gnu' && libc !== 'musl') {
    throw new Error(`不支持的 Linux libc：${libc}`)
  }
  return `canvas-linux-${process.arch}-${libc}`
}

async function isolateCurrentCanvasPackage() {
  await restoreCachedCanvasPackages()
  await mkdir(canvasCacheRoot, { recursive: true })
  const expected = currentCanvasPackageName()
  const available = (await readdir(canvasScopeRoot, { withFileTypes: true }))
    .filter((entry) => entry.isDirectory() && entry.name.startsWith('canvas-'))
    .map((entry) => entry.name)
  if (!available.includes(expected)) throw new Error(`缺少 Canvas 原生包：@napi-rs/${expected}`)
  for (const name of available) {
    if (name === expected) continue
    await moveFileIfAbsent(join(canvasScopeRoot, name), join(canvasCacheRoot, name))
  }
  console.log(`packaging Canvas with @napi-rs/${expected}`)
}

async function isolateCurrentPrebuild() {
  if (!supportedPlatforms.has(process.platform) || !supportedArchitectures.has(process.arch)) {
    throw new Error(`不支持的原生依赖发布目标：${process.platform}-${process.arch}`)
  }
  await restoreCachedPrebuilds()
  await mkdir(cacheRoot, { recursive: true })
  const expected = `${process.platform}-${process.arch}.node`
  const available = (await readdir(prebuildRoot)).filter((name) => name.endsWith('.node'))
  if (!available.includes(expected)) throw new Error(`缺少 better-sqlite3 预编译文件：${expected}`)
  for (const name of available) {
    if (name === expected) continue
    await moveFileIfAbsent(join(prebuildRoot, name), join(cacheRoot, name))
  }
  console.log(`packaging better-sqlite3 with ${expected}`)
}

async function runBuilder(args) {
  await new Promise((resolveRun, rejectRun) => {
    const child = spawn(process.execPath, [electronBuilderCli, ...args], {
      cwd: repoRoot,
      env: process.env,
      stdio: 'inherit',
    })
    child.once('error', rejectRun)
    child.once('exit', (code, signal) => {
      if (code === 0) resolveRun()
      else
        rejectRun(
          new Error(`electron-builder ${signal ? `收到 ${signal}` : `退出码 ${String(code)}`}`)
        )
    })
  })
}

try {
  await mkdir(dirname(nodeRuntimeRoot), { recursive: true })
  await rm(nodeRuntimeRoot, { recursive: true, force: true })
  await prepareNodeRuntimePackages(repoRoot, nodeRuntimeRoot)
  await prepareStandardPython(repoRoot)
  await packageComputerUseResources(repoRoot)
  await isolateCurrentPrebuild()
  await isolateCurrentCanvasPackage()
  await runBuilder(process.argv.slice(2))
  if (process.platform === 'win32' && !process.argv.includes('--dir')) {
    const { version } = JSON.parse(await readFile(join(repoRoot, 'package.json'), 'utf8'))
    await finalizeWindowsUpdate(
      join(repoRoot, 'artifacts/desktop'),
      `VelarOS-Desktop-${version}-win-${process.arch}.zip`
    )
  }
} finally {
  await Promise.all([restoreCachedPrebuilds(), restoreCachedCanvasPackages()])
  await rm(nodeRuntimeRoot, { recursive: true, force: true })
}
