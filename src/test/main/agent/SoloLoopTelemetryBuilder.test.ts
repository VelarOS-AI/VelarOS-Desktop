/**
 * @test-meta
 * title: Solo loop telemetry builders
 * summary: 主进程 · 智能体：验证 SoloLoop turn context telemetry 的纯构建行为。
 * area: main
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import {
  buildSoloRunProfileTelemetry,
  buildSoloToolSchemaTelemetry,
} from '@velaros/agent-runtime'

test('buildSoloToolSchemaTelemetry reports schema savings against direct baseline', () => {
  const telemetry = buildSoloToolSchemaTelemetry({
    toolContext: {
      codingSession: {
        getToolSurfaceProfile: () => 'guided',
      },
    },
    allowedTools: ['tool_map', 'tool_find'],
    estimateCurrentSerializedChars: () => 1_200,
    estimateBaselineSerializedChars: (_toolContext, profile, allowedTools) => {
      assert.equal(profile, 'direct')
      assert.deepEqual(allowedTools, ['tool_map', 'tool_find'])
      return 2_000
    },
  })

  assert.deepEqual(telemetry, {
    currentProfile: 'guided',
    baselineProfile: 'direct',
    currentSerializedChars: 1_200,
    baselineSerializedChars: 2_000,
    savedChars: 800,
    overheadChars: 0,
    savedPercent: 40,
    currentEstimatedTokens: 300,
    baselineEstimatedTokens: 500,
    savedTokens: 200,
  })
})

test('buildSoloToolSchemaTelemetry returns null when either estimator is unavailable', () => {
  const telemetry = buildSoloToolSchemaTelemetry({
    toolContext: {
      codingSession: {
        getToolSurfaceProfile: () => 'guided',
      },
    },
    allowedTools: ['tool_map'],
    estimateCurrentSerializedChars: () => undefined,
    estimateBaselineSerializedChars: () => 2_000,
  })

  assert.equal(telemetry, null)
})

test('buildSoloRunProfileTelemetry counts all dropped tools but keeps payload compact', () => {
  const droppedTools = Array.from({ length: 45 }, (_value, index) => `tool_${index}`)
  const telemetry = buildSoloRunProfileTelemetry({
    profile: 'balanced',
    reason: 'context-window<=200000',
    contextWindow: 200_000,
    maxToolCount: 32,
    maxSystemPromptChars: 40_000,
    baseAllowedToolCount: 60,
    exposedToolCount: 30,
    droppedTools,
    systemPromptChars: 8_000,
    skippedPromptSegments: [
      {
        id: 'a',
        label: 'A',
        source: 'runtime',
        stability: 'dynamic',
        priority: 1,
        reason: 'trimmed by run profile budget',
      },
      {
        id: 'b',
        label: 'B',
        source: 'runtime',
        stability: 'dynamic',
        priority: 1,
        reason: 'not relevant',
      },
    ],
  })

  assert.equal(telemetry.droppedToolCount, 45)
  assert.equal(telemetry.droppedTools.length, 40)
  assert.deepEqual(telemetry.droppedTools.slice(0, 2), ['tool_0', 'tool_1'])
  assert.equal(telemetry.promptTrimmedSegmentCount, 1)
})
