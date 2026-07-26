import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import {
  env,
  readAgentExecutionLimitOverrides,
} from '../../../../apps/desktop/src/main/EnvSchema'

const AgentExecutionEnvKeys = [
  'VELAROS_AGENT_EXECUTION_WALL_CLOCK_TIMEOUT_MS',
  'VELAROS_AGENT_GOAL_WALL_CLOCK_TIMEOUT_MS',
  'VELAROS_AGENT_MAX_TURNS',
  'VELAROS_SUB_AGENT_SOFT_DEADLINE_MS',
  'VELAROS_SUB_AGENT_MAX_TURNS',
  'VELAROS_AGENT_STREAM_IDLE_TIMEOUT_MS',
] as const

function withAgentExecutionEnv(
  values: Partial<Record<(typeof AgentExecutionEnvKeys)[number], string>>,
  run: () => void
): void {
  const original = Object.fromEntries(
    AgentExecutionEnvKeys.map((key) => [key, process.env[key]])
  )
  try {
    for (const key of AgentExecutionEnvKeys) {
      const value = values[key]
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
    run()
  } finally {
    for (const key of AgentExecutionEnvKeys) {
      const value = original[key]
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  }
}

void describe('main process environment', () => {
  void test('uses the production VelarOS Cloud endpoint when no override is configured', () => {
    const original = process.env.VELAROS_CLOUD_URL
    try {
      delete process.env.VELAROS_CLOUD_URL
      assert.equal(env.VELAROS_CLOUD_URL, 'https://8.152.209.233/api')

      process.env.VELAROS_CLOUD_URL = '   '
      assert.equal(env.VELAROS_CLOUD_URL, 'https://8.152.209.233/api')

      process.env.VELAROS_CLOUD_URL = '  http://127.0.0.1:4410  '
      assert.equal(env.VELAROS_CLOUD_URL, 'http://127.0.0.1:4410')
    } finally {
      if (original === undefined) delete process.env.VELAROS_CLOUD_URL
      else process.env.VELAROS_CLOUD_URL = original
    }
  })

  void test('maps external Agent execution limits into the Kernel injection shape', () => {
    withAgentExecutionEnv(
      {
        VELAROS_AGENT_EXECUTION_WALL_CLOCK_TIMEOUT_MS: '60000',
        VELAROS_AGENT_GOAL_WALL_CLOCK_TIMEOUT_MS: '120000',
        VELAROS_AGENT_MAX_TURNS: 'unlimited',
        VELAROS_SUB_AGENT_SOFT_DEADLINE_MS: '30000',
        VELAROS_SUB_AGENT_MAX_TURNS: '8',
        VELAROS_AGENT_STREAM_IDLE_TIMEOUT_MS: '15000',
      },
      () => {
        assert.deepEqual(readAgentExecutionLimitOverrides(), {
          standardExecutionWallClockTimeoutMs: 60_000,
          goalExecutionWallClockTimeoutMs: 120_000,
          primaryMaxTurns: null,
          subAgentSoftDeadlineMs: 30_000,
          subAgentMaxTurns: 8,
          modelStreamIdleTimeoutMs: 15_000,
        })
      }
    )
  })

  void test('rejects invalid external Agent execution limits', () => {
    withAgentExecutionEnv(
      {
        VELAROS_AGENT_STREAM_IDLE_TIMEOUT_MS: 'five-minutes',
      },
      () => {
        assert.throws(
          () => readAgentExecutionLimitOverrides(),
          /VELAROS_AGENT_STREAM_IDLE_TIMEOUT_MS 必须是正整数/u
        )
      }
    )
  })
})
