#!/usr/bin/env bun
// 用途：把分散在各 owner 项目中的内置 Mod 定义构建为确定性 `.velarmod` 产物清单。
import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

import { createBuiltinAgentModPackage } from '@velaros-ai/agent'
import JSZip from 'jszip'

import { createDesktopBundledAgentModSelection } from '../../src/mods/catalog.ts'
import { resolveGeneratedPath } from '../generatedPaths.mjs'

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const outputRoot = resolveGeneratedPath(repoRoot, 'electron', 'internal-mods')
const deterministicDate = new Date('1980-01-01T00:00:00.000Z')

async function readTree(root) {
  const files = []
  const walk = async (directory) => {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const absolute = join(directory, entry.name)
      if (entry.isDirectory()) await walk(absolute)
      else if (entry.isFile()) {
        files.push({
          path: relative(root, absolute).split(sep).join('/'),
          bytes: await readFile(absolute),
        })
      }
    }
  }
  await walk(root)
  return files.sort((left, right) => left.path.localeCompare(right.path))
}

const selection = createDesktopBundledAgentModSelection({ includeUnpublishedOptionalMods: false })
const builtinAgent = createBuiltinAgentModPackage()
const bundledMods = [
  ...selection.bundledPacks,
  {
    id: builtinAgent.manifest.id,
    specifier: builtinAgent.origin,
    permissions: [],
    manifest: builtinAgent.manifest,
    ui: null,
  },
]
await rm(outputRoot, { recursive: true, force: true })
await mkdir(outputRoot, { recursive: true })

for (const mod of bundledMods.sort((left, right) => left.id.localeCompare(right.id))) {
  const zip = new JSZip()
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
    agent: mod.manifest,
    ui: mod.ui ?? null,
  }
  zip.file('velaros.mod.json', `${JSON.stringify(manifest, null, 2)}\n`, {
    date: deterministicDate,
  })
  zip.file(
    'velaros.internal.json',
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
    { date: deterministicDate }
  )

  // 网页桥的浏览器扩展由它自己的外部项目构建；这里把已经校验过的资源并入同一个标准包。
  if (mod.id === selection.serviceModIds.webAgentBridge) {
    const resourceRoot = resolveGeneratedPath(repoRoot, 'electron', 'mods', mod.id)
    for (const entry of await readTree(resourceRoot)) {
      if (entry.path === 'velaros.mod.json') continue
      zip.file(entry.path, entry.bytes, { date: deterministicDate, createFolders: false })
    }
  }

  const bytes = await zip.generateAsync({
    type: 'nodebuffer',
    compression: 'DEFLATE',
    compressionOptions: { level: 9 },
    platform: 'UNIX',
  })
  await writeFile(join(outputRoot, `${mod.id}.velarmod`), bytes)
}

console.log(`packaged ${bundledMods.length} bundled Mods into ${outputRoot}`)
