/**
 * @test-meta
 * title: 智能体评估冒烟（回放）
 * summary: 评估框架：确定性回放、付费闸门、预算控制与基础设施错误分类；零成本合并请求阻塞。
 * area: eval
 */
import assert from 'node:assert/strict'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { test } from 'bun:test'

import type { EvalGenerateResult, EvalManifest, EvalProvider } from '../support'
import { createMockProvider, EvalInfraError, loadCassette, loadManifest, runEval } from '../support'

const here = dirname(fileURLToPath(import.meta.url))
const evalRoot = join(here, '..')

function loadSmoke(): EvalManifest {
  return loadManifest(join(evalRoot, 'manifests', 'smoke.manifest.json'))
}

function trackingPaidProvider(onCall: () => void): EvalProvider {
  return {
    id: 'fake-paid',
    cost: 'paid',
    generate: (): Promise<EvalGenerateResult> => {
      onCall()
      return Promise.resolve({ text: 'should never be called', usage: { inputTokens: 1, outputTokens: 1 } })
    },
  }
}

test('smoke eval passes deterministically via cassette replay', async () => {
  const manifest = loadSmoke()
  const cassette = loadCassette(join(evalRoot, 'cassettes', 'smoke.cassette.json'))
  const report = await runEval({
    manifest,
    provider: createMockProvider(cassette),
    mode: 'real',
    env: {},
    argv: [],
  })

  assert.equal(report.status, 'passed')
  assert.equal(report.outcomes.length, manifest.cases.length)
  assert.ok(report.outcomes.every((outcome) => outcome.passed))
})

test('paid provider is denied without explicit approval (no spend)', async () => {
  let called = false
  const report = await runEval({
    manifest: loadSmoke(),
    provider: trackingPaidProvider(() => {
      called = true
    }),
    mode: 'real',
    env: {},
    argv: [],
  })

  assert.equal(report.status, 'skipped')
  assert.equal(called, false)
})

test('dry-run estimates budget without invoking the provider', async () => {
  let called = false
  const report = await runEval({
    manifest: loadSmoke(),
    provider: trackingPaidProvider(() => {
      called = true
    }),
    mode: 'dry-run',
    env: {},
    argv: [],
  })

  assert.equal(report.status, 'dry-run')
  assert.ok(report.estimatedMaxTokens > 0)
  assert.equal(called, false)
})

test('budget refuses a manifest whose case count exceeds maxCases', async () => {
  const base = loadSmoke()
  const tinyBudgetManifest: EvalManifest = { ...base, budget: { ...base.budget, maxCases: 1 } }
  const report = await runEval({
    manifest: tinyBudgetManifest,
    provider: trackingPaidProvider(() => undefined),
    mode: 'real',
    env: { VELAROS_EVAL_ENABLED: 'true', VELAROS_EVAL_APPROVED: 'true', CI: 'true' },
    argv: [],
  })

  assert.equal(report.status, 'skipped')
  assert.ok(report.skippedReason?.includes('maxCases'))
})

test('approved paid run surfaces provider infra errors as infra-error, not regression', async () => {
  const provider: EvalProvider = {
    id: 'fake-paid',
    cost: 'paid',
    // provider 抛 EvalInfraError（例如 AirJelly 网关不可用）时，必须归类为 infra-error，
    // 绝不能被误报成质量回退（regressed）。
    generate: () => Promise.reject(new EvalInfraError('AirJelly 网关不可用')),
  }

  const report = await runEval({
    manifest: loadSmoke(),
    provider,
    mode: 'real',
    env: { VELAROS_EVAL_ENABLED: 'true', VELAROS_EVAL_APPROVED: 'true', CI: 'true' },
    argv: [],
  })

  assert.equal(report.status, 'infra-error')
})

test('airjelly real provider without refresh token returns infra-error when approved', async () => {
  const { resolveRealProvider } = await import('../support/provider')
  const report = await runEval({
    manifest: loadSmoke(),
    provider: resolveRealProvider({}),
    mode: 'real',
    env: { VELAROS_EVAL_ENABLED: 'true', VELAROS_EVAL_APPROVED: 'true', CI: 'true' },
    argv: ['--i-understand-this-costs-money'],
  })

  assert.equal(report.status, 'infra-error')
})
