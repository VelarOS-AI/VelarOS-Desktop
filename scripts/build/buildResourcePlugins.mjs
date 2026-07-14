#!/usr/bin/env node
// 用途：独立构建指定资源插件，不触发 Desktop 主程序构建。
import { spawn } from 'node:child_process'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { getResourcePluginCatalog } from './resourcePluginCatalog.mjs'

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const requestedIds = new Set(process.argv.slice(2).map((id) => id.trim()).filter(Boolean))
const catalog = await getResourcePluginCatalog()
const knownIds = new Set(catalog.map(({ id }) => id))
for (const id of requestedIds) {
  if (!knownIds.has(id)) throw new Error(`未知资源插件：${id}`)
}
const selected = requestedIds.size > 0 ? catalog.filter(({ id }) => requestedIds.has(id)) : catalog

async function run(script) {
  await new Promise((resolveRun, rejectRun) => {
    const child = spawn(process.execPath, [script], { cwd: repoRoot, stdio: 'inherit' })
    child.on('error', rejectRun)
    child.on('exit', (code, signal) => {
      if (code === 0) resolveRun()
      else rejectRun(new Error(`${script} ${signal ? `收到 ${signal}` : `退出码 ${code}`}`))
    })
  })
}

for (const plugin of selected) {
  console.log(`building resource plugin ${plugin.id}@${plugin.version}`)
  await run(plugin.buildScript)
}
