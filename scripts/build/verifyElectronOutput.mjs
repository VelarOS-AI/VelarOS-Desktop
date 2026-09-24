#!/usr/bin/env node
// 用途：验证 Electron main、preload 与 renderer 的关键入口均已生成且可用于启动。

import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { GeneratedDirectories } from '../generatedPaths.mjs'

const MainLaunchMarker = 'VELAROS_MAC_LAUNCH_SMOKE_OK'
const BundledElectronBootstrapMarker = 'Downloading Electron binary...'
// 全局样式表的产物名来自 src/devtools/vite/rendererGlobalStylesheet.ts 的块名 `global-styles`。
const RendererGlobalStylesheetHref = /\bhref="[^"]*\/global-styles-[\w-]+\.css"/u
const StylesheetLinkPattern = /<link\b[^>]*\brel="stylesheet"[^>]*>/u

function requireNonEmptyFile(root, relativePath, label) {
  const path = resolve(root, relativePath)
  if (!existsSync(path) || !statSync(path).isFile() || statSync(path).size === 0) {
    throw new Error(`${label} 产物缺失或为空：${relativePath}`)
  }
  return path
}

export function verifyElectronOutput(root = process.cwd()) {
  const manifest = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8'))
  if (typeof manifest.main !== 'string' || manifest.main.trim().length === 0) {
    throw new Error('package.json#main 必须指向 Electron 主入口。')
  }

  if (!manifest.main.endsWith('.mjs'))
    throw new Error('Electron main 必须使用 .mjs 原生 ESM 入口。')
  const mainPath = requireNonEmptyFile(root, manifest.main, 'Electron main')
  const preloadPath = requireNonEmptyFile(
    root,
    `${GeneratedDirectories.electron}/preload/index.js`,
    'Electron preload'
  )
  const rendererPath = requireNonEmptyFile(
    root,
    `${GeneratedDirectories.electron}/renderer/index.html`,
    'Electron renderer'
  )
  const mainSource = readFileSync(mainPath, 'utf8')
  const preloadSource = readFileSync(preloadPath, 'utf8')
  if (!mainSource.includes(MainLaunchMarker)) {
    throw new Error(`Electron main 入口没有启动标记，疑似被错误 tree-shake：${manifest.main}`)
  }
  const workers = readdirSync(dirname(mainPath)).filter((name) =>
    /^script-worker-[\w-]+\.mjs$/u.test(name)
  )
  if (workers.length !== 1) throw new Error('Electron script worker 必须生成唯一的 ESM 入口。')
  const workerPath = requireNonEmptyFile(dirname(mainPath), workers[0], 'Electron script worker')
  if (!readFileSync(workerPath, 'utf8').includes('@velaros-ai/script/worker'))
    throw new Error('Electron script worker 必须使用 Platform 的公开 worker 入口。')
  if (mainSource.includes(BundledElectronBootstrapMarker)) {
    throw new Error('Electron npm 启动器被错误打进主进程产物，候选应用会递归自启动。')
  }
  if (preloadSource.includes(BundledElectronBootstrapMarker)) {
    throw new Error('Electron npm 启动器被错误打进 preload 产物，renderer 将无法获得 IPC 桥。')
  }
  const firstStylesheet = readFileSync(rendererPath, 'utf8').match(StylesheetLinkPattern)?.[0] ?? ''
  if (!RendererGlobalStylesheetHref.test(firstStylesheet)) {
    throw new Error(
      'renderer 的第一张样式表不是全局样式表，组件样式会被同特异性的共享原语盖掉：检查 rendererGlobalStylesheet 插件。'
    )
  }

  return { mainPath, preloadPath, rendererPath, workerPath }
}

const invokedPath = process.argv[1] ? resolve(process.argv[1]) : ''
if (invokedPath === fileURLToPath(import.meta.url)) {
  try {
    verifyElectronOutput()
    console.log('Electron main / preload / renderer 入口产物有效。')
  } catch (error) {
    console.error(`Electron 入口产物校验失败：${error.message}`)
    process.exit(1)
  }
}
