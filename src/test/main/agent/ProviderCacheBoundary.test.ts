import assert from 'node:assert/strict'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'

import { test } from 'bun:test'

const AgentRuntimeSourceRoot = join(process.cwd(), 'packages/agent-runtime/src')
const TypeScriptSourceFile = /\.(ts|tsx)$/

function collectSourceFiles(directory: string): string[] {
  return readdirSync(directory)
    .flatMap((entry) => {
      const path = join(directory, entry)
      if (statSync(path).isDirectory()) return collectSourceFiles(path)
      if (TypeScriptSourceFile.test(entry)) return [path]
      return []
    })
}

test('agent-runtime 不包含 provider cache wire 字面量', () => {
  const forbiddenProviders = ['anthropic', 'openai']
  const offenders = collectSourceFiles(AgentRuntimeSourceRoot)
    .flatMap((path) => {
      const source = readFileSync(path, 'utf-8')
      return forbiddenProviders
        .filter((provider) => source.includes(provider))
        .map((provider) => `${relative(process.cwd(), path)}: ${provider}`)
    })

  assert.deepEqual(
    offenders,
    [],
    `provider cache quirk 必须下沉到 model-runtime，不得留在 agent-runtime：${offenders.join(', ')}`
  )
})
