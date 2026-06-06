/**
 * @test-meta
 * title: Provider runtime availability boundary
 * summary: 主进程 · 模型：约束 provider runtime 可用性判断只能由共享 helper 承担，避免主模型、子 Agent、摘要模型和 embedding 漂移。
 * area: main
 */
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { test } from 'bun:test'

const RootDir = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..')
const ProviderAvailabilityPath = resolve(
  RootDir,
  'packages/core/src/utils/ProviderRuntimeAvailability.ts'
)
const AgentModelResolverPath = resolve(
  RootDir,
  'packages/model-runtime/src/AgentModelResolver.ts'
)
const TeamModelRouterPath = resolve(
  RootDir,
  'packages/agent-runtime/src/team/model-router.ts'
)
const ContextSemanticSummarizerPath = resolve(
  RootDir,
  'packages/agent-runtime/src/agent/ContextSemanticSummarizer.ts'
)
const EmbeddingsPath = resolve(
  RootDir,
  'packages/memory-knowledge/src/memory/storage/Embeddings.ts'
)

test('model runtime helpers use the shared provider runtime availability helper', () => {
  assert.equal(
    existsSync(ProviderAvailabilityPath),
    true,
    'ProviderRuntimeAvailability.ts should own provider readiness rules'
  )

  const resolverSource = readFileSync(AgentModelResolverPath, 'utf-8')
  const routerSource = readFileSync(TeamModelRouterPath, 'utf-8')
  const summarizerSource = readFileSync(ContextSemanticSummarizerPath, 'utf-8')
  const embeddingsSource = readFileSync(EmbeddingsPath, 'utf-8')

  for (const source of [resolverSource, routerSource, summarizerSource, embeddingsSource]) {
    assert.match(source, /ProviderRuntimeAvailability/)
    assert.match(source, /isProviderRuntimeConfigured/)
    assert.doesNotMatch(source, /adapterKind === 'custom-js'/)
    assert.doesNotMatch(source, /getChatProviderApiKeyEnv/)
  }
})
