/**
 * @test-meta
 * title: Context attention replay harness
 * summary: 主进程 · Agent：验证 context attention route-only replay JSONL 可离线汇总为可复现实验指标。
 * area: main
 */
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { test } from 'bun:test'

import {
  type ContextAttentionReplayRecord,
  evaluateContextAttentionReplayBenchmark,
  evaluateContextAttentionReplayRecords,
  loadContextAttentionBenchmarkManifest,
  loadContextAttentionReplayJsonl,
} from '@velaros/agent-runtime'

function routingScores(overrides: Record<string, number> = {}): Record<string, number> {
  return {
    needScore: 0.5,
    evidenceScore: 0,
    demotionSafetyScore: 0.5,
    exactnessRiskScore: 0,
    stalenessScore: 0,
    redundancyScore: 0,
    tokenPressureScore: 0.2,
    ...overrides,
  }
}

function decision(input: {
  blockId: string
  action: ContextAttentionReplayRecord['decisions'][number]['action']
  zone: string
  chars: number
  hardRetained?: boolean
  toolFailureReason?: boolean
  statefulToolResult?: boolean
  evidenceStale?: boolean
}): ContextAttentionReplayRecord['decisions'][number] {
  return {
    blockId: input.blockId,
    action: input.action,
    score: input.action === 'handle' ? 0.42 : 1,
    reason: 'test replay decision',
    metadata: {
      zone: input.zone,
      chars: input.chars,
      hardRetained: Boolean(input.hardRetained),
      features: {
        toolFailureReason: Boolean(input.toolFailureReason),
        statefulToolResult: Boolean(input.statefulToolResult),
      },
      routingScores: routingScores({
        evidenceScore: input.toolFailureReason ? 1 : 0,
        stalenessScore: input.evidenceStale ? 1 : 0,
      }),
      evidence: input.evidenceStale ? { stale: true } : undefined,
      routeOptimization: {
        mode: 'active',
        strategy: 'active-budget-greedy',
        budgetTokens: 1_000,
        estimatedTokens: 720,
        overBudgetTokens: 0,
        selectedDowngrades: 2,
      },
      routeValidation: {
        passed: true,
        checked: ['handles-recoverable'],
        fatalViolations: [],
        warningViolations: [],
        fallbackRequired: false,
        fallbackApplied: false,
      },
    },
  }
}

function replayRecord(): ContextAttentionReplayRecord {
  return {
    schemaVersion: 1,
    routeId: 'ctx-attn:test-route',
    timestamp: 1,
    mode: 'active',
    budgetTokens: 1_000,
    requestFingerprint: {
      id: 'request-1',
      messageCount: 5,
      roleSequence: ['user'],
      availableToolNames: ['read_file', 'recall_context'],
      historyToolNames: ['read_file'],
      missingHistoryToolNames: [],
      toolChoiceName: null,
      toolChoiceVisible: null,
      contextRefCount: 2,
      historyToolCallIds: ['call_read'],
      historyToolResultIds: ['call_read'],
      systemHash: 'system-hash',
      toolSurfaceHash: 'tool-surface-hash',
      prefixHash: 'prefix-hash',
      toolSchemaCharsTotal: 100,
    },
    decisions: [
      decision({
        blockId: 'system',
        action: 'retain',
        zone: 'kernel',
        chars: 320,
        hardRetained: true,
      }),
      decision({
        blockId: 'message:4',
        action: 'retain',
        zone: 'recent-turns',
        chars: 240,
        hardRetained: true,
      }),
      decision({
        blockId: 'pinned-evidence:constraint',
        action: 'retain',
        zone: 'pinned-evidence',
        chars: 160,
        hardRetained: true,
      }),
      decision({
        blockId: 'message:1',
        action: 'handle',
        zone: 'tool-payloads',
        chars: 4_000,
      }),
      decision({
        blockId: 'message:2',
        action: 'inline',
        zone: 'tool-payloads',
        chars: 600,
        toolFailureReason: true,
      }),
      decision({
        blockId: 'message:3',
        action: 'inline',
        zone: 'tool-payloads',
        chars: 500,
        statefulToolResult: true,
      }),
      decision({
        blockId: 'retrieval:old-file',
        action: 'drop',
        zone: 'retrieval-index',
        chars: 2_000,
        evidenceStale: true,
      }),
    ],
  }
}

function runReplayCli(args: readonly string[]): Promise<{
  exitCode: number
  stdout: string
  stderr: string
}> {
  return new Promise((resolve) => {
    const child = spawn('bun', ['--conditions=source', 'scripts/contextAttentionReplay.ts', ...args], {
      cwd: process.cwd(),
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    let stdout = ''
    let stderr = ''

    child.stdout.setEncoding('utf8')
    child.stderr.setEncoding('utf8')
    child.stdout.on('data', (chunk) => {
      stdout += chunk
    })
    child.stderr.on('data', (chunk) => {
      stderr += chunk
    })
    child.on('close', (code) => {
      resolve({
        exitCode: code ?? 1,
        stdout,
        stderr,
      })
    })
  })
}

function runBenchmarkCli(args: readonly string[]): Promise<{
  exitCode: number
  stdout: string
  stderr: string
}> {
  return new Promise((resolve) => {
    const child = spawn('bun', ['--conditions=source', 'scripts/contextAttentionBenchmark.ts', ...args], {
      cwd: process.cwd(),
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    let stdout = ''
    let stderr = ''

    child.stdout.setEncoding('utf8')
    child.stderr.setEncoding('utf8')
    child.stdout.on('data', (chunk) => {
      stdout += chunk
    })
    child.stderr.on('data', (chunk) => {
      stderr += chunk
    })
    child.on('close', (code) => {
      resolve({
        exitCode: code ?? 1,
        stdout,
        stderr,
      })
    })
  })
}

test('evaluateContextAttentionReplayRecords summarizes route-only safety and token metrics', () => {
  const summary = evaluateContextAttentionReplayRecords([replayRecord()])
  const route = summary.routes[0]

  assert.equal(summary.schemaVersion, 1)
  assert.equal(summary.totalRecords, 1)
  assert.equal(summary.totals.handleBlocks, 1)
  assert.equal(summary.totals.droppedBlocks, 1)
  assert.equal(summary.totals.failureEvidenceRetainedRate, 1)
  assert.equal(summary.totals.pinnedEvidenceRetainedRate, 1)
  assert.equal(summary.totals.statefulToolRetainedRate, 1)
  assert.equal(summary.totals.recallToolResidentRate, 1)
  assert.ok(summary.totals.tokenReduction > 0.5)

  assert.ok(route)
  assert.equal(route.routeId, 'ctx-attn:test-route')
  assert.equal(route.mode, 'active')
  assert.equal(route.originalTokens, 1955)
  assert.equal(route.routedTokens, 720)
  assert.equal(route.handleBlocks, 1)
  assert.equal(route.droppedBlocks, 1)
  assert.equal(route.fatalViolations, 0)
  assert.equal(route.failureEvidenceRetained, true)
  assert.equal(route.latestUserRetained, true)
  assert.equal(route.pinnedEvidenceRetained, true)
  assert.equal(route.statefulToolRetained, true)
  assert.equal(route.recallToolResident, true)
  assert.equal(route.staleEvidenceInlineBlocks, 0)
})

test('loadContextAttentionReplayJsonl reads multiple route-only replay records', () => {
  const replayPath = join(mkdtempSync(join(tmpdir(), 'velaros-context-attention-replay-')), 'routes.jsonl')
  const record = replayRecord()
  writeFileSync(replayPath, `${JSON.stringify(record)}\n\n${JSON.stringify({
    ...record,
    routeId: 'ctx-attn:test-route-2',
    mode: 'guarded',
  })}\n`, 'utf8')

  const records = loadContextAttentionReplayJsonl([replayPath])
  const summary = evaluateContextAttentionReplayRecords(records)

  assert.equal(records.length, 2)
  assert.deepEqual(summary.modes, ['active', 'guarded'])
  assert.equal(summary.totalRecords, 2)
})

test('evaluateContextAttentionReplayRecords computes retention rates only from applicable routes', () => {
  const record = replayRecord()
  const noFailureEvidenceRecord: ContextAttentionReplayRecord = {
    ...record,
    routeId: 'ctx-attn:no-failure-evidence',
    decisions: record.decisions.filter((entry) => entry.blockId !== 'message:2'),
  }

  const summary = evaluateContextAttentionReplayRecords([record, noFailureEvidenceRecord])

  assert.equal(summary.totals.failureEvidenceRetainedRate, 1)
})

test('context attention replay CLI prints JSON summary for JSONL input', async () => {
  const replayPath = join(mkdtempSync(join(tmpdir(), 'velaros-context-attention-replay-cli-')), 'routes.jsonl')
  writeFileSync(replayPath, `${JSON.stringify(replayRecord())}\n`, 'utf8')

  const { exitCode, stdout, stderr } = await runReplayCli(['--input', replayPath, '--json'])

  assert.equal(exitCode, 0, stderr)
  const summary = JSON.parse(stdout)
  assert.equal(summary.totalRecords, 1)
  assert.equal(summary.routes[0].routeId, 'ctx-attn:test-route')

  const persisted = readFileSync(replayPath, 'utf8')
  assert.equal(persisted.includes('old payload'), false)
})

test('evaluateContextAttentionReplayBenchmark enforces manifest thresholds and case expectations', () => {
  const benchmarkDir = mkdtempSync(join(tmpdir(), 'velaros-context-attention-benchmark-'))
  const replayPath = join(benchmarkDir, 'routes.jsonl')
  const manifestPath = join(benchmarkDir, 'manifest.json')
  writeFileSync(replayPath, `${JSON.stringify(replayRecord())}\n`, 'utf8')
  writeFileSync(
    manifestPath,
    JSON.stringify({
      schemaVersion: 1,
      name: 'context-attention-seed',
      inputs: ['routes.jsonl'],
      thresholds: {
        minTokenReduction: 0.5,
        maxFatalViolations: 0,
        maxHardRetentionViolations: 0,
        maxStaleEvidenceInlineBlocks: 0,
        minLatestUserRetainedRate: 1,
        minFailureEvidenceRetainedRate: 1,
        minPinnedEvidenceRetainedRate: 1,
        minStatefulToolRetainedRate: 1,
        minRecallToolResidentRate: 1,
      },
      cases: [
        {
          id: 'tool-payload-pressure-keeps-failure-evidence',
          routeIds: ['ctx-attn:test-route'],
          expectations: {
            mustRetainBlockIds: ['message:2', 'message:3', 'pinned-evidence:constraint'],
            mustNotDowngradeBlockIds: ['message:4'],
            mustHandleBlockIds: ['message:1'],
            mustDropBlockIds: ['retrieval:old-file'],
            requireRecallToolResident: true,
            maxStaleEvidenceInlineBlocks: 0,
          },
        },
      ],
    }),
    'utf8'
  )

  const manifest = loadContextAttentionBenchmarkManifest(manifestPath)
  const result = evaluateContextAttentionReplayBenchmark(manifest)

  assert.equal(result.schemaVersion, 1)
  assert.equal(result.passed, true)
  assert.equal(result.totalCases, 1)
  assert.equal(result.evaluatedCases, 1)
  assert.equal(result.failures.length, 0)
  assert.equal(result.cases[0]?.passed, true)
  assert.equal(result.evaluation.totalRecords, 1)
})

test('evaluateContextAttentionReplayBenchmark reports expectation failures', () => {
  const benchmarkDir = mkdtempSync(join(tmpdir(), 'velaros-context-attention-benchmark-fail-'))
  const replayPath = join(benchmarkDir, 'routes.jsonl')
  const manifestPath = join(benchmarkDir, 'manifest.json')
  writeFileSync(replayPath, `${JSON.stringify(replayRecord())}\n`, 'utf8')
  writeFileSync(
    manifestPath,
    JSON.stringify({
      schemaVersion: 1,
      name: 'context-attention-failing-seed',
      inputs: ['routes.jsonl'],
      cases: [
        {
          id: 'wrong-handle-expectation',
          routeIds: ['ctx-attn:test-route'],
          expectations: {
            mustRetainBlockIds: ['message:1'],
          },
        },
      ],
    }),
    'utf8'
  )

  const result = evaluateContextAttentionReplayBenchmark(
    loadContextAttentionBenchmarkManifest(manifestPath)
  )

  assert.equal(result.passed, false)
  assert.equal(result.failures.length, 1)
  assert.match(result.failures[0]?.message ?? '', /message:1/)
  assert.match(result.failures[0]?.message ?? '', /retain/)
})

test('context attention benchmark CLI prints JSON and fails the process on benchmark failure', async () => {
  const benchmarkDir = mkdtempSync(join(tmpdir(), 'velaros-context-attention-benchmark-cli-'))
  const replayPath = join(benchmarkDir, 'routes.jsonl')
  const manifestPath = join(benchmarkDir, 'manifest.json')
  writeFileSync(replayPath, `${JSON.stringify(replayRecord())}\n`, 'utf8')
  writeFileSync(
    manifestPath,
    JSON.stringify({
      schemaVersion: 1,
      name: 'context-attention-cli-seed',
      inputs: ['routes.jsonl'],
      thresholds: {
        minTokenReduction: 0.9,
      },
      cases: [],
    }),
    'utf8'
  )

  const { exitCode, stdout, stderr } = await runBenchmarkCli([
    '--manifest',
    manifestPath,
    '--json',
  ])

  assert.equal(exitCode, 1)
  assert.equal(stderr, '')
  const result = JSON.parse(stdout)
  assert.equal(result.passed, false)
  assert.match(result.failures[0]?.message ?? '', /minTokenReduction/)
})
