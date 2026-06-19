/**
 * @test-meta
 * title: 浏览器 target action effect 恢复提示
 * summary: 主进程 · 智能体：验证已匹配但页面无可观测变化的点击会给模型下一步诊断提示。
 * area: main
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import type {
  PendingTool,
  ToolExecutionPolicyContext,
  ToolExecutorEvents,
} from '@velaros/agent-runtime'
import type { BrowserTargetActionResult } from '@velaros/core/types'

import { recoverBrowserTargetActionMiss } from '../../../../packages/agent-runtime/src/tools/BrowserTargetActionRecovery'
import { BrowserToolResultEnhancer } from '../../../../packages/agent-runtime/src/tools/BrowserToolResultEnhancer'

const NoopEvents: ToolExecutorEvents = {
  emitRuntime: () => {},
  emitNotice: () => {},
  emitToolStart: () => {},
  emitToolDone: () => {},
}

function createNoEffectTargetActionResult(): BrowserTargetActionResult {
  return {
    action: 'click',
    url: 'https://example.com',
    matched: true,
    selector: 'button[data-testid="save"]',
    text: 'Save',
    effect: {
      observed: true,
      urlChanged: false,
      titleChanged: false,
      textChanged: false,
      before: {
        url: 'https://example.com',
        title: 'Settings',
        textHash: 'same',
        textLength: 120,
      },
      after: {
        url: 'https://example.com',
        title: 'Settings',
        textHash: 'same',
        textLength: 120,
      },
    },
    capturedAt: 1,
  }
}

function createCoveredTargetActionResult(): BrowserTargetActionResult {
  return {
    action: 'click',
    url: 'https://example.com',
    matched: false,
    selector: 'button[data-testid="save"]',
    text: 'Save',
    failureReason: 'covered',
    blockedBy: 'div#consent-banner',
    capturedAt: 1,
  }
}

function assertTargetActionEffect(value: { actionEffect?: unknown }): void {
  assert.deepEqual(value.actionEffect, {
    source: 'target-action-effect',
    reason: 'no-observable-change',
    recommendedNextActions: ['inspect_page', 'observe_actions'],
  })
}

test('recoverBrowserTargetActionMiss reports matched clicks with no observable effect', async () => {
  const result = createNoEffectTargetActionResult()

  const recovered = await recoverBrowserTargetActionMiss({
    ctx: {} as ToolExecutionPolicyContext,
    args: {
      action: 'click',
      target: {
        css: 'button[data-testid="save"]',
        role: 'button',
        text: 'Save',
      },
    },
    result,
  })

  assert.equal(recovered.matched, true)
  assertTargetActionEffect(recovered)
})

test('BrowserToolResultEnhancer enriches matched browser_act target effects', async () => {
  const enhancer = new BrowserToolResultEnhancer({
    ctx: {
      browserControlMode: 'code-first',
      browser: {
        isActive: () => {
          throw new Error('matched action should not require coordinate recovery')
        },
      },
    } as unknown as ToolExecutionPolicyContext,
    events: NoopEvents,
  })

  const tool: PendingTool = {
    toolCallId: 'tool-1',
    toolName: 'browser_act',
    args: {
      action: 'target',
      targetAction: 'click',
      target: {
        css: 'button[data-testid="save"]',
        role: 'button',
        text: 'Save',
      },
    },
    isConcurrencySafe: false,
    status: 'queued',
  }

  const enhanced = await enhancer.enhance(tool, createNoEffectTargetActionResult())

  assertTargetActionEffect(enhanced.result as Record<string, unknown>)
})

test('BrowserToolResultEnhancer reports covered target clicks without coordinate retry', async () => {
  let coordinateRecoveryAttempted = false
  const enhancer = new BrowserToolResultEnhancer({
    ctx: {
      abortSignal: new AbortController().signal,
      browserControlMode: 'code-first',
      browser: {
        isActive: () => true,
        captureScreenshot: async () => {
          coordinateRecoveryAttempted = true
          throw new Error('covered clicks should not use coordinate recovery')
        },
      },
    } as unknown as ToolExecutionPolicyContext,
    events: NoopEvents,
  })

  const tool: PendingTool = {
    toolCallId: 'tool-2',
    toolName: 'browser_act',
    args: {
      action: 'target',
      targetAction: 'click',
      target: {
        css: 'button[data-testid="save"]',
        role: 'button',
        text: 'Save',
      },
    },
    isConcurrencySafe: false,
    status: 'queued',
  }

  const enhanced = await enhancer.enhance(tool, createCoveredTargetActionResult())
  const result = enhanced.result as {
    targetBlocker?: unknown
    nextActions?: string[]
  }

  assert.equal(coordinateRecoveryAttempted, false)
  assert.deepEqual(result.targetBlocker, {
    source: 'target-action-blocker',
    reason: 'covered',
    blockedBy: 'div#consent-banner',
    recommendedNextActions: ['observe_actions', 'inspect_page'],
  })
  assert.match(result.nextActions?.join('\n') ?? '', /div#consent-banner/)
  assert.match(result.nextActions?.join('\n') ?? '', /遮挡|覆盖/)
  assert.doesNotMatch(result.nextActions?.join('\n') ?? '', /selector 未命中/)
})
