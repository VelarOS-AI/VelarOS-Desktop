/**
 * @test-meta
 * title: 质量配置完整性
 * summary: 质量元测试：质量配置文件引用的文档与测试路径必须真实存在。
 * area: quality
 */
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { test } from 'bun:test'

interface QualitySuite {
  id: string
  domain: string
  command: string
  relatedDocs?: string[]
}

interface QualityConfig {
  suites: QualitySuite[]
}

// @ts-expect-error quality.config.mjs is the runtime ESM config consumed by Node scripts.
const qualityModule = (await import('../../../quality.config.mjs')) as {
  qualityConfig: QualityConfig
}
const { qualityConfig } = qualityModule

const RootDir = resolve(dirname(fileURLToPath(import.meta.url)), '../../..')

function extractBunTestTargets(command: string): string[] {
  const normalized = command.replaceAll('\\\n', ' ')
  const match = normalized.match(/\bbun\s+test\s+([^&|;]+)/)
  if (!match?.[1]) return []

  return match[1]
    .split(/\s+/)
    .map((value) => value.trim())
    .filter((value) => value.length > 0 && !value.startsWith('-'))
}

test('quality suites only reference existing docs and bun test targets', () => {
  const missingReferences = qualityConfig.suites.flatMap((suite: QualitySuite) => {
    const relatedDocs = (suite.relatedDocs ?? [])
      .filter((docPath: string) => !existsSync(resolve(RootDir, docPath)))
      .map((docPath: string) => `${suite.id} relatedDocs:${docPath}`)

    const testTargets = extractBunTestTargets(suite.command)
      .filter(
        (targetPath) => targetPath.startsWith('src/') && !existsSync(resolve(RootDir, targetPath))
      )
      .map((targetPath) => `${suite.id} command:${targetPath}`)

    return [...relatedDocs, ...testTargets]
  })

  assert.deepEqual(missingReferences, [])
})

test('legacy dev-workbench is not a first-class quality domain', () => {
  const legacySuites = qualityConfig.suites
    .filter(
      (suite: QualitySuite) =>
        suite.domain === 'dev-workbench' || suite.id === 'test:dev-workbench'
    )
    .map((suite: QualitySuite) => suite.id)

  assert.deepEqual(legacySuites, [])
})
