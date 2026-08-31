#!/usr/bin/env bun
// 用途：把不随 Desktop 安装包交付的官方 Mod 构建、签名并归档为远端 Mod 市场产物。
import { createHash } from 'node:crypto'
import { spawn } from 'node:child_process'
import { mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import JSZip from 'jszip'

import { createDesktopBundledAgentModSelection } from '../../src/mods/catalog.ts'
import { resolveGeneratedPath } from '../generatedPaths.mjs'

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const stagingRoot = resolveGeneratedPath(repoRoot, 'buildCache', 'mod-market-staging')
const outputRoot = resolveGeneratedPath(repoRoot, 'mods')
const deterministicDate = new Date('1980-01-01T00:00:00.000Z')

function run(command, args) {
  return new Promise((resolveRun, reject) => {
    const child = spawn(command, args, { cwd: repoRoot, stdio: 'inherit', env: process.env })
    child.once('error', reject)
    child.once('exit', (code) => {
      if (code === 0) resolveRun()
      else reject(new Error(`${command} ${args.join(' ')} 退出码 ${String(code)}`))
    })
  })
}

async function zipDirectory(directory) {
  const zip = new JSZip()
  const names = (await readdir(directory)).sort((left, right) => left.localeCompare(right))
  for (const name of names) {
    zip.file(name, await readFile(join(directory, name)), { date: deterministicDate })
  }
  return zip.generateAsync({
    type: 'nodebuffer',
    compression: 'DEFLATE',
    compressionOptions: { level: 9 },
    platform: 'UNIX',
  })
}

const selection = createDesktopBundledAgentModSelection({ includeDevelopmentMarketMods: false })
const runtimeById = new Map(selection.runtimePacks.map((pack) => [pack.id, pack]))

await rm(stagingRoot, { recursive: true, force: true })
await rm(outputRoot, { recursive: true, force: true })
await mkdir(stagingRoot, { recursive: true })
await mkdir(outputRoot, { recursive: true })

const entries = []
for (const id of [...selection.marketModIds].sort((left, right) => left.localeCompare(right))) {
  const mod = runtimeById.get(id)
  if (!mod) throw new Error(`缺少官方 Mod 运行时定义：${id}`)

  const packDirectory = join(stagingRoot, id)
  await mkdir(packDirectory, { recursive: true })
  const manifest = {
    module: {
      id: mod.id,
      version: mod.manifest.version,
      apiVersion: 1,
      provides: mod.provides ?? [],
      requires: [],
      optionalRequires: [],
      permissions: mod.permissions ?? [],
      isolation: 'in-process',
    },
    agent: { ...mod.manifest, trust: 'marketplace-signed' },
    ui: mod.ui ?? null,
  }
  await writeFile(
    join(packDirectory, 'velaros.mod.json'),
    `${JSON.stringify(manifest, null, 2)}\n`,
    'utf8'
  )
  await writeFile(
    join(packDirectory, 'velaros.internal.json'),
    `${JSON.stringify(
      {
        schemaVersion: 1,
        moduleId: mod.id,
        runtimeBinding: 'static-build-graph',
        specifier: mod.specifier,
      },
      null,
      2
    )}\n`,
    'utf8'
  )

  await run(process.execPath, ['scripts/tools/signMod.mjs', packDirectory])
  const bytes = await zipDirectory(packDirectory)
  const file = `${id}-${mod.manifest.version}.velarmod`
  await writeFile(join(outputRoot, file), bytes)
  entries.push({
    id,
    name: mod.manifest.displayName ?? id,
    description: mod.manifest.description ?? '',
    version: mod.manifest.version,
    file,
    sha256: createHash('sha256').update(bytes).digest('hex'),
  })
}

await writeFile(
  join(outputRoot, 'mods-manifest.json'),
  `${JSON.stringify({ schemaVersion: 1, mods: entries }, null, 2)}\n`,
  'utf8'
)
await rm(stagingRoot, { recursive: true, force: true })

console.log(`packaged ${entries.length} signed official Mods into ${outputRoot}`)
