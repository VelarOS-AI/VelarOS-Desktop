/**
 * @test-meta
 * title: Local system kernel metrics
 * summary: Main · System：本地 system-tools kernel 通过平台兼容层采样 CPU、磁盘和进程指标。
 * area: main
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { test } from 'bun:test'

import { PlatformCompatibility } from '@velaros/core/utils/PlatformCompatibilityHelper'
import { createLocalSystemKernel } from '@velaros/system-tools'

test('LocalSystemKernel samples platform metrics through compatibility commands', async () => {
  const rootPath = await mkdtemp(join(tmpdir(), 'vela-local-kernel-metrics-'))
  const platformTools = new PlatformCompatibility({
    platform: process.platform,
    env: process.env,
  })

  try {
    const kernel = createLocalSystemKernel({ cwd: rootPath })
    const metrics = await kernel.getSystemMetrics()

    assert.ok(metrics.cpuCoreCount > 0)
    assert.ok(metrics.memoryTotalBytes > 0)
    assert.ok(metrics.memoryUsedBytes >= 0)
    assert.ok(Array.isArray(metrics.topProcesses))

    if (platformTools.getCpuUsageCommandSpec()) {
      assert.notEqual(metrics.cpuUsagePercent, null)
    }

    if (platformTools.getDiskStatsCommandSpec()) {
      assert.notEqual(metrics.diskTotalBytes, null)
      assert.notEqual(metrics.diskUsedBytes, null)
      assert.notEqual(metrics.diskUsagePercent, null)
    }
  } finally {
    await rm(rootPath, { recursive: true, force: true })
  }
})
