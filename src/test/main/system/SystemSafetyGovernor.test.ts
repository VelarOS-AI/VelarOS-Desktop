/**
 * @test-meta
 * title: System safety governor
 * summary: Main · System：安全防护在资源过载时记录后台日志并推送持久全局告警。
 * area: main
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'

import { test } from 'bun:test'

import type { SystemMetricsSnapshot } from '@velaros/core/types'

import { SystemSafetyService } from '../../../main/system/safety/SystemSafetyService'

function criticalMetrics(): SystemMetricsSnapshot {
  return {
    sampledAt: 1_789_000_000_000,
    cpuUsagePercent: 94,
    cpuCoreCount: 8,
    memoryUsedBytes: 31 * 1024 * 1024 * 1024,
    memoryTotalBytes: 32 * 1024 * 1024 * 1024,
    memoryUsagePercent: 96.875,
    swapUsedBytes: 7 * 1024 * 1024 * 1024,
    swapTotalBytes: 8 * 1024 * 1024 * 1024,
    swapUsagePercent: 87.5,
    diskUsedBytes: null,
    diskTotalBytes: null,
    diskUsagePercent: null,
    loadAverage: {
      oneMinute: 14,
      fiveMinutes: 12,
      fifteenMinutes: 9,
    },
    levels: {
      cpu: 'high',
      memory: 'high',
      swap: 'high',
      disk: 'unknown',
      load: 'high',
    },
    topProcesses: [
      {
        pid: 4242,
        ppid: 1,
        name: 'VelarOS',
        command: '/Applications/VelarOS.app/Contents/MacOS/VelarOS',
        cwd: null,
        startTime: null,
        user: 'mac',
        cpuPercent: 88,
        memoryBytes: 4 * 1024 * 1024 * 1024,
        status: 'running',
      },
    ],
  }
}

test('SystemSafetyService emits a persistent protective alert and appends backend log records', async () => {
  const logs: any[] = []
  const alerts: any[] = []
  const service = new SystemSafetyService({
    getConfig: () => ({
      enabled: true,
      mode: 'protective',
      sampleIntervalMs: 30_000,
      cpuUsageWarnPercent: 80,
      cpuUsageCriticalPercent: 92,
      memoryUsageWarnPercent: 82,
      memoryUsageCriticalPercent: 94,
      swapUsageWarnPercent: 35,
      swapUsageCriticalPercent: 65,
      loadWarnPercent: 110,
      loadCriticalPercent: 140,
      velarosProcessMemoryWarnBytes: 2 * 1024 * 1024 * 1024,
      velarosProcessMemoryCriticalBytes: 3 * 1024 * 1024 * 1024,
      modelDiagnosisEnabled: true,
    }),
    collectTelemetry: async () => ({
      metrics: criticalMetrics(),
      velarosProcess: {
        pid: 4242,
        memoryBytes: 4 * 1024 * 1024 * 1024,
        cpuPercent: 88,
      },
    }),
    appendLog: async (record) => {
      logs.push(record)
    },
    emitAlert: (alert) => {
      alerts.push(alert)
    },
    generateReport: async ({ analysis }) => ({
      title: '安全 AI 诊断报告',
      summary: `模型判断：${analysis.summary}`,
      severity: analysis.level,
      generatedBy: 'model',
      sections: [
        {
          title: '主要风险',
          body: '内存和 CPU 同时接近危险阈值，继续执行可能导致系统卡顿。',
          tone: 'danger',
        },
      ],
      evidence: ['VelarOS RSS 4GiB', 'CPU 88%'],
      options: [
        {
          actionId: 'stop-session',
          label: '立即终止 session',
          description: '停止当前模型执行。',
          command: 'abort-session',
        },
        {
          actionId: 'stop-session-background-tasks',
          label: '停止后台任务',
          description: '释放后台任务占用。',
          command: 'terminate-background-tasks',
        },
        {
          actionId: 'keep-running',
          label: '继续观察',
          description: '用户确认继续。',
          command: 'continue-monitoring',
        },
      ],
    }),
    now: () => 1_789_000_000_123,
  })

  const result = await service.evaluateSessionSafety({
    sessionId: 'session-hot',
    trigger: 'turn-boundary',
  })

  assert.equal(result.level, 'critical')
  assert.equal(alerts.length, 1)
  assert.equal(alerts[0].persistent, true)
  assert.equal(alerts[0].autoClose, false)
  assert.equal(alerts[0].report.generatedBy, 'model')
  assert.equal(alerts[0].report.title, '安全 AI 诊断报告')
  assert.match(alerts[0].report.sections[0].body, /内存和 CPU/u)
  assert.deepEqual(
    alerts[0].actions.map((action: any) => action.id),
    ['stop-session', 'stop-session-background-tasks', 'keep-running', 'custom-user-command']
  )
  assert.deepEqual(
    alerts[0].actions.map((action: any) => action.command),
    ['abort-session', 'terminate-background-tasks', 'continue-monitoring', 'custom-user-command']
  )
  assert.equal(logs.length, 1)
  assert.equal(logs[0].kind, 'diagnosis')
  assert.equal(logs[0].sessionId, 'session-hot')
  assert.equal(logs[0].analysis.mode, 'protective')
  assert.equal(logs[0].report.generatedBy, 'model')
  assert.match(logs[0].analysis.summary, /memory|cpu|load/u)
})

test('SystemSafetyService sends user safety chat input to the safety model without applying actions', async () => {
  const logs: any[] = []
  const alerts: any[] = []
  const chatInputs: any[] = []
  let abortCount = 0
  const service = new SystemSafetyService({
    getConfig: () => ({
      enabled: true,
      mode: 'protective',
      sampleIntervalMs: 30_000,
      cpuUsageWarnPercent: 80,
      cpuUsageCriticalPercent: 92,
      memoryUsageWarnPercent: 82,
      memoryUsageCriticalPercent: 94,
      swapUsageWarnPercent: 35,
      swapUsageCriticalPercent: 65,
      loadWarnPercent: 110,
      loadCriticalPercent: 140,
      velarosProcessMemoryWarnBytes: 2 * 1024 * 1024 * 1024,
      velarosProcessMemoryCriticalBytes: 3 * 1024 * 1024 * 1024,
      modelDiagnosisEnabled: true,
    }),
    collectTelemetry: async () => ({
      metrics: criticalMetrics(),
      velarosProcess: {
        pid: 4242,
        memoryBytes: 4 * 1024 * 1024 * 1024,
        cpuPercent: 88,
      },
    }),
    appendLog: async (record) => {
      logs.push(record)
    },
    emitAlert: (alert) => {
      alerts.push(alert)
    },
    generateChatReply: async (input) => {
      chatInputs.push(input)
      return '建议先停止后台任务，并保留当前 session 让用户确认。'
    },
    now: () => 1_789_000_000_123,
  })
  service.setSessionController({
    abortSourceSession: () => {
      abortCount += 1
      return true
    },
  })

  await service.evaluateSessionSafety({
    sessionId: 'session-hot',
    trigger: 'turn-boundary',
  })
  const result = await service.sendSafetyChatMessage({
    sessionId: 'session-hot',
    alertId: alerts[0].id,
    message: '先不要终止，告诉我是否只停后台任务就够了。',
    history: [
      {
        role: 'assistant',
        content: '当前电脑压力偏高。',
      },
    ],
  })

  assert.equal(result.reply.role, 'assistant')
  assert.match(result.reply.content, /停止后台任务/u)
  assert.equal(result.history.length, 3)
  assert.equal(chatInputs.length, 1)
  assert.equal(chatInputs[0].alert.id, alerts[0].id)
  assert.equal(chatInputs[0].message, '先不要终止，告诉我是否只停后台任务就够了。')
  assert.equal(abortCount, 0)
  assert.equal(logs.some((record) => record.kind === 'action'), false)
})
