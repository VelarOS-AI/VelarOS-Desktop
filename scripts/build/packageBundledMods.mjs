#!/usr/bin/env bun
// 用途：把分散在各 owner 项目中的内置 Mod 定义构建为确定性 `.velarmod` 产物清单。
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { createBuiltinAgentModPackage } from '@velaros-ai/agent'
import JSZip from 'jszip'

import { createDesktopBundledAgentModSelection } from '../../src/mods/catalog.ts'
import { resolveGeneratedPath } from '../generatedPaths.mjs'

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const outputRoot = resolveGeneratedPath(repoRoot, 'electron', 'internal-mods')
const deterministicDate = new Date('1980-01-01T00:00:00.000Z')

const selection = createDesktopBundledAgentModSelection({ includeDevelopmentMarketMods: false })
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

  const bytes = await zip.generateAsync({
    type: 'nodebuffer',
    compression: 'DEFLATE',
    compressionOptions: { level: 9 },
    platform: 'UNIX',
  })
  await writeFile(join(outputRoot, `${mod.id}.velarmod`), bytes)
}

console.log(`packaged ${bundledMods.length} bundled Mods into ${outputRoot}`)
