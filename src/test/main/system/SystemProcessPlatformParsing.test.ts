/**
 * @test-meta
 * title: 系统进程跨平台解析
 * summary: Main · System：验证 Windows/Linux 系统采样命令输出能解析为统一运行时数据。
 * area: main
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'

import { test } from 'bun:test'

import {
  parseCpuUsagePercent,
  parseDiskStats,
  parseOpenPortEntries,
  parseProcessRows,
  parseSwapStats,
} from '@velaros/core/utils/SystemProcessParsers'

test('parseProcessRows parses Windows TSV process output', () => {
  const rows = parseProcessRows(
    '4242\t100\tDESKTOP\\dev\t2026-06-19T08:30:00.0000000+08:00\tRunning\t12.5\t512000\tnode.exe\tnode server.js\n',
    'win32'
  )

  assert.deepEqual(rows, [
    {
      pid: 4242,
      ppid: 100,
      user: 'DESKTOP\\dev',
      startTime: '2026-06-19T08:30:00.0000000+08:00',
      status: 'Running',
      cpuPercent: 12.5,
      memoryBytes: 512000 * 1024,
      name: 'node.exe',
      command: 'node server.js',
    },
  ])
})

test('parseOpenPortEntries parses Windows TSV listening ports', () => {
  const entries = parseOpenPortEntries('4242\tnode\t0.0.0.0\t5173\tListen\n', 'win32')

  assert.deepEqual(entries, [
    {
      pid: 4242,
      processName: 'node',
      address: '0.0.0.0',
      port: 5173,
      state: 'Listen',
    },
  ])
})

test('parseOpenPortEntries keeps POSIX address and port separated', () => {
  const entries = parseOpenPortEntries('p4242\ncnode\nn127.0.0.1:5173\nTST=LISTEN\n', 'linux')

  assert.deepEqual(entries, [
    {
      pid: 4242,
      processName: 'node',
      address: '127.0.0.1',
      port: 5173,
      state: 'LISTEN',
    },
  ])
})

test('parseCpuUsagePercent parses Linux /proc/stat totals', () => {
  assert.equal(parseCpuUsagePercent('cpu  100 0 50 800 50 0 0 0 0 0\n', 'linux'), 15)
})

test('parseSwapStats parses Linux /proc/meminfo swap values', () => {
  assert.deepEqual(parseSwapStats('SwapTotal:       2097152 kB\nSwapFree:         524288 kB\n', 'linux'), {
    usedBytes: 1610612736,
    totalBytes: 2147483648,
  })
})

test('parseDiskStats parses Windows logical disk TSV values', () => {
  assert.deepEqual(parseDiskStats('21474836480\t107374182400\n', 'win32'), {
    usedBytes: 21474836480,
    totalBytes: 107374182400,
  })
})
