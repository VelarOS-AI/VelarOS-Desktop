#!/usr/bin/env node
// 用途：把全部协议 wire zod schema 序列化成 JSON Schema 快照产物 dist/schema-snapshot.json。
import { writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { z } from 'zod'

import { KernelProtocolVersion } from '../dist/handshake.js'
import { KernelProtocolWireSchemas } from '../dist/schema-snapshot.js'

const scriptDir = dirname(fileURLToPath(import.meta.url))
const outPath = resolve(scriptDir, '../dist/schema-snapshot.json')

const schemas = {}
for (const name of Object.keys(KernelProtocolWireSchemas).sort()) {
  schemas[name] = z.toJSONSchema(KernelProtocolWireSchemas[name])
}

const snapshot = {
  package: '@velaros/kernel-protocol',
  protocolVersion: KernelProtocolVersion,
  schemas,
}

writeFileSync(outPath, `${JSON.stringify(snapshot, null, 2)}\n`)
console.info(
  `generate-schema-snapshot: wrote ${Object.keys(schemas).length} schemas to ${outPath}.`
)
