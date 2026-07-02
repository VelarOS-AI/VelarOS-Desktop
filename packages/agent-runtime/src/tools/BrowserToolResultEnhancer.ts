import {
  isNonBlankString,
  isNumber,
  isPlainObject,
  isString,
} from '@velaros/core'
import { AppError } from '@velaros/core/error'
import { logRuntime } from '@velaros/core/logger'
import {
  type BrowserCaptureScreenshotOptions,
  type BrowserLoginDetection,
  type BrowserScreenshotArtifact,
  type BrowserTargetActionResult,
  ChatRuntimeEvents,
  type UserActionCard,
} from '@velaros/core/types'
import { buildBrowserScreenshotOptions } from '@velaros/core/utils/BrowserScreenshotPolicy'

import {
  isTargetActionResult,
  recoverBrowserTargetActionMiss,
} from './BrowserTargetActionRecovery'
import type { ToolExecutionPolicyContext } from './ExecutionPolicy'
import type { PendingTool, ToolExecutorEvents, ToolResult } from './Executor'

const log = logRuntime.tag('BrowserToolResultEnhancer')
const AutomaticBrowserScreenshotLoginConfidenceThreshold = 0.62
const BrowserScreenFollowupTools = new Set([
  'enter_browser_site',
  'browser_show_page',
  'browser_get_page_state',
  'browser_inspect_page',
  'browser_query_elements',
  'browser_get_page_diagnostics',
  'browser_get_element_bounds',
  'browser_list_pending_events',
  'browser_handle_dialog',
  'browser_handle_download',
  'browser_handle_permission',
  'browser_upload_file',
  'browser_fetch_resource',
  'browser_list_media_sources',
  'browser_list_page_resources',
  'browser_extract_page_content',
  'browser_export_page',
  'browser_capture_region',
  'browser_act',
  'browser_files',
  'browser_perform_target_action',
  'browser_navigate_page',
  'browser_scroll_page',
  'browser_type_text',
  'browser_press_key',
  'browser_move_mouse',
  'browser_click_coordinates',
  'browser_wait_for_selector',
  'browser_set_viewport',
  'browser_set_page_zoom',
  'browser_read_page_storage',
  'browser_evaluate_script',
  'browser_extract',
  'browser_extract_table',
  'browser_extract_list',
  'browser_paginate_extract',
  'browser_extract_page_content',
  'browser_recipe',
  'browser_run_recipe_skeleton',
  'browser_rerun_recipe_from_run',
])

interface ToolResultModelImage {
  data: string
  mediaType: 'image/png' | 'image/jpeg'
  /**
   * 浏览器截图工件，仅 browser 工具会附带，用于 UI 侧呈现。模型/历史链路只消费
   * data + mediaType；其它工具（如 Computer Use 桌面截图）走通用 modelImage 提升时不带 artifact。
   */
  artifact?: BrowserScreenshotArtifact
}

interface BrowserLoginGateMetadata {
  prompted: boolean
  approved: boolean
  reason: string
  beforePath: string
  beforeRelativePath: string
  beforeCapturedAt: number
  afterPath?: string
  afterRelativePath?: string
  afterCapturedAt?: number
  afterCaptureError?: string
  cardId?: string
  decisionMessage: Nullable<string>
  detection: BrowserLoginDetection
}

interface BrowserToolResultEnhancerOptions {
  ctx: ToolExecutionPolicyContext
  events: ToolExecutorEvents
}

class BrowserToolResultEnhancer {
  private readonly ctx: ToolExecutionPolicyContext
  private readonly events: ToolExecutorEvents

  constructor(options: BrowserToolResultEnhancerOptions) {
    this.ctx = options.ctx
    this.events = options.events
  }

  public async enhance(tool: PendingTool, output: unknown): Promise<ToolResult> {
    const resolvedOutput = await this.recoverTargetActionMissIfNeeded(tool, output)
    const modelScreenshot = this.extractModelFacingBrowserScreenshot(tool, resolvedOutput)
    let result: ToolResult = {
      toolCallId: tool.toolCallId,
      toolName: tool.toolName,
      result: modelScreenshot?.result ?? resolvedOutput,
      modelImage: toOptional(modelScreenshot?.modelImage),
    }
    const automaticScreenshot = await this.captureScreenFirstBrowserScreenshot(tool)
    if (automaticScreenshot) {
      result = {
        ...result,
        result: this.attachAutomaticScreenshotMetadata(result.result, automaticScreenshot.metadata),
        modelImage: toOptional(automaticScreenshot.modelImage),
      }
    }
    const pageStateSnapshot = this.buildCodeFirstPageStateSnapshot(tool)
    if (pageStateSnapshot) {
      result = {
        ...result,
        result: this.attachPageStateSnapshot(result.result, pageStateSnapshot),
      }
    }
    return result
  }

  /**
   * code-first 模式下给浏览器工具结果附一份轻量页面状态（对齐 screen-first 的自动截图待遇）。
   *
   * 快照来自主进程缓存态，零页面往返；让模型在轮内不必反复调 browser_get_page_state 确认。
   */
  private buildCodeFirstPageStateSnapshot(tool: PendingTool): Nullable<Record<string, unknown>> {
    // 先探测快照能力再碰其它 browser API：无能力时保持零接触（部分调用方注入的是精简 browser 桩）。
    const getTurnContextSnapshot = this.ctx.browser.getTurnContextSnapshot
    if (
      !getTurnContextSnapshot ||
      this.ctx.browserControlMode === 'screen-first' ||
      !BrowserScreenFollowupTools.has(tool.toolName) ||
      !this.ctx.browser.isActive()
    ) return null

    const snapshot = getTurnContextSnapshot.call(this.ctx.browser)
    if (!snapshot) return null

    return {
      url: snapshot.url,
      title: snapshot.title,
      loadState: snapshot.loadState,
      lastNavigationError: snapshot.lastNavigationError,
      pendingEvents: snapshot.pendingEvents,
      recentErrorCount: snapshot.recentErrorCount,
    }
  }

  private attachPageStateSnapshot(
    result: unknown,
    pageState: Record<string, unknown>
  ): unknown {
    if (isPlainObject(result)) return {
        ...result,
        pageState,
      }

    return {
      result,
      pageState,
    }
  }

  private async recoverTargetActionMissIfNeeded(
    tool: PendingTool,
    output: unknown
  ): Promise<unknown> {
    const targetActionArgs = readBrowserTargetActionArgs(tool)
    if (!targetActionArgs || !isTargetActionResult(output)) return output

    if (!output.matched && !this.ctx.browser.isActive()) return output

    const recovered = await recoverBrowserTargetActionMiss({
      ctx: this.ctx,
      args: targetActionArgs,
      result: output,
    })

    if (recovered.matched) return recovered

    return {
      ...recovered,
      nextActions: buildBrowserTargetActionFailureNextActions(targetActionArgs, recovered),
    }
  }

  private shouldCaptureScreenFirstBrowserScreenshot(tool: PendingTool): boolean {
    return (
      this.ctx.browserControlMode === 'screen-first' &&
      BrowserScreenFollowupTools.has(tool.toolName) &&
      this.ctx.browser.isActive()
    )
  }

  private async captureScreenFirstBrowserScreenshot(tool: PendingTool): Promise<
    Nullable<{
      metadata: Record<string, unknown>
      modelImage?: ToolResultModelImage
    }>
  > {
    if (!this.shouldCaptureScreenFirstBrowserScreenshot(tool)) return null

    try {
      this.events.emitRuntime(ChatRuntimeEvents.phase('capturing-browser-screenshot'))
      const firstArtifact = await this.ctx.browser.captureScreenshot(
        this.buildAutomaticBrowserScreenshotOptions(tool)
      )
      if (!this.shouldSendAutomaticBrowserScreenshot(firstArtifact)) return null

      const loginGate = await this.maybeWaitForBrowserLogin(firstArtifact)
      const artifact = loginGate?.approved
        ? await this.capturePostLoginBrowserScreenshot(tool, firstArtifact, loginGate)
        : firstArtifact

      return {
        metadata: this.buildAutomaticBrowserScreenshotMetadata(artifact, loginGate),
        modelImage: optionalWhenLazy(artifact.modelImage, () => ({
          data: artifact.modelImage!.data,
          mediaType: artifact.modelImage!.mediaType,
          artifact,
        })),
      }
    } catch (error) {
      const appError = AppError.from(error)
      log.warn('automatic browser screenshot failed', {
        toolName: tool.toolName,
        code: appError.code,
      })
      return {
        metadata: {
          ok: false,
          source: 'screen-first-browser-control',
          reason: appError.message,
        },
      }
    }
  }

  private shouldSendAutomaticBrowserScreenshot(artifact: BrowserScreenshotArtifact): boolean {
    const diff = artifact.diff
    if (!diff) return true

    return diff.changed || diff.reason === 'first-capture'
  }

  private buildAutomaticBrowserScreenshotOptions(
    tool: PendingTool,
    suffix?: string
  ): BrowserCaptureScreenshotOptions {
    const suffixPart = suffix ? `-${suffix}` : ''

    return buildBrowserScreenshotOptions({
      path: `artifacts/screenshots/auto/${this.safeArtifactName(tool.toolName)}${suffixPart}-${Date.now()}.png`,
      modelFacing: true,
      compareWithPrevious: true,
    })
  }

  private buildAutomaticBrowserScreenshotMetadata(
    artifact: BrowserScreenshotArtifact,
    loginGate: Nullable<BrowserLoginGateMetadata>
  ): Record<string, unknown> {
    return {
      ok: true,
      source: 'screen-first-browser-control',
      url: artifact.url,
      path: artifact.path,
      relativePath: artifact.relativePath,
      width: artifact.width,
      height: artifact.height,
      bytes: artifact.bytes,
      capturedAt: artifact.capturedAt,
      capture: toOptional(artifact.capture),
      metadata: artifact.metadata,
      diff: artifact.diff,
      loginGate,
      modelImage: artifact.modelImage
        ? {
            mediaType: artifact.modelImage.mediaType,
            path: toOptional(artifact.modelImage.path),
            relativePath: toOptional(artifact.modelImage.relativePath),
            width: artifact.modelImage.width,
            height: artifact.modelImage.height,
            bytes: artifact.modelImage.bytes,
            sourceWidth: artifact.modelImage.sourceWidth,
            sourceHeight: artifact.modelImage.sourceHeight,
            scale: artifact.modelImage.scale,
            quality: artifact.modelImage.quality,
            coordinateMap: toOptional(artifact.modelImage.coordinateMap),
          }
        : null,
    }
  }

  private extractModelFacingBrowserScreenshot(
    tool: PendingTool,
    output: unknown
  ): Nullable<{
    result: unknown
    modelImage: ToolResultModelImage
  }> {
    if (
      tool.toolName !== 'browser_capture_screenshot' ||
      !this.isBrowserScreenshotArtifact(output)
    ) return null

    const modelImage = output.modelImage
    if (!modelImage || !isNonBlankString(modelImage.data)) return null

    const mediaType = modelImage.mediaType
    if (mediaType !== 'image/png' && mediaType !== 'image/jpeg') return null

    return {
      result: {
        ...output,
        modelImage: this.buildBrowserScreenshotModelImageMetadata(modelImage),
      },
      modelImage: {
        data: modelImage.data,
        mediaType,
        artifact: output,
      },
    }
  }

  private isBrowserScreenshotArtifact(value: unknown): value is BrowserScreenshotArtifact {
    if (!isPlainObject(value)) return false

    return (
      isString(value.url) &&
      isString(value.path) &&
      isString(value.relativePath) &&
      isNumber(value.width) &&
      isNumber(value.height) &&
      isNumber(value.bytes) &&
      isNumber(value.capturedAt)
    )
  }

  private buildBrowserScreenshotModelImageMetadata(
    modelImage: NonNullable<BrowserScreenshotArtifact['modelImage']>
  ): Record<string, unknown> {
    return Object.fromEntries(Object.entries(modelImage).filter(([key]) => key !== 'data'))
  }

  private async capturePostLoginBrowserScreenshot(
    tool: PendingTool,
    beforeArtifact: BrowserScreenshotArtifact,
    loginGate: BrowserLoginGateMetadata
  ): Promise<BrowserScreenshotArtifact> {
    try {
      this.events.emitRuntime(ChatRuntimeEvents.phase('capturing-browser-screenshot'))
      const artifact = await this.ctx.browser.captureScreenshot(
        this.buildAutomaticBrowserScreenshotOptions(tool, 'after-login')
      )

      loginGate.afterPath = artifact.path
      loginGate.afterRelativePath = artifact.relativePath
      loginGate.afterCapturedAt = artifact.capturedAt

      return artifact
    } catch (error) {
      const appError = AppError.from(error)
      loginGate.reason = 'post-login-screenshot-failed'
      loginGate.afterCaptureError = appError.message
      log.warn('post-login browser screenshot failed', {
        code: appError.code,
      })
      return beforeArtifact
    }
  }

  private async maybeWaitForBrowserLogin(
    artifact: BrowserScreenshotArtifact
  ): Promise<Nullable<BrowserLoginGateMetadata>> {
    const detection = this.readBlockingBrowserLoginDetection(artifact)
    if (!detection) return null

    const base: BrowserLoginGateMetadata = {
      prompted: false,
      approved: false,
      reason: 'login-detected',
      beforePath: artifact.path,
      beforeRelativePath: artifact.relativePath,
      beforeCapturedAt: artifact.capturedAt,
      decisionMessage: null,
      detection,
    }
    // @arch-guard:suspend velaros/code-style/prefer-tool-context-non-null-assertion 理由：screen-first 截图已成功捕获；缺少确认通道时应保留截图并给模型可诊断的 loginGate，而不是把整次截图折叠为空指针失败。
    if (!this.ctx.execution) return {
        ...base,
        reason: 'missing-confirmation-channel',
        decisionMessage: '缺少执行确认通道，无法等待用户完成登录。',
      }

    const execution = this.ctx.execution
    const card = this.buildBrowserLoginActionCard(artifact, detection)
    this.events.emitRuntime(ChatRuntimeEvents.phase('waiting-confirmation'))
    const decision = await execution.awaitConfirmationDecision(
      `${card.title}\n\n${card.description}`,
      this.ctx.abortSignal,
      {
        requireManualApproval: true,
        userActionCards: [card],
      }
    )

    return {
      ...base,
      prompted: true,
      approved: decision.approved,
      reason: decision.approved ? 'user-completed-login' : 'user-skipped-login',
      cardId: card.id,
      decisionMessage: toNullable(decision.message),
    }
  }

  private readBlockingBrowserLoginDetection(
    artifact: BrowserScreenshotArtifact
  ): Nullable<BrowserLoginDetection> {
    const detection = artifact.metadata?.login
    if (!detection?.requiresLogin) return null

    if (detection.confidence < AutomaticBrowserScreenshotLoginConfidenceThreshold) return null

    return detection
  }

  private buildBrowserLoginActionCard(
    artifact: BrowserScreenshotArtifact,
    detection: BrowserLoginDetection
  ): UserActionCard {
    const createdAt = Date.now()
    const host = this.describeBrowserHost(artifact.url)
    const confidence = `${Math.round(detection.confidence * 100)}%`
    const signals = detection.signals.slice(0, 3).join('、')
    const signalText = signals ? `检测信号：${signals}。` : detection.reason

    return {
      id: `user-action-card:browser-login:${this.safeArtifactName(host)}:${createdAt}`,
      title: '需要登录后继续',
      description: `我检测到 ${host} 可能停在登录、验证或会话过期页面（置信度 ${confidence}）。请在左侧浏览器完成登录，然后点“已完成登录，继续”。${signalText}`,
      tone: 'warning',
      icon: 'warning',
      blocking: true,
      actions: [
        {
          kind: 'acknowledge',
          label: '已完成登录，继续',
          completedLabel: '继续',
          icon: 'confirm',
          disableAfterClick: false,
        },
        {
          kind: 'reject',
          label: '跳过/无法登录',
          completedLabel: '已跳过',
          icon: 'reject',
          disableAfterClick: false,
          input: {
            placeholder: '可选：说明无法登录的原因',
            required: false,
            maxLength: 500,
          },
        },
      ],
      createdAt,
    }
  }

  private describeBrowserHost(url: string): string {
    try {
      const parsed = new URL(url)
      return parsed.host || parsed.hostname || url
    } catch (error) {
      log.warn('failed to parse browser host', { error, url })
      return url || '当前页面'
    }
  }

  private attachAutomaticScreenshotMetadata(
    result: unknown,
    automaticScreenshot: Record<string, unknown>
  ): unknown {
    if (isPlainObject(result)) return {
        ...result,
        automaticScreenshot,
      }

    return {
      result,
      automaticScreenshot,
    }
  }

  private safeArtifactName(toolName: string): string {
    return toolName.replace(/[^a-z0-9_-]+/gi, '-').slice(0, 80) || 'browser-tool'
  }
}

function readBrowserTargetActionArgs(tool: PendingTool): Nullable<Record<string, unknown>> {
  if (tool.toolName === 'browser_perform_target_action') return tool.args
  if (tool.toolName !== 'browser_act') return null
  if (tool.args.action !== 'target') return null

  const targetAction = tool.args.targetAction
  if (targetAction !== 'click' && targetAction !== 'fill') return null

  return {
    ...tool.args,
    action: targetAction,
  }
}

function buildBrowserTargetActionFailureNextActions(
  args: Record<string, unknown>,
  result: BrowserTargetActionResult
): string[] {
  if (result.failureReason === 'covered') return buildBrowserCoveredTargetNextActions(result)

  return buildBrowserSelectorMissNextActions(args)
}

function buildBrowserCoveredTargetNextActions(result: BrowserTargetActionResult): string[] {
  const blockedBy = isNonBlankString(result.blockedBy)
    ? `（遮挡元素：${result.blockedBy}）`
    : ''
  return [
    `目标点击点被其它元素覆盖${blockedBy}；不要重复点击原 target，也不要改用同一中心点坐标。`,
    '先用 browser_observe_actions 或 browser_inspect_page 找到遮挡层、弹窗、banner 的关闭/确认控件并处理它。',
    '处理遮挡后重新 observe/inspect 当前页面，再重试原目标动作。',
  ]
}

function buildBrowserSelectorMissNextActions(args: Record<string, unknown>): string[] {
  const action = isString(args.action) ? args.action : null
  const actions = [
    'selector 未命中：先用 browser_query_elements 或 browser_inspect_page 刷新 target，不要重复同一 css。',
    'click 失败可尝试 browser_capture_screenshot(modelFacing:true, annotateElements:true) 后用 browser_act action=click_coordinates。',
  ]

  if (action === 'fill') {
    actions.push('fill 未命中时检查 input name/placeholder，或先用 browser_act action=target 聚焦后 action=type。')
  }

  return actions
}

export { BrowserToolResultEnhancer }
export type { ToolResultModelImage }
