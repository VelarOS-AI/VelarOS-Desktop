/**
 * @test-meta
 * title: 浏览器性能 trace 引擎与采集器
 * summary: 主进程 · 浏览器基础设施：CDP Tracing 采集、DevTools trace 引擎解析/摘要/insight、堆快照流式采集。
 * area: main
 */
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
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

test('trace engine parses fixture and formats a summary', async () => {
  // basic fixture 极小,insight set 的有无随运行时(bun/node)环境略有差异;
  // 这里只锁 parse+summary 兼容性,insight 断言走真实导航 fixture。
  const events = loadFixtureTraceEvents()
  const recording = await parseBrowserTraceEvents(events)

  const summary = await formatBrowserTraceSummary(recording)
  assert.ok(summary.includes('insight'), 'summary 应包含 insight 清单')
})

test('trace engine rejects empty event lists', async () => {
  await assert.rejects(() => parseBrowserTraceEvents([]), /没有采集到任何事件/)
})

test('vendored trace engine remains safe for esbuild main-process bundling', async () => {
  const repoRoot = join(import.meta.dirname, '../../../../..')
  const tempDir = await mkdtemp(join(tmpdir(), 'velaros-devtools-engine-bundle-'))
  try {
    const entry = join(
      repoRoot,
      'packages/browser-runtime/vendor/devtools-performance-engine/devtoolsPerformanceEngine.mjs'
    )
    const outfile = join(tempDir, 'devtoolsPerformanceEngine.mjs')
    const result = spawnSync(
      join(repoRoot, 'node_modules/.bin/esbuild'),
      [
        entry,
        '--bundle',
        '--format=esm',
        '--platform=node',
        '--target=node22',
        `--outfile=${outfile}`,
        '--log-limit=0',
      ],
      {
        cwd: repoRoot,
        encoding: 'utf8',
      }
    )

    assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`.trim())
  } finally {
    await rm(tempDir, { recursive: true, force: true })
  }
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

test('CdpScreencastRecorder acks frames, respects frame limit, and stops cleanly', async () => {
  const { CdpScreencastRecorder } = await import('@velaros/browser-runtime')
  const calls: Array<{ method: string; params?: Record<string, unknown> }> = []
  const listeners = new Map<string, Set<(params: unknown) => void>>()
  const transport = {
    send: async <T = unknown>(method: string, params?: Record<string, unknown>): Promise<T> => {
      calls.push({ method, params })
      return undefined as T
    },
    onEvent: <T = unknown>(method: string, listener: (params: T) => void) => {
      const set = listeners.get(method) ?? new Set()
      set.add(listener as (params: unknown) => void)
      listeners.set(method, set)
      return () => set.delete(listener as (params: unknown) => void)
    },
  }

  const recorder = new CdpScreencastRecorder(transport)
  await recorder.start({ maxWidth: 800, maxHeight: 1200, everyNthFrame: 2, maxFrames: 2 })
  assert.equal(recorder.isRunning(), true)
  assert.equal(calls[0]?.method, 'Page.startScreencast')

  const emit = (sessionId: number) => {
    for (const listener of listeners.get('Page.screencastFrame') ?? []) {
      listener({ data: Buffer.from(`frame-${sessionId}`).toString('base64'), sessionId, metadata: { timestamp: sessionId } })
    }
  }
  emit(1)
  emit(2)
  emit(3) // 超过 maxFrames,应被丢弃
  await new Promise((resolve) => setTimeout(resolve, 0))

  const ackCount = calls.filter((call) => call.method === 'Page.screencastFrameAck').length
  assert.equal(ackCount, 3, '每帧都应 ack(含超限帧)')

  const { frames, frameLimitReached } = await recorder.stop()
  assert.equal(frames.length, 2)
  assert.equal(frameLimitReached, true)
  assert.equal(frames[0]!.bytes.toString('utf8'), 'frame-1')
  assert.equal(recorder.isRunning(), false)
  assert.ok(calls.some((call) => call.method === 'Page.stopScreencast'))
})

test('encodeScreencastFramesToGif composes a playable GIF from decoded frames', async () => {
  const { encodeScreencastFramesToGif } = await import('@velaros/browser-runtime')
  const solidFrame = (r: number, g: number, b: number) => {
    const rgba = Buffer.alloc(4 * 4 * 4)
    for (let i = 0; i < rgba.length; i += 4) {
      rgba[i] = r; rgba[i + 1] = g; rgba[i + 2] = b; rgba[i + 3] = 255
    }
    return rgba
  }
  const frames = [
    { bytes: Buffer.from('a'), timestamp: 10.0 },
    { bytes: Buffer.from('b'), timestamp: 10.2 },
  ]
  const colors = [solidFrame(255, 0, 0), solidFrame(0, 0, 255)]
  let decodeIndex = 0
  const gif = encodeScreencastFramesToGif(frames, {
    decode: () => ({ width: 4, height: 4, rgba: colors[decodeIndex++]! }),
  })

  assert.equal(gif.subarray(0, 6).toString('ascii'), 'GIF89a')
  assert.ok(gif.byteLength > 50)

  // 空帧序列报错
  assert.throws(
    () => encodeScreencastFramesToGif([], { decode: () => null }),
    /没有采集到任何帧/
  )
})

test('trace engine yields populated insights on a real navigation trace (i18n bootstrap regression)', async () => {
  // 实机维基导航 trace:曾因 i18n 未引导导致所有 insight runner 抛错,model 恒空。
  const gz = readFileSync(
    join(import.meta.dirname, '../../../fixtures/browser/wikipedia-navigation-trace.json.gz')
  )
  const events = (JSON.parse(gunzipSync(gz).toString('utf8')) as { traceEvents: unknown[] })
    .traceEvents
  const recording = await parseBrowserTraceEvents(events)

  // set 命名随运行时环境略有差异(是否生成 NO_NAVIGATION),动态取导航 set。
  const navigationSetId = recording.insightSetIds.find((id) => id.startsWith('NAVIGATION'))
  assert.ok(navigationSetId, `应存在导航 insight set,实际:${recording.insightSetIds.join(',')}`)

  // 未命中 set 的错误路径应报可用 set
  await assert.rejects(
    () => formatBrowserTraceInsight(recording, 'no-such-set', 'LCPBreakdown'),
    /insightSetId 不存在/
  )

  // 错误路径必须能列出非空可用值(agent 靠它自纠)
  await assert.rejects(
    () => formatBrowserTraceInsight(recording, navigationSetId, 'NoSuchInsight'),
    (error: Error) => /LCPBreakdown/.test(error.message) && /RenderBlocking/.test(error.message)
  )

  const output = await formatBrowserTraceInsight(recording, navigationSetId, 'LCPBreakdown')
  assert.ok(output.length > 100, 'LCPBreakdown 分析应有实质内容')

  const summary = await formatBrowserTraceSummary(recording)
  assert.ok(summary.includes('LCP'), '摘要应包含 LCP 指标')
})

test('extractKeyMetricsFromSummary lifts top-line CWV from a real navigation summary', async () => {
  const { extractKeyMetricsFromSummary, formatBrowserTraceSummary: fmt } = await import(
    '@velaros/browser-runtime'
  )
  const gz = readFileSync(
    join(import.meta.dirname, '../../../fixtures/browser/wikipedia-navigation-trace.json.gz')
  )
  const events = (JSON.parse(gunzipSync(gz).toString('utf8')) as { traceEvents: unknown[] })
    .traceEvents
  const recording = await parseBrowserTraceEvents(events)
  const summary = await fmt(recording)

  const keyMetrics = extractKeyMetricsFromSummary(summary)
  // 关键回归:CLS 曾因 summary 被折叠而对 agent 不可达;keyMetrics 必须紧凑且含 LCP+CLS。
  assert.match(keyMetrics, /LCP\s/)
  assert.match(keyMetrics, /CLS\s/)
  assert.ok(keyMetrics.length < 400, `keyMetrics 应紧凑,实际 ${keyMetrics.length} 字`)
  // breakdown 子项(TTFB/Load delay)不应混进顶层
  assert.doesNotMatch(keyMetrics, /Load delay/)
})

test('extractKeyMetricsFromSummary degrades gracefully on metric-less summary', async () => {
  const { extractKeyMetricsFromSummary } = await import('@velaros/browser-runtime')
  assert.match(extractKeyMetricsFromSummary('URL: x\nno metrics here'), /未从摘要解析/)
})
