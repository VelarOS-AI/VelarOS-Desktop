import assert from 'node:assert/strict'
import { mkdtemp, rm, rmdir, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

import { checkRendererObjectAssembly } from '../../../../packages/arch-guard-velaros/src/project/architectureRendererObjectAssemblyChecks.mjs'

const fields = [
  'id',
  'kind',
  'sessionId',
  'requestId',
  'model',
  'provider',
  'inputTokens',
  'outputTokens',
  'totalTokens',
  'reasoningTokens',
  'cachedInputTokens',
  'cacheReadInputTokens',
  'cacheWriteInputTokens',
  'costUsd',
  'timestamp',
  'finishReasons',
  'rawFinishReasons',
  'status',
  'phase',
  'sourceMessageId',
]
const schemaFields = fields.map((field) => `${field}: unknown(),`).join('\n')
const runtimeFields = fields.map((field) => `${field}: 0,`).join('\n')

async function check(source) {
  const directory = await mkdtemp(join(tmpdir(), 'velaros-object-shape-'))
  const file = join(directory, 'subject.ts')
  try {
    await writeFile(file, source)
    const messages = []
    checkRendererObjectAssembly(
      { rootDir: directory, allTypeScriptFiles: [file] },
      { section: () => ({ add: (message) => messages.push(message) }) }
    )
    return messages
  } finally {
    await rm(file, { force: true })
    await rmdir(directory)
  }
}

for (const [declaration, factory] of [
  ["import { z } from 'zod'", 'z.object'],
  ["import schema from 'zod'", 'schema.object'],
  ["import { z as schema } from 'zod'", 'schema.strictObject'],
  ["import * as schema from 'zod'", 'schema.looseObject'],
  ["import { object as objectSchema } from 'zod'", 'objectSchema'],
]) {
  test(`recognizes ${factory} validation shapes while retaining runtime assembly checks`, async () => {
    const messages = await check(`
      ${declaration}
      import { unknown } from 'zod'
      const contract = ${factory}({ ${schemaFields} })
      const runtime = { ${runtimeFields} }
    `)
    assert.equal(messages.length, 1)
    assert.match(messages[0], /object "runtime" exposes 20 flat fields/)
  })
}

test('an unrelated object method named object does not bypass assembly checks', async () => {
  const messages = await check(`
    const z = { object(value: unknown) { return value } }
    const runtime = z.object({ ${runtimeFields} })
  `)
  assert.equal(messages.length, 1)
  assert.match(messages[0], /exposes 20 flat fields/)
})
