import '../../setup/bunExtensions'

import { describe, expect, test } from 'bun:test'

import { InMemoryKernelToolOutputStore } from '../../../packages/agent-runtime/src/kernel/tool-output-store'
import { isSerializedContextRefCandidateText } from '../../../packages/agent-runtime/src/agent/context/ProviderRequestCompiler'

// B3 锁:三生产者改名后的信封形状 + contextRefCount 计数纳旧键代际。

describe('kernel tool-output 投影:统一信封', () => {
  test('InMemory 投影升级为 __contextRef 信封,ref=toolCallId 显式 tool-payload(死桩复活)', async () => {
    const store = new InMemoryKernelToolOutputStore({ projectionChars: 64 })
    const result = await store.project({
      sessionId: 's1',
      toolCallId: 'call_b3',
      toolName: 'ws_read',
      output: 'x'.repeat(500),
    })
    const projection = result.output as Record<string, unknown>
    expect(projection.__contextRef).toBe('tool-output')
    expect(projection.ref).toBe('call_b3')
    const retrieval = projection.retrieval as { args: { ref: string; refKind: string } }
    // 旧 InMemory 投影无 retrieval(死桩);且 outputId 形如 session:tool-output:1
    // 若当 ref 会被冒号数前缀推断误判——ref 必须是 toolCallId + 显式 refKind。
    expect(retrieval.args.ref).toBe('call_b3')
    expect(retrieval.args.refKind).toBe('tool-payload')
    expect((projection.meta as Record<string, unknown>).outputId).toBeTruthy()
    expect(projection.excerptTruncated).toBe(true)
  })

  test('小输出不折叠原样透传', async () => {
    const store = new InMemoryKernelToolOutputStore({ projectionChars: 1_000 })
    const result = await store.project({
      toolCallId: 'call_small',
      toolName: 'ws_stat',
      output: { ok: true },
    })
    expect(result.stored).toBeNull()
    expect(result.output).toEqual({ ok: true })
  })
})

describe('contextRefCount 计数纳旧键代际', () => {
  test('旧键序列化文本也算 candidate(先决:recall_context 恒强插显式面)', () => {
    expect(isSerializedContextRefCandidateText(JSON.stringify({ __contextRef: 'tool-output' }))).toBe(true)
    expect(isSerializedContextRefCandidateText(JSON.stringify({ __kernelRef: 'tool-output' }))).toBe(true)
    expect(isSerializedContextRefCandidateText(JSON.stringify({ __truncated: true }))).toBe(true)
    expect(
      isSerializedContextRefCandidateText(JSON.stringify({ __contextSummary: 'attention-grounded-summary' }))
    ).toBe(true)
  })

  test('普通文本/非 JSON 形不误伤', () => {
    expect(isSerializedContextRefCandidateText('正文提到 __truncated 不算')).toBe(false)
    expect(isSerializedContextRefCandidateText(JSON.stringify({ data: 'ok' }))).toBe(false)
  })
})
