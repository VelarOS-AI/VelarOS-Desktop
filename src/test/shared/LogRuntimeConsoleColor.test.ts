/**
 * @test-meta
 * title: 日志控制台颜色
 * summary: Core · Logger：验证不同日志级别的控制台输出有颜色，低信息量元数据为灰色。
 * area: shared
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { LogRuntime } from '@velaros/core/logger'

const ESC = String.fromCharCode(27)

test('LogRuntime console output colorizes level states and grays metadata', async () => {
  const calls: Record<'log' | 'info' | 'warn' | 'error', unknown[][]> = {
    log: [],
    info: [],
    warn: [],
    error: [],
  }
  const original = {
    log: console.log,
    info: console.info,
    warn: console.warn,
    error: console.error,
  }

  console.log = (...args: unknown[]) => {
    calls.log.push(args)
  }
  console.info = (...args: unknown[]) => {
    calls.info.push(args)
  }
  console.warn = (...args: unknown[]) => {
    calls.warn.push(args)
  }
  console.error = (...args: unknown[]) => {
    calls.error.push(args)
  }

  const runtime = new LogRuntime({
    environment: 'development',
    platform: 'node',
    level: 'trace',
  })

  try {
    const log = runtime.tag('ColorTest')
    log.trace('trace detail')
    log.debug('debug detail')
    log.info('normal detail')
    log.success('done')
    log.warn('careful')
    log.error('failed')
    log.fatal('fatal')

    const traceTag = String(calls.log[0]?.[0])
    assert.ok(traceTag.startsWith(`${ESC}[90m`))
    assert.match(traceTag.slice(`${ESC}[90m`.length), /^\d\d:\d\d:\d\d/)

    assertIncludes(traceTag, `${ESC}[90m[TRC]${ESC}[0m`)
    assertIncludes(String(calls.log[1]?.[0]), `${ESC}[36m[DBG]${ESC}[0m`)
    assertIncludes(String(calls.info[0]?.[0]), `${ESC}[34m[INF]${ESC}[0m`)
    assertIncludes(String(calls.info[1]?.[0]), `${ESC}[32m[SUC]${ESC}[0m`)
    assertIncludes(String(calls.warn[0]?.[0]), `${ESC}[33m[WRN]${ESC}[0m`)
    assertIncludes(String(calls.error[0]?.[0]), `${ESC}[31m[ERR]${ESC}[0m`)
    assertIncludes(String(calls.error[1]?.[0]), `${ESC}[35m[FTL]${ESC}[0m`)
    assertIncludes(String(calls.error[1]?.[0]), `${ESC}[90m[ColorTest]${ESC}[0m`)
    assert.equal(String(calls.warn[0]?.[1]).includes(ESC), false)
  } finally {
    console.log = original.log
    console.info = original.info
    console.warn = original.warn
    console.error = original.error
    await runtime.dispose()
  }
})

function assertIncludes(value: string, expected: string): void {
  assert.ok(value.includes(expected), `Expected ${JSON.stringify(value)} to include ${JSON.stringify(expected)}`)
}
