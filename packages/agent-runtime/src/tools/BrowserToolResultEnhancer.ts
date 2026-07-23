import {
  isNonBlankString,
  isNumber,
  isPlainObject,
  isString, toNullable,
toOptional, } from '@velaros/core'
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
import { buildBrowserLoginDetectionScript } from '@velaros/core/utils/BrowserLoginDetection'
import { buildBrowserScreenshotOptions } from '@velaros/core/utils/BrowserScreenshotPolicy'

import {
  annotateBrowserTargetActionMiss,
  isTargetActionResult,
} from './BrowserTargetActionRecovery'
import type { ToolExecutionPolicyContext } from './ExecutionPolicy'
import type { PendingTool, ToolExecutorEvents, ToolResult } from './Executor'

const log = logRuntime.tag('BrowserToolResultEnhancer')
const AutomaticBrowserScreenshotLoginConfidenceThreshold = 0.62
/**
 * 不截图的观察/导航工具:结果落地后按需跑一次 DOM 登录检测,补上「只做 DOM 检查不截图时撞上
 * 登录墙、截图门控不触发」的缝(见 BrowserLoginDetection)。范围刻意收窄到这两个低频观察入口,
 * 避免给每个 browser 工具都加一次页面往返。
 */
const BrowserLoginObservationTools = new Set(['browser_inspect_page'])

/**
 * 导航已收敛进 browser_act(action:'navigate')——旧名 browser_navigate_page 在注册面不存在,
 * 挂死名等于导航路径的登录检测静默失效(审计抓出)。按 args 判别只对 navigate 动作触发
 * DOM 登录检测,不给 click/type 等高频动作加页面往返。
 */
function isBrowserNavigateAction(tool: PendingTool): boolean {
  if (tool.toolName !== 'browser_act') return false
  const action = (tool.args as LooseOptional<Record<string, unknown>>)?.action
  return action === 'navigate'
}
const BrowserPageStateFollowupTools = new Set([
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
  'browser_export_page',
  'browser_capture_region',
  'browser_act',
  'browser_files',
  'browser_read_page_storage',
  'browser_evaluate_script',
  'browser_extract',
  'browser_recipe',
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
  /** 截图路径专属:门控前后的截图工件;观察/导航路径无截图,留空。 */
  beforePath?: string
  beforeRelativePath?: string
  beforeCapturedAt?: number
  afterPath?: string
  afterRelativePath?: string
  afterCapturedAt?: number
  afterCaptureError?: string
  /** 门控触发场景:显式截图 or 观察/导航工具的按需 DOM 检测。 */
  source?: 'screenshot' | 'observation'
  /** 观察/导航路径:触发门控的工具与页面 URL。 */
  tool?: string
  url?: string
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
    if (modelScreenshot?.modelImage.artifact) {
      const gated = await this.applyBrowserLoginGate(tool, modelScreenshot.modelImage.artifact)
      if (gated) {
        result = {
          ...result,
          result: gated.result,
          modelImage: toOptional(gated.modelImage),
        }
      }
    }
    const pageStateSnapshot = this.buildPageStateSnapshot(tool)
    if (pageStateSnapshot) {
      result = {
        ...result,
        result: this.attachPageStateSnapshot(result.result, pageStateSnapshot),
      }
    }
    // 观察/导航工具:不截图路径的登录墙门控(截图门控只覆盖 browser_capture_screenshot)。
    if (
      (BrowserLoginObservationTools.has(tool.toolName) || isBrowserNavigateAction(tool)) &&
      this.ctx.browser.isActive()
    ) {
      result = await this.applyObservationLoginGate(tool, result)
    }
    return result
  }

  /**
   * 给浏览器工具结果附一份轻量页面状态：结构优先策略下模型的常规观察通道。
   *
   * 快照来自主进程缓存态，零页面往返；让模型在轮内不必反复调 browser_get_page_state 确认。
   */
  private buildPageStateSnapshot(tool: PendingTool): Nullable<Record<string, unknown>> {
    // 先探测快照能力再碰其它 browser API：无能力时保持零接触（部分调用方注入的是精简 browser 桩）。
    const getTurnContextSnapshot = this.ctx.browser.getTurnContextSnapshot
    if (
      !getTurnContextSnapshot ||
      !BrowserPageStateFollowupTools.has(tool.toolName) ||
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

    // 纯注解(blocker/effect 指引);坐标恢复唯一实现在 browser-tools 工具内层,已先跑过。
    const recovered = annotateBrowserTargetActionMiss({
      args: targetActionArgs,
      result: output,
    })

    if (recovered.matched) return recovered

    return {
      ...recovered,
      nextActions: buildBrowserTargetActionFailureNextActions(targetActionArgs, recovered),
    }
  }

  /**
   * 显式截图的登录门控：截图高置信命中登录/验证页时，先弹阻塞卡等用户在浏览器里完成登录，
   * 确认后重拍一张 post-login 截图替换原结果，让模型直接拿到登录后的页面。
   */
  private async applyBrowserLoginGate(
    tool: PendingTool,
    artifact: BrowserScreenshotArtifact
  ): Promise<Nullable<{ result: unknown; modelImage?: ToolResultModelImage }>> {
    const loginGate = await this.maybeWaitForBrowserLogin(artifact)
    if (!loginGate) return null

    const finalArtifact = loginGate.approved
      ? await this.capturePostLoginBrowserScreenshot(tool, artifact, loginGate)
      : artifact
    const modelImage = finalArtifact.modelImage
    const modelImageMediaType = modelImage?.mediaType

    return {
      result: {
        ...finalArtifact,
        modelImage: modelImage
          ? this.buildBrowserScreenshotModelImageMetadata(modelImage)
          : null,
        loginGate,
      },
      modelImage:
        modelImage &&
        isNonBlankString(modelImage.data) &&
        (modelImageMediaType === 'image/png' || modelImageMediaType === 'image/jpeg')
          ? {
              data: modelImage.data,
              mediaType: modelImageMediaType,
              artifact: finalArtifact,
            }
          : undefined,
    }
  }

  private buildBrowserLoginRecaptureOptions(tool: PendingTool): BrowserCaptureScreenshotOptions {
    return buildBrowserScreenshotOptions({
      path: `artifacts/screenshots/auto/${this.safeArtifactName(tool.toolName)}-after-login-${Date.now()}.png`,
      modelFacing: true,
      compareWithPrevious: true,
    })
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
        this.buildBrowserLoginRecaptureOptions(tool)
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

    const gate = await this.promptBrowserLoginGate(artifact.url, detection)
    return {
      ...gate,
      source: 'screenshot',
      beforePath: artifact.path,
      beforeRelativePath: artifact.relativePath,
      beforeCapturedAt: artifact.capturedAt,
    }
  }

  /**
   * 阻塞式登录门控:弹一张 user action card,暂停 agent 等用户在浏览器里完成登录,返回门控结果。
   * 场景无关(截图/观察导航共用),不含 before/after 截图等场景专属字段。
   */
  private async promptBrowserLoginGate(
    url: string,
    detection: BrowserLoginDetection
  ): Promise<BrowserLoginGateMetadata> {
    const base: BrowserLoginGateMetadata = {
      prompted: false,
      approved: false,
      reason: 'login-detected',
      decisionMessage: null,
      detection,
    }
    if (!this.ctx.execution) return {
        ...base,
        reason: 'missing-confirmation-channel',
        decisionMessage: '缺少执行确认通道，无法等待用户完成登录。',
      }

    const execution = this.ctx.execution
    const card = this.buildBrowserLoginActionCard(url, detection)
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

  /**
   * 观察/导航工具的按需登录门控:落地后跑一次 DOM 登录检测,命中登录墙则弹阻塞卡等用户登录,
   * 把 loginGate 结果annotate 到工具结果上(不重拍截图,用户完成后模型自行重新检查页面)。
   */
  private async applyObservationLoginGate(tool: PendingTool, result: ToolResult): Promise<ToolResult> {
    const detection = await this.detectObservationLogin()
    if (!detection) return result

    const url = this.readBrowserSnapshotUrl()
    const gate = await this.promptBrowserLoginGate(url, detection)
    const loginGate: BrowserLoginGateMetadata = {
      ...gate,
      source: 'observation',
      tool: tool.toolName,
      url,
    }
    return {
      ...result,
      result: this.attachBrowserLoginGate(result.result, loginGate),
    }
  }

  /** 跑一次独立 DOM 登录检测脚本;非登录墙 / 低置信 / 无检测能力时返回 null。 */
  private async detectObservationLogin(): Promise<Nullable<BrowserLoginDetection>> {
    if (!this.ctx.browser.isActive()) return null

    try {
      const evaluated = await this.ctx.browser.evaluateScript({
        script: buildBrowserLoginDetectionScript(),
        mode: 'expression',
        timeoutMs: 4000,
        maxResultChars: 4000,
      })
      if (!evaluated.ok || !isPlainObject(evaluated.result)) return null

      const detection = this.parseBrowserLoginDetection(evaluated.result)
      if (
        !detection?.requiresLogin ||
        detection.confidence < AutomaticBrowserScreenshotLoginConfidenceThreshold
      ) return null

      return detection
    } catch (error) {
      log.debug('observation login detection failed', { error: AppError.from(error).message })
      return null
    }
  }

  private parseBrowserLoginDetection(value: Record<string, unknown>): Nullable<BrowserLoginDetection> {
    if (typeof value.requiresLogin !== 'boolean' || !isNumber(value.confidence)) return null

    return {
      requiresLogin: value.requiresLogin,
      confidence: value.confidence,
      reason: isString(value.reason) ? value.reason : '',
      signals: Array.isArray(value.signals) ? value.signals.filter(isString) : [],
      passwordInputs: isNumber(value.passwordInputs) ? value.passwordInputs : 0,
      usernameInputs: isNumber(value.usernameInputs) ? value.usernameInputs : 0,
      loginButtons: isNumber(value.loginButtons) ? value.loginButtons : 0,
      loginLinks: isNumber(value.loginLinks) ? value.loginLinks : 0,
      forms: isNumber(value.forms) ? value.forms : 0,
    }
  }

  private readBrowserSnapshotUrl(): string {
    const snapshot = this.ctx.browser.getTurnContextSnapshot?.call(this.ctx.browser)
    return snapshot?.url ?? ''
  }

  private attachBrowserLoginGate(result: unknown, loginGate: BrowserLoginGateMetadata): unknown {
    if (isPlainObject(result)) return { ...result, loginGate }

    return { result, loginGate }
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
    url: string,
    detection: BrowserLoginDetection
  ): UserActionCard {
    const createdAt = Date.now()
    const host = this.describeBrowserHost(url)
    const confidence = `${Math.round(detection.confidence * 100)}%`
    const signals = detection.signals.slice(0, 3).join('、')
    const signalText = signals ? `检测信号：${signals}。` : detection.reason
    const passkeyDetected = detection.signals.includes('passkey-text')
    const humanChallengeDetected = detection.signals.includes('human-challenge-text')
    let title = '需要登录后继续'
    if (passkeyDetected) title = '需要完成 Passkey 验证'
    else if (humanChallengeDetected) title = '需要完成人机验证'
    const recoveryHint = passkeyDetected
      ? '如果 macOS 没有弹出系统验证窗口，请在页面中选择“Try another way/换一种方式”，改用密码、手机确认或安全密钥。'
      : ''

    return {
      id: `user-action-card:browser-login:${this.safeArtifactName(host)}:${createdAt}`,
      title,
      description: `我检测到 ${host} 可能停在登录、验证或会话过期页面（置信度 ${confidence}）。请在浏览器页面区域完成操作，然后点“已完成登录，继续”。${recoveryHint}${signalText}`,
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
