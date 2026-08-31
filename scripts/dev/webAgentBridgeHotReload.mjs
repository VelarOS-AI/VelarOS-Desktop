#!/usr/bin/env node
// 用途：把网页 Agent 扩展源码同步到 Chrome 已加载的稳定开发目录，并发布重载代号。
import { watch } from 'node:fs'
import { mkdir, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

import { WebAgentBridgeInput } from '../build/webAgentBridgeInput.mjs'
import { GeneratedDirectories } from '../generatedPaths.mjs'

const DevGenerationFile = join(
  GeneratedDirectories.electron,
  'mods',
  'velaros.web-agent-bridge',
  'extension',
  'dev-generation.json'
)

export function webAgentBridgeHotReloadEnabled(root) {
  return new WebAgentBridgeInput({ repositoryRoot: root }).hotReloadRequested()
}

export function resolveWebAgentBridgeHotReloadSource(root) {
  return new WebAgentBridgeInput({
    repositoryRoot: root,
  }).requireHotReloadSource()
}

export async function packageWebAgentBridgeForDev(root) {
  resolveWebAgentBridgeHotReloadSource(root)
  const packageScript = pathToFileURL(
    join(root, 'scripts', 'build', 'packageWebAgentBridgeMod.mjs')
  )
  packageScript.searchParams.set('devGeneration', `${Date.now()}-${Math.random()}`)
  await import(packageScript.href)

  const generation = `${Date.now()}-${Math.random().toString(36).slice(2)}`
  const generationFile = join(root, DevGenerationFile)
  await mkdir(dirname(generationFile), { recursive: true })
  await writeFile(
    generationFile,
    `${JSON.stringify({ version: 1, generation }, null, 2)}\n`,
    'utf8'
  )
  return generation
}

function startStandaloneWatcher(root) {
  const sourceRoot = resolveWebAgentBridgeHotReloadSource(root)
  let timer
  let packageChain = Promise.resolve()
  const schedule = () => {
    clearTimeout(timer)
    timer = setTimeout(() => {
      packageChain = packageChain
        .catch(() => undefined)
        .then(() => packageWebAgentBridgeForDev(root))
        .then(() => console.log('web agent bridge extension updated; refresh ChatGPT'))
        .catch((error) => console.error(error.stack ?? error.message))
    }, 100)
  }
  const watcher = watch(sourceRoot, { recursive: true }, schedule)
  const close = () => watcher.close()
  process.once('SIGINT', close)
  process.once('SIGTERM', close)
  console.log(`watching ${sourceRoot}`)
}

const invokedPath = process.argv[1] ? pathToFileURL(resolve(process.argv[1])).href : null
if (invokedPath === import.meta.url) {
  const root = process.cwd()
  await packageWebAgentBridgeForDev(root)
  if (process.argv.includes('--watch')) startStandaloneWatcher(root)
}
