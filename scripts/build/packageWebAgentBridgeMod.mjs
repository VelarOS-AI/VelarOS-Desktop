#!/usr/bin/env node
// 用途：从显式源码或正式制品输入打包网页 Agent 桥随包 Mod。
import { mkdir, rm } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { resolveGeneratedPath } from '../generatedPaths.mjs'
import { WebAgentBridgeInput } from './webAgentBridgeInput.mjs'
import { WebAgentBridgeMod, WebAgentBridgeModPackager } from './webAgentBridgeModPackager.mjs'
import { resolveWebAgentBridgeReleaseArtifact } from './webAgentBridgeReleaseArtifact.mjs'

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const packageRoot = resolveGeneratedPath(repoRoot, 'electron', 'mods', WebAgentBridgeMod.id)
const configuredInput = new WebAgentBridgeInput({ repositoryRoot: repoRoot })
const resourceInput =
  configuredInput.configuredResourceInput() ??
  (await resolveWebAgentBridgeReleaseArtifact({ repositoryRoot: repoRoot }))

await rm(packageRoot, { recursive: true, force: true })
await mkdir(packageRoot, { recursive: true })
await new WebAgentBridgeModPackager({ packageRoot, resourceInput }).package()

console.log(
  `packaged VelarOS Web Agent Bridge mod v${WebAgentBridgeMod.version} from ${resourceInput.kind}`
)
