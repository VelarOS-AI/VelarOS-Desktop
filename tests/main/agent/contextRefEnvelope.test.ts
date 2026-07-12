import { describe, expect, test } from 'bun:test'

import {
  buildContextRefEnvelope,
  isFoldStubText,
  normalizeLegacyFoldStub,
} from '../../../packages/agent-runtime/src/agent/context/contextRefEnvelope'

// B1 地基锁:统一嗅探认全部代际的桩;旧键归一只读且形状正确;双重折叠回归。

describe('isFoldStubText:任意代际折叠桩统一嗅探', () => {
  test('新信封 __contextRef 认', () => {
    expect(isFoldStubText(JSON.stringify({ __contextRef: 'tool-payload-ref', ref: 'x' }))).toBe(true)
  })

  test('旧键 __kernelRef/__truncated/__contextSummary 全认(双重折叠回归的根)', () => {
    expect(isFoldStubText(JSON.stringify({ __kernelRef: 'tool-output', preview: 'p' }))).toBe(true)
    expect(isFoldStubText(JSON.stringify({ __truncated: true, originalLength: 9 }))).toBe(true)
    expect(
      isFoldStubText(JSON.stringify({ __contextSummary: 'attention-grounded-summary' }))
    ).toBe(true)
  })

  test('普通工具输出不误伤(含相似词的正文/非 JSON)', () => {
    expect(isFoldStubText('普通文本提到 __contextRef 也不算')).toBe(false)
    expect(isFoldStubText(JSON.stringify({ data: 'ok', rows: [1, 2] }))).toBe(false)
  })
})

describe('normalizeLegacyFoldStub:旧键→信封只读归一', () => {
  test('__kernelRef 桩归一(payloadRef 优先,refKind 显式)', () => {
    const env = normalizeLegacyFoldStub({
      __kernelRef: 'tool-output',
      toolCallId: 'call_1',
      toolName: 'ws_read',
      payloadRef: 'ctx-payload:s:h',
      preview: '头尾预览',
      chars: 50_000,
    })
    expect(env?.__contextRef).toBe('tool-output')
    expect(env?.ref).toBe('ctx-payload:s:h')
    expect(env?.retrieval.args.refKind).toBe('payload-ref')
    expect(env?.excerpt).toBe('头尾预览')
  })

  test('__kernelRef 无 payloadRef 时回落 toolCallId + tool-payload', () => {
    const env = normalizeLegacyFoldStub({ __kernelRef: 'tool-output', toolCallId: 'call_2' })
    expect(env?.ref).toBe('call_2')
    expect(env?.retrieval.args.refKind).toBe('tool-payload')
  })

  test('__truncated 桩归一;无 toolCallId 时返回 null(保留原文)', () => {
    const env = normalizeLegacyFoldStub({ __truncated: true, toolCallId: 'call_3', originalLength: 7 })
    expect(env?.__contextRef).toBe('history-budget-truncated')
    expect(normalizeLegacyFoldStub({ __truncated: true })).toBeNull()
  })

  test('builder 恒带版本号', () => {
    const env = buildContextRefEnvelope({
      __contextRef: 'tool-payload-ref',
      ref: 'ctx-payload:a:b',
      retrieval: { tool: 'recall_context', args: { ref: 'ctx-payload:a:b', refKind: 'payload-ref' } },
    })
    expect(env.v).toBe(1)
  })
})
