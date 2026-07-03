/**
 * @test-meta
 * title: 浏览器性能 trace 引擎与采集器
 * summary: 主进程 · 浏览器基础设施：CDP Tracing 采集、DevTools trace 引擎解析/摘要/insight、堆快照流式采集。
 * area: main
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { gunzipSync } from 'node:zlib'

import { test } from 'bun:test'

import {
  captureCdpHeapSnapshot,
  CdpTraceCollector,
  type CdpTraceTransport,
  formatBrowserTraceInsight,
  formatBrowserTraceSummary,
  parseBrowserTraceEvents,
  serializeBrowserTraceToGzip,
} from '@velaros/browser-runtime'

/** chrome-devtools-mcp 的 fixture trace（Apache-2.0），保证与上游引擎兼容性不回退。 */
function loadFixtureTraceEvents(): unknown[] {
  const gz = readFileSync(
    join(import.meta.dirname, '../../../fixtures/browser/basic-trace.json.gz')
  )
  const parsed = JSON.parse(gunzipSync(gz).toString('utf8')) as
    | { traceEvents: unknown[] }
    | unknown[]
  return Array.isArray(parsed) ? parsed : parsed.traceEvents
}

interface FakeTransportCall {
  method: string
  params?: Record<string, unknown>
}

/** 模拟 CDP Tracing 会话：end 后异步派发 tracingComplete，IO.read 分片返回。 */
function createFakeTraceTransport(tracePayload: string): {
  transport: CdpTraceTransport
  calls: FakeTransportCall[]
} {
  const calls: FakeTransportCall[] = []
  const listeners = new Map<string, Set<(params: unknown) => void>>()
  let readOffset = 0
  const chunkSize = 16

  const transport: CdpTraceTransport = {
    send: async <T = unknown>(method: string, params?: Record<string, unknown>): Promise<T> => {
      calls.push({ method, params })
      if (method === 'Tracing.end') {
        queueMicrotask(() => {
          for (const listener of listeners.get('Tracing.tracingComplete') ?? []) {
            listener({ stream: 'stream-1' })
          }
        })
        return undefined as T
      }
      if (method === 'IO.read') {
        const data = tracePayload.slice(readOffset, readOffset + chunkSize)
        readOffset += chunkSize
        return { data, eof: readOffset >= tracePayload.length } as T
      }
      return undefined as T
    },
    onEvent: <T = unknown>(method: string, listener: (params: T) => void) => {
      const set = listeners.get(method) ?? new Set()
      set.add(listener as (params: unknown) => void)
      listeners.set(method, set)
      return () => set.delete(listener as (params: unknown) => void)
    },
  }
  return { transport, calls }
}

test('CdpTraceCollector records start/end and reads trace stream chunks', async () => {
  const payload = JSON.stringify({ traceEvents: [{ ph: 'X', name: 'task' }, { ph: 'I' }] })
  const { transport, calls } = createFakeTraceTransport(payload)
  const collector = new CdpTraceCollector(transport)

  await collector.start()
  assert.equal(collector.isRunning(), true)
  assert.equal(calls[0]?.method, 'Tracing.start')
  assert.equal(calls[0]?.params?.transferMode, 'ReturnAsStream')
  assert.match(String(calls[0]?.params?.categories), /devtools\.timeline/)

  const events = await collector.stop()
  assert.equal(collector.isRunning(), false)
  assert.deepEqual(events, [{ ph: 'X', name: 'task' }, { ph: 'I' }])

  const methods = calls.map((call) => call.method)
  assert.ok(methods.includes('Tracing.end'))
  assert.ok(methods.includes('IO.close'))
})

test('CdpTraceCollector rejects double start and stop without start', async () => {
  const { transport } = createFakeTraceTransport('[]')
  const collector = new CdpTraceCollector(transport)
  await assert.rejects(() => collector.stop(), /没有正在录制/)
  await collector.start()
  await assert.rejects(() => collector.start(), /已在录制/)
})

test('trace engine parses fixture, formats summary, and validates insight lookups', async () => {
  const events = loadFixtureTraceEvents()
  const recording = await parseBrowserTraceEvents(events)

  assert.ok(recording.insightSetIds.length > 0)
  const summary = await formatBrowserTraceSummary(recording)
  assert.ok(summary.includes('insight'), 'summary 应包含 insight 清单')

  await assert.rejects(
    () => formatBrowserTraceInsight(recording, 'no-such-set', 'LCPBreakdown'),
    /insightSetId 不存在/
  )
  await assert.rejects(
    () =>
      formatBrowserTraceInsight(recording, recording.insightSetIds[0]!, 'NoSuchInsight'),
    /insight 不存在/
  )
})

test('trace engine rejects empty event lists', async () => {
  await assert.rejects(() => parseBrowserTraceEvents([]), /没有采集到任何事件/)
})

test('serializeBrowserTraceToGzip roundtrips raw events', async () => {
  const events = loadFixtureTraceEvents()
  const recording = await parseBrowserTraceEvents(events)
  const gz = serializeBrowserTraceToGzip(recording)
  const decoded = JSON.parse(gunzipSync(gz).toString('utf8')) as { traceEvents: unknown[] }
  assert.equal(decoded.traceEvents.length, events.length)
})

test('captureCdpHeapSnapshot streams chunks emitted before command resolution', async () => {
  const listeners = new Map<string, Set<(params: unknown) => void>>()
  const transport = {
    send: async <T = unknown>(method: string): Promise<T> => {
      if (method === 'HeapProfiler.takeHeapSnapshot') {
        for (const listener of listeners.get('HeapProfiler.addHeapSnapshotChunk') ?? []) {
          listener({ chunk: '{"snapshot":' })
          listener({ chunk: '{}}' })
        }
      }
      return undefined as T
    },
    onEvent: <T = unknown>(method: string, listener: (params: T) => void) => {
      const set = listeners.get(method) ?? new Set()
      set.add(listener as (params: unknown) => void)
      listeners.set(method, set)
      return () => set.delete(listener as (params: unknown) => void)
    },
  }

  const parts: string[] = []
  const result = await captureCdpHeapSnapshot(transport, (chunk) => parts.push(chunk))
  assert.equal(parts.join(''), '{"snapshot":{}}')
  assert.equal(result.chunks, 2)
  assert.equal(result.bytes, Buffer.byteLength('{"snapshot":{}}'))

  // 无数据视为失败
  const emptyTransport = { ...transport, send: async <T = unknown>(): Promise<T> => undefined as T }
  await assert.rejects(() => captureCdpHeapSnapshot(emptyTransport, () => undefined), /堆快照/)
})
