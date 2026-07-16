import electron from 'electron'

import { isNumber, isString } from '@velaros/core'
import { AppError } from '@velaros/core/error'
import { logRuntime } from '@velaros/core/logger'
import type {
  BrowserClickCoordinatesOptions,
  BrowserClickCoordinatesResult,
  BrowserDragOptions,
  BrowserDragResult,
  BrowserElementTargetHint,
  BrowserMouseButton,
  BrowserMoveMouseOptions,
  BrowserMoveMouseResult,
  BrowserPageInspection,
  BrowserPagePreviewPointerEvent,
  BrowserPageScrollOptions,
  BrowserPageScrollResult,
  BrowserPageZoomOptions,
  BrowserPageZoomResult,
  BrowserPressKeyOptions,
  BrowserPressKeyResult,
  BrowserSiteContext,
  BrowserTargetActionEffect,
  BrowserTargetActionEffectSnapshot,
  BrowserTargetActionOptions,
  BrowserTargetActionResult,
  BrowserTargetActionTextDiff,
  BrowserTypeTextOptions,
  BrowserTypeTextResult,
  BrowserViewportOptions,
  BrowserViewportResult,
} from '@velaros/core/types'

import { normalizeBrowserPressKeyOptions } from './BrowserKeyChord'
import type {
  BrowserPageDriver,
  BrowserPageDriverPointerListener,
  BrowserPageDriverState,
} from './BrowserPageDriver'
import type { BrowserPageScriptBuilder } from './BrowserPageScriptBuilder'
import type { BrowserPageWaiter } from './BrowserPageWaiter'
import {
  type BrowserRuntimeKernel,
  type BrowserRuntimePageDriverSession,
  clampInteger,
  clampZoomFactor,
  type ExternalBrowserPageSession,
} from './BrowserRuntimeInternals'
import { type BrowserSession, DEFAULT_BROWSER_VIEWPORT } from './BrowserRuntimeTypes'
import type { BrowserTargetRefStore } from './BrowserTargetRefStore'

interface BrowserPointerPoint {
  x: number
  y: number
}

interface BrowserTargetActionInternalEffectSnapshot extends BrowserTargetActionEffectSnapshot {
  textSampleLines: string[]
  textSampleTruncated: boolean
}

type BrowserTargetActionClickMode = 'dom' | 'coordinate'

const BrowserTargetActionEffectSampleLineLimit = 200

/**
 * 交互域执行体：target action 与自愈、键鼠输入合成、坐标点击与拖拽、
 * 虚拟指针动画、viewport 与页面缩放。
 *
 * 方法默认在 runtime 的 actionQueue 内被调用。
 */
export class BrowserInteractionEngine {
  private readonly log = logRuntime.tag('BrowserInteractionEngine')
  /** 记录每个 WebContents 的最新页面内指针位置，用于绘制连续轨迹。 */
  private readonly pointerPositions = new Map<number, BrowserPointerPoint>()

  /** 会话关闭时清理该 WebContents 的指针轨迹状态。 */
  public clearPointerState(webContentsId: number): void {
    this.pointerPositions.delete(webContentsId)
  }

  /** 运行时销毁时清空全部指针状态。 */
  public dispose(): void {
    this.pointerPositions.clear()
  }

  constructor(
    private readonly kernel: BrowserRuntimeKernel,
    private readonly scripts: BrowserPageScriptBuilder,
    private readonly pageWaiter: BrowserPageWaiter,
    private readonly targetRefs: BrowserTargetRefStore,
    private readonly onPreviewPointer?: LooseOptional<(
      sessionId: string,
      pointer: BrowserPagePreviewPointerEvent
    ) => void>
  ) {}

  // ---- kernel 桥接:保持搬入方法体零改写 ----
  private getExternalPageSession(sessionId: string): Nullable<ExternalBrowserPageSession> {
    return this.kernel.getExternalPageSession(sessionId)
  }

  private getLivePageSessionUnlocked(
    sessionId: string,
    abortSignal?: AbortSignal
  ): Promise<BrowserSession> {
    return this.kernel.getLivePageSession(sessionId, abortSignal)
  }

  private getLivePageDriverSessionUnlocked(
    sessionId: string,
    abortSignal?: AbortSignal
  ): Promise<BrowserRuntimePageDriverSession> {
    return this.kernel.getLivePageDriverSession(sessionId, abortSignal)
  }

  private refreshPageDriverSessionState(
    sessionId: string,
    pageSession: BrowserRuntimePageDriverSession,
    fallbackUrl: string
  ): Promise<BrowserPageDriverState> {
    return this.kernel.refreshPageDriverSessionState(sessionId, pageSession, fallbackUrl)
  }

  private getPageDriver(sessionId: string, session: BrowserSession): BrowserPageDriver {
    return this.kernel.wrapPageDriver(sessionId, session)
  }

  private resolveCurrentPageUrl(session: BrowserSession, fallbackUrl: string): string {
    return this.kernel.resolveCurrentPageUrl(session, fallbackUrl)
  }

  private refreshExternalPageState(
    sessionId: string,
    session: ExternalBrowserPageSession,
    fallbackUrl: string
  ): Promise<BrowserPageDriverState> {
    return this.kernel.refreshExternalPageState(sessionId, session, fallbackUrl)
  }

  private updateExternalPageStateFromInspection(
    sessionId: string,
    session: ExternalBrowserPageSession,
    inspection: BrowserPageInspection
  ): void {
    this.kernel.updateExternalPageStateFromInspection(sessionId, session, inspection)
  }

  private syncExternalPageStateFromScriptResult(
    sessionId: string,
    session: ExternalBrowserPageSession,
    result: unknown,
    fallbackUrl: string
  ): void {
    this.kernel.syncExternalPageStateFromScriptResult(sessionId, session, result, fallbackUrl)
  }

  private delay(ms: number): Promise<void> {
    return this.kernel.delay(ms)
  }

  /** 页面 URL 变化后同步 session 站点上下文（sessionManager 桥）。 */
  private readonly sessionManager = {
    syncSessionSiteContext: (sessionId: string, url: string): void =>
      this.kernel.syncSessionSiteContext(sessionId, url),
  }


  public async performTargetAction(
    sessionId: string,
    context: BrowserSiteContext,
    options: BrowserTargetActionOptions,
    abortSignal?: AbortSignal
  ): Promise<BrowserTargetActionResult> {
    abortSignal?.throwIfAborted()
    const externalSession = this.getExternalPageSession(sessionId)
    if (externalSession) {
      const hydratedOptions = this.targetRefs.hydrate(sessionId, options)
      const clickMode = this.resolveTargetActionClickMode(externalSession.driver, hydratedOptions)
      const beforeEffectSnapshot = await this.captureTargetActionEffectSnapshot(
        externalSession.driver
      )
      const initialActionResult =
        await externalSession.driver.executeJavaScript<BrowserTargetActionResult>(
          this.scripts.buildTargetActionScript(hydratedOptions, { clickMode }),
          true
        )
      const healedActionResult = await this.selfHealTargetActionAfterNotFound({
        sessionId,
        driver: externalSession.driver,
        options: hydratedOptions,
        result: initialActionResult,
        clickMode,
        externalSession,
      })
      const actionResult = await this.dispatchCoordinateTargetActionIfNeeded({
        sessionId,
        externalSession,
        driver: externalSession.driver,
        options: hydratedOptions,
        result: healedActionResult,
      })
      const state = await this.refreshExternalPageState(
        sessionId,
        externalSession,
        actionResult.url || context.url
      )
      const afterEffectSnapshot = actionResult.matched
        ? await this.captureTargetActionEffectSnapshot(externalSession.driver)
        : null
      const effect = this.buildTargetActionEffect(
        beforeEffectSnapshot,
        afterEffectSnapshot
      )
      if (actionResult.matched && options.action === 'click') {
        this.targetRefs.clear(sessionId)
      }

      return {
        ...actionResult,
        url: state.url || actionResult.url || context.url,
        effect: toOptional(effect),
        capturedAt: Date.now(),
      }
    }

    const session = await this.getLivePageSessionUnlocked(sessionId, abortSignal)
    const hydratedOptions = this.targetRefs.hydrate(sessionId, options)
    const driver = this.getPageDriver(sessionId, session)
    const clickMode = this.resolveTargetActionClickMode(driver, hydratedOptions)
    const beforeEffectSnapshot = await this.captureTargetActionEffectSnapshot(driver)
    const initialActionResult = await driver.executeJavaScript<BrowserTargetActionResult>(
      this.scripts.buildTargetActionScript(hydratedOptions, { clickMode }),
      true
    )
    const healedActionResult = await this.selfHealTargetActionAfterNotFound({
      sessionId,
      driver,
      options: hydratedOptions,
      result: initialActionResult,
      clickMode,
    })
    const actionResult = await this.dispatchCoordinateTargetActionIfNeeded({
      sessionId,
      driver,
      options: hydratedOptions,
      result: healedActionResult,
    })

    if (actionResult.matched) {
      void this.highlightTarget(
        session,
        hydratedOptions.target,
        actionResult.selector ?? hydratedOptions.target.css
      )
    }

    if (actionResult.matched && options.action === 'click') {
      // 点击可能触发导航或 SPA 路由，等它稳定后再回传最终 URL。
      await this.pageWaiter.waitForTargetActionToSettle(session.webContents, abortSignal)
      this.targetRefs.clear(sessionId)
    }

    const afterEffectSnapshot = actionResult.matched
      ? await this.captureTargetActionEffectSnapshot(driver)
      : null
    const effect = this.buildTargetActionEffect(beforeEffectSnapshot, afterEffectSnapshot)
    const finalUrl = driver.getURL() || actionResult.url || context.url
    session.url = finalUrl
    this.sessionManager.syncSessionSiteContext(sessionId, finalUrl)

    return {
      ...actionResult,
      url: finalUrl,
      effect: toOptional(effect),
      capturedAt: Date.now(),
    }
  }

  private async inspectPageForTargetActionSelfHeal(input: {
    sessionId: string
    driver: BrowserPageDriver
    externalSession?: LooseOptional<ExternalBrowserPageSession>
  }): Promise<BrowserPageInspection> {
    const inspection = await input.driver.executeJavaScript<BrowserPageInspection>(
      this.scripts.buildInspectionScript({
        includeHtml: false,
        maxTextChars: 2_000,
        maxHtmlChars: 1_000,
        maxElements: 120,
      }),
      true
    )
    this.targetRefs.storeInspection(input.sessionId, inspection)
    if (input.externalSession) {
      this.updateExternalPageStateFromInspection(input.sessionId, input.externalSession, inspection)
    }

    return inspection
  }

  private async selfHealTargetActionAfterNotFound(input: {
    sessionId: string
    driver: BrowserPageDriver
    options: BrowserTargetActionOptions
    result: BrowserTargetActionResult
    clickMode: BrowserTargetActionClickMode
    externalSession?: LooseOptional<ExternalBrowserPageSession>
  }): Promise<BrowserTargetActionResult> {
    if (input.result.matched || input.result.failureReason !== 'not-found') return input.result

    const inspection = await this.inspectPageForTargetActionSelfHeal({
      sessionId: input.sessionId,
      driver: input.driver,
      externalSession: input.externalSession,
    })
    const healedTarget = this.findSelfHealingTarget(input.options, inspection)
    if (!healedTarget) return input.result

    return input.driver.executeJavaScript<BrowserTargetActionResult>(
      this.scripts.buildTargetActionScript({
        ...input.options,
        target: healedTarget,
      }, {
        clickMode: input.clickMode,
      }),
      true
    )
  }

  private findSelfHealingTarget(
    options: BrowserTargetActionOptions,
    inspection: BrowserPageInspection
  ): Nullable<BrowserElementTargetHint> {
    const candidates: Array<{
      target: BrowserElementTargetHint
      priority: number
      index: number
    }> = []
    let index = 0
    const addTarget = (
      target: Nullable<BrowserElementTargetHint>,
      priority: number
    ): void => {
      if (!target) return
      candidates.push({ target, priority, index })
      index += 1
    }

    inspection.formFields.forEach((entry) => addTarget(entry.target, options.action === 'fill' ? 5 : 1))
    inspection.actions.forEach((entry) => addTarget(entry.target, options.action === 'click' ? 5 : 2))
    inspection.links.forEach((entry) => addTarget(entry.target, options.action === 'click' ? 3 : 1))

    const ranked = candidates
      .map((candidate) => ({
        ...candidate,
        score: this.scoreSelfHealingTarget(options.target, candidate.target) + candidate.priority,
      }))
      .filter((candidate) => candidate.score >= 8)
      .sort((left, right) => right.score - left.score || left.index - right.index)

    const best = ranked[0]?.target
    if (!best || this.isSameBrowserTargetSelector(options.target, best)) return null

    return best
  }

  private scoreSelfHealingTarget(
    staleTarget: BrowserElementTargetHint,
    freshTarget: BrowserElementTargetHint
  ): number {
    let score = 0
    const staleRole = this.normalizeTargetMatchText(staleTarget.role)
    const freshRole = this.normalizeTargetMatchText(freshTarget.role)
    const staleText = this.normalizeTargetMatchText(staleTarget.text)
    const freshText = this.normalizeTargetMatchText(freshTarget.text)
    const staleName = this.normalizeTargetMatchText(staleTarget.name)
    const freshName = this.normalizeTargetMatchText(freshTarget.name)

    if (staleRole && freshRole && staleRole === freshRole) score += 3
    if (staleText && freshText) {
      score += staleText === freshText || freshText.includes(staleText) ? 8 : 0
    }
    if (staleName && freshName) {
      score += staleName === freshName || freshName.includes(staleName) ? 6 : 0
    }

    for (const [key, value] of Object.entries(staleTarget.attributes)) {
      const staleValue = this.normalizeTargetMatchText(value)
      const freshValue = this.normalizeTargetMatchText(freshTarget.attributes[key])
      if (staleValue && freshValue && staleValue === freshValue) score += 2
    }

    return score
  }

  private normalizeTargetMatchText(value: LooseOptional<string>): string {
    return String(value ?? '').replace(/\s+/g, ' ').trim().toLowerCase()
  }

  private isSameBrowserTargetSelector(
    staleTarget: BrowserElementTargetHint,
    freshTarget: BrowserElementTargetHint
  ): boolean {
    const staleCss = this.normalizeTargetMatchText(staleTarget.css)
    const freshCss = this.normalizeTargetMatchText(freshTarget.css)
    if (staleCss && freshCss && staleCss !== freshCss) return false

    const staleRef = this.targetRefs.normalizeRef(staleTarget.ref)
    const freshRef = this.targetRefs.normalizeRef(freshTarget.ref)
    if (staleRef && freshRef && staleRef !== freshRef) return false

    return !!staleCss && staleCss === freshCss
  }

  private async captureTargetActionEffectSnapshot(
    driver: BrowserPageDriver
  ): Promise<Nullable<BrowserTargetActionInternalEffectSnapshot>> {
    try {
      const value = await driver.executeJavaScript<unknown>(
        this.scripts.buildActionEffectSnapshotScript()
      )

      return this.normalizeTargetActionEffectSnapshot(value)
    } catch (error) {
      this.log.debug('读取浏览器动作效果指纹失败', {
        error: AppError.from(error).message,
      })
      return null
    }
  }

  private normalizeTargetActionEffectSnapshot(
    value: unknown
  ): Nullable<BrowserTargetActionInternalEffectSnapshot> {
    if (!isPlainObject(value)) return null
    if (!isString(value.url)) return null
    if (!isString(value.title)) return null
    if (!isString(value.textHash)) return null
    if (!isNumber(value.textLength)) return null
    const textSampleLines = isArray(value.textSampleLines)
      ? value.textSampleLines.filter(isString).slice(0, BrowserTargetActionEffectSampleLineLimit)
      : []

    return {
      url: value.url,
      title: value.title,
      textHash: value.textHash,
      textLength: Math.max(0, Math.round(value.textLength)),
      textSampleLines,
      textSampleTruncated: isBoolean(value.textSampleTruncated) ? value.textSampleTruncated : false,
    }
  }

  private buildTargetActionEffect(
    before: Nullable<BrowserTargetActionInternalEffectSnapshot>,
    after: Nullable<BrowserTargetActionInternalEffectSnapshot>
  ): Nullable<BrowserTargetActionEffect> {
    if (!before || !after) return null

    const textDiff = this.diffTargetActionTextSamples(before, after)

    return {
      observed: true,
      urlChanged: before.url !== after.url,
      titleChanged: before.title !== after.title,
      textChanged: before.textHash !== after.textHash || before.textLength !== after.textLength,
      textDiff,
      before: this.toPublicTargetActionEffectSnapshot(before),
      after: this.toPublicTargetActionEffectSnapshot(after),
    }
  }

  private toPublicTargetActionEffectSnapshot(
    snapshot: BrowserTargetActionInternalEffectSnapshot
  ): BrowserTargetActionEffectSnapshot {
    return {
      url: snapshot.url,
      title: snapshot.title,
      textHash: snapshot.textHash,
      textLength: snapshot.textLength,
    }
  }

  private diffTargetActionTextSamples(
    before: BrowserTargetActionInternalEffectSnapshot,
    after: BrowserTargetActionInternalEffectSnapshot
  ): BrowserTargetActionTextDiff {
    const unchanged = this.countLongestCommonSubsequence(
      before.textSampleLines,
      after.textSampleLines
    )
    const additions = Math.max(0, after.textSampleLines.length - unchanged)
    const removals = Math.max(0, before.textSampleLines.length - unchanged)

    return {
      changed: additions > 0 || removals > 0,
      additions,
      removals,
      unchanged,
      truncated: before.textSampleTruncated || after.textSampleTruncated,
    }
  }

  private countLongestCommonSubsequence(before: string[], after: string[]): number {
    if (before.isEmpty || after.isEmpty) return 0

    let previous = Array.from({ length: after.length + 1 }, () => 0)
    for (const beforeLine of before) {
      const current = Array.from({ length: after.length + 1 }, () => 0)
      after.forEach((afterLine, afterIndex) => {
        current[afterIndex + 1] = beforeLine === afterLine
          ? previous[afterIndex] + 1
          : Math.max(previous[afterIndex + 1], current[afterIndex])
      })
      previous = current
    }

    return previous[after.length] ?? 0
  }

  private resolveTargetActionClickMode(
    driver: BrowserPageDriver,
    options: BrowserTargetActionOptions
  ): BrowserTargetActionClickMode {
    if (options.action !== 'click') return 'dom'
    if (!driver.clickCoordinates) return 'dom'

    return 'coordinate'
  }

  private async dispatchCoordinateTargetActionIfNeeded(input: {
    sessionId: string
    externalSession?: LooseOptional<ExternalBrowserPageSession>
    driver: BrowserPageDriver
    options: BrowserTargetActionOptions
    result: BrowserTargetActionResult
  }): Promise<BrowserTargetActionResult> {
    if (input.options.action === 'hover') return this.dispatchCoordinateTargetHoverIfNeeded(input)
    if (input.options.action !== 'click') return input.result
    if (!input.result.matched || input.result.clickMethod !== 'coordinate') return input.result

    const clickPoint = this.readTargetActionClickPoint(input.result.clickPoint)
    if (!clickPoint || !input.driver.clickCoordinates) return {
        ...input.result,
        matched: false,
        failureReason: 'not-interactable',
      }

    try {
      await input.driver.clickCoordinates({
        x: clickPoint.x,
        y: clickPoint.y,
        button: 'left',
        clickCount: 1,
        waitForNavigation: false,
        onPointerEvent: input.externalSession
          ? this.createPreviewPointerListener(input.sessionId, input.externalSession, 'click')
          : undefined,
      })

      return input.result
    } catch (error) {
      this.log.debug('坐标目标点击失败，回退 DOM click', {
        error: AppError.from(error).message,
      })

      return input.driver.executeJavaScript<BrowserTargetActionResult>(
        this.scripts.buildTargetActionScript(input.options, { clickMode: 'dom' }),
        true
      )
    }
  }

  private async dispatchCoordinateTargetHoverIfNeeded(input: {
    sessionId: string
    externalSession?: LooseOptional<ExternalBrowserPageSession>
    driver: BrowserPageDriver
    result: BrowserTargetActionResult
  }): Promise<BrowserTargetActionResult> {
    if (!input.result.matched || input.result.clickMethod !== 'coordinate') return input.result

    const hoverPoint = this.readTargetActionClickPoint(input.result.clickPoint)
    if (!hoverPoint || !input.driver.moveMouse) return {
        ...input.result,
        matched: false,
        failureReason: 'not-interactable',
      }

    await input.driver.moveMouse({
      x: hoverPoint.x,
      y: hoverPoint.y,
      onPointerEvent: input.externalSession
        ? this.createPreviewPointerListener(input.sessionId, input.externalSession, 'hover')
        : undefined,
    })

    return input.result
  }

  private readTargetActionClickPoint(
    value: BrowserTargetActionResult['clickPoint']
  ): Nullable<{ x: number; y: number }> {
    return this.readBrowserPointerPoint(value)
  }

  private readBrowserPointerPoint(
    value: Nullable<{ x: number; y: number }> | undefined
  ): Nullable<{ x: number; y: number }> {
    if (!value) return null
    if (!Number.isFinite(value.x) || !Number.isFinite(value.y)) return null

    return {
      x: Math.round(value.x),
      y: Math.round(value.y),
    }
  }


  public async typeText(
    sessionId: string,
    context: BrowserSiteContext,
    options: BrowserTypeTextOptions,
    abortSignal?: AbortSignal
  ): Promise<BrowserTypeTextResult> {
    abortSignal?.throwIfAborted()
    const externalSession = this.getExternalPageSession(sessionId)
    if (externalSession) {
      if (!externalSession.driver.typeText) {
        throw new AppError('VALIDATION', '当前外部浏览器 driver 不支持文本输入。')
      }
      await externalSession.driver.typeText(options)
      const state = await this.refreshExternalPageState(sessionId, externalSession, context.url)
      return {
        url: state.url || context.url,
        textLength: options.text.length,
        capturedAt: Date.now(),
      }
    }

    const session = await this.getLivePageSessionUnlocked(sessionId, abortSignal)

    await session.webContents.insertText(options.text)

    return {
      url: this.resolveCurrentPageUrl(session, context.url),
      textLength: options.text.length,
      capturedAt: Date.now(),
    }
  }


  public async pressKey(
    sessionId: string,
    context: BrowserSiteContext,
    options: BrowserPressKeyOptions,
    abortSignal?: AbortSignal
  ): Promise<BrowserPressKeyResult> {
    abortSignal?.throwIfAborted()
    const normalized = normalizeBrowserPressKeyOptions(options)
    const externalSession = this.getExternalPageSession(sessionId)
    if (externalSession) {
      if (!externalSession.driver.pressKey) {
        throw new AppError('VALIDATION', '当前外部浏览器 driver 不支持键盘输入。')
      }
      const repeat = clampInteger(normalized.repeat, 1, 50, 1)
      await externalSession.driver.pressKey({
        ...normalized,
        repeat,
      })
      const state = await this.refreshExternalPageState(sessionId, externalSession, context.url)
      return {
        url: state.url || context.url,
        key: options.key,
        repeat,
        capturedAt: Date.now(),
      }
    }

    const session = await this.getLivePageSessionUnlocked(sessionId, abortSignal)
    const repeat = clampInteger(normalized.repeat, 1, 50, 1)
    const modifiers = normalized.modifiers ?? []

    for (let index = 0; index < repeat; index += 1) {
      abortSignal?.throwIfAborted()
      session.webContents.sendInputEvent({
        type: 'keyDown',
        keyCode: normalized.key,
        modifiers,
      })
      session.webContents.sendInputEvent({
        type: 'keyUp',
        keyCode: normalized.key,
        modifiers,
      })
    }

    if (options.waitForNavigation) {
      // Enter 等按键可能提交表单，按需等待页面稳定。
      await this.pageWaiter.waitForTargetActionToSettle(session.webContents, abortSignal)
    }

    const finalUrl = this.resolveCurrentPageUrl(session, context.url)
    session.url = finalUrl
    this.sessionManager.syncSessionSiteContext(sessionId, finalUrl)

    return {
      url: finalUrl,
      key: options.key,
      repeat,
      capturedAt: Date.now(),
    }
  }


  public async clickCoordinates(
    sessionId: string,
    context: BrowserSiteContext,
    options: BrowserClickCoordinatesOptions,
    abortSignal?: AbortSignal
  ): Promise<BrowserClickCoordinatesResult> {
    abortSignal?.throwIfAborted()
    const externalSession = this.getExternalPageSession(sessionId)
    if (externalSession) {
      if (!externalSession.driver.clickCoordinates) {
        throw new AppError('VALIDATION', '当前外部浏览器 driver 不支持坐标点击。')
      }
      const point = this.clampExternalViewportPoint(options.x, options.y)
      const button = options.button ?? 'left'
      const clickCount = clampInteger(options.clickCount, 1, 5, 1)
      await externalSession.driver.clickCoordinates({
        ...options,
        x: point.x,
        y: point.y,
        button,
        clickCount,
        onPointerEvent: this.createPreviewPointerListener(
          sessionId,
          externalSession,
          'click'
        ),
      })
      const state = await this.refreshExternalPageState(sessionId, externalSession, context.url)
      return {
        url: state.url || context.url,
        x: point.x,
        y: point.y,
        button,
        clickCount,
        capturedAt: Date.now(),
      }
    }

    const session = await this.getLivePageSessionUnlocked(sessionId, abortSignal)
    const point = await this.clampViewportPoint(session, options.x, options.y)
    const { x, y } = point
    const button = options.button ?? 'left'
    const clickCount = clampInteger(options.clickCount, 1, 5, 1)
    const pointerPath = this.buildPointerPath(session, x, y)

    // 页面内虚拟指针完全受控；实际输入直接投递给 WebContents，不受外部遮挡影响。
    await this.animateVirtualPointer(session, pointerPath, false)
    this.focusWebContents(session)
    this.sendElectronMouseClick(session, x, y, button, clickCount)

    await this.updateVirtualPointer(session, x, y, true)
    await this.delay(90)
    await this.updateVirtualPointer(session, x, y, false)

    if (options.waitForNavigation ?? true) {
      await this.pageWaiter.waitForTargetActionToSettle(session.webContents, abortSignal)
    }

    const finalUrl = this.resolveCurrentPageUrl(session, context.url)
    session.url = finalUrl
    this.sessionManager.syncSessionSiteContext(sessionId, finalUrl)

    return {
      url: finalUrl,
      x,
      y,
      button,
      clickCount,
      capturedAt: Date.now(),
    }
  }


  public async dragTargets(
    sessionId: string,
    context: BrowserSiteContext,
    options: BrowserDragOptions,
    abortSignal?: AbortSignal
  ): Promise<BrowserDragResult> {
    abortSignal?.throwIfAborted()
    const steps = clampInteger(options.steps, 1, 60, 10)
    const externalSession = this.getExternalPageSession(sessionId)
    if (externalSession) return this.dragTargetsWithDriver({
        sessionId,
        context,
        driver: externalSession.driver,
        options,
        steps,
        externalSession,
      })

    const session = await this.getLivePageSessionUnlocked(sessionId, abortSignal)
    const driver = this.getPageDriver(sessionId, session)

    return this.dragTargetsWithDriver({
      sessionId,
      context,
      driver,
      options,
      steps,
      session,
      abortSignal,
    })
  }

  private async dragTargetsWithDriver(input: {
    sessionId: string
    context: BrowserSiteContext
    driver: BrowserPageDriver
    options: BrowserDragOptions
    steps: number
    session?: BrowserSession
    externalSession?: ExternalBrowserPageSession
    abortSignal?: AbortSignal
  }): Promise<BrowserDragResult> {
    if (!input.driver.dragCoordinates) {
      throw new AppError('VALIDATION', '当前浏览器 driver 不支持拖拽。')
    }

    const resolved = await input.driver.executeJavaScript<BrowserDragResult>(
      this.scripts.buildDragTargetScript(input.options),
      true
    )
    if (!resolved.matched) return {
        ...resolved,
        steps: input.steps,
        capturedAt: Date.now(),
      }

    const sourcePoint = this.readBrowserPointerPoint(resolved.source.point)
    const targetPoint = this.readBrowserPointerPoint(resolved.target.point)
    if (!sourcePoint || !targetPoint) return {
        ...resolved,
        matched: false,
        startX: toNullable(sourcePoint?.x),
        startY: toNullable(sourcePoint?.y),
        endX: toNullable(targetPoint?.x),
        endY: toNullable(targetPoint?.y),
        steps: input.steps,
        failureReason: 'not-interactable',
        capturedAt: Date.now(),
      }

    const source = input.session
      ? await this.clampViewportPoint(input.session, sourcePoint.x, sourcePoint.y)
      : this.clampExternalViewportPoint(sourcePoint.x, sourcePoint.y)
    const target = input.session
      ? await this.clampViewportPoint(input.session, targetPoint.x, targetPoint.y)
      : this.clampExternalViewportPoint(targetPoint.x, targetPoint.y)

    await input.driver.dragCoordinates({
      startX: source.x,
      startY: source.y,
      endX: target.x,
      endY: target.y,
      steps: input.steps,
      onPointerEvent: input.externalSession
        ? this.createPreviewPointerListener(input.sessionId, input.externalSession, 'drag')
        : undefined,
    })

    if (input.session && input.options.waitForNavigation) {
      await this.pageWaiter.waitForTargetActionToSettle(input.session.webContents, input.abortSignal)
    }

    const state = input.externalSession
      ? await this.refreshExternalPageState(
        input.sessionId,
        input.externalSession,
        resolved.url || input.context.url
      )
      : null
    const finalUrl = state?.url || input.driver.getURL() || resolved.url || input.context.url
    if (input.session) {
      input.session.url = finalUrl
      this.sessionManager.syncSessionSiteContext(input.sessionId, finalUrl)
    }

    return {
      ...resolved,
      url: finalUrl,
      startX: source.x,
      startY: source.y,
      endX: target.x,
      endY: target.y,
      steps: input.steps,
      failureReason: null,
      capturedAt: Date.now(),
    }
  }


  public async moveMouse(
    sessionId: string,
    context: BrowserSiteContext,
    options: BrowserMoveMouseOptions,
    abortSignal?: AbortSignal
  ): Promise<BrowserMoveMouseResult> {
    abortSignal?.throwIfAborted()
    const externalSession = this.getExternalPageSession(sessionId)
    if (externalSession) {
      if (!externalSession.driver.moveMouse) {
        throw new AppError('VALIDATION', '当前外部浏览器 driver 不支持鼠标移动。')
      }
      const point = this.clampExternalViewportPoint(options.x, options.y)
      await externalSession.driver.moveMouse({
        ...point,
        onPointerEvent: this.createPreviewPointerListener(
          sessionId,
          externalSession,
          'move'
        ),
      })
      const state = await this.refreshExternalPageState(sessionId, externalSession, context.url)
      return {
        url: state.url || context.url,
        x: point.x,
        y: point.y,
        capturedAt: Date.now(),
      }
    }

    const session = await this.getLivePageSessionUnlocked(sessionId, abortSignal)
    const point = await this.clampViewportPoint(session, options.x, options.y)
    const { x, y } = point
    const pointerPath = this.buildPointerPath(session, x, y)

    await this.animateVirtualPointer(session, pointerPath, false)
    this.focusWebContents(session)
    this.sendElectronMouseMove(session, x, y)

    return {
      url: this.resolveCurrentPageUrl(session, context.url),
      x,
      y,
      capturedAt: Date.now(),
    }
  }

  public async highlightTarget(
    session: BrowserSession,
    target: BrowserElementTargetHint,
    label?: LooseOptional<string>
  ): Promise<void> {
    if (session.webContents.isDestroyed()) return

    try {
      await session.webContents.executeJavaScript(
        label && target.css
          ? this.scripts.buildTargetHighlightScript({ selector: target.css, label })
          : this.scripts.buildTargetHighlightFromTargetScript(target, toOptional(label)),
        true
      )
    } catch (error) {
      this.log.debug('目标元素高亮失败', { error: AppError.from(error).message })
    }
  }

  private async clampViewportPoint(
    session: BrowserSession,
    x: number,
    y: number
  ): Promise<BrowserPointerPoint> {
    const fallback = {
      width: DEFAULT_BROWSER_VIEWPORT.width,
      height: DEFAULT_BROWSER_VIEWPORT.height,
    }
    const viewport = await this.readViewportSize(session, fallback)
    const maxX = Math.max(0, viewport.width - 1)
    const maxY = Math.max(0, viewport.height - 1)

    return {
      x: clampInteger(x, 0, maxX, 0),
      y: clampInteger(y, 0, maxY, 0),
    }
  }

  private clampExternalViewportPoint(x: number, y: number): BrowserPointerPoint {
    return {
      x: clampInteger(x, 0, 32_000, 0),
      y: clampInteger(y, 0, 32_000, 0),
    }
  }

  private createPreviewPointerListener(
    sessionId: string,
    externalSession: ExternalBrowserPageSession,
    action: BrowserPagePreviewPointerEvent['action']
  ): BrowserPageDriverPointerListener {
    const viewport = externalSession.viewport ?? DEFAULT_BROWSER_VIEWPORT
    const width = Math.max(1, viewport.width)
    const height = Math.max(1, viewport.height)

    return (event): void => {
      const x = Math.max(0, Math.min(width - 1, Math.round(event.x)))
      const y = Math.max(0, Math.min(height - 1, Math.round(event.y)))
      this.onPreviewPointer?.(sessionId, {
        x,
        y,
        xRatio: Math.min(1, Math.max(0, x / width)),
        yRatio: Math.min(1, Math.max(0, y / height)),
        action,
        phase: event.phase,
        button: toNullable(event.button),
        capturedAt: Date.now(),
      })
    }
  }

  private buildPointerPath(session: BrowserSession, x: number, y: number): BrowserPointerPoint[] {
    const webContentsId = session.webContents.id
    const previous = this.pointerPositions.get(webContentsId)
    this.pointerPositions.set(webContentsId, { x, y })

    if (!previous) return [{ x, y }]

    const distance = Math.hypot(x - previous.x, y - previous.y)
    const steps = clampInteger(Math.ceil(distance / 34), 6, 36, 12)
    const path: BrowserPointerPoint[] = []

    for (let index = 0; index <= steps; index += 1) {
      const progress = index / steps
      const eased = 1 - Math.pow(1 - progress, 3)
      path.push({
        x: Math.round(previous.x + (x - previous.x) * eased),
        y: Math.round(previous.y + (y - previous.y) * eased),
      })
    }

    return path
  }

  private sendElectronMouseMove(session: BrowserSession, x: number, y: number): void {
    session.webContents.sendInputEvent({
      type: 'mouseMove',
      x,
      y,
      button: 'left',
      clickCount: 1,
    })
  }

  private sendElectronMouseClick(
    session: BrowserSession,
    x: number,
    y: number,
    button: BrowserMouseButton,
    clickCount: number
  ): void {
    session.webContents.sendInputEvent({
      type: 'mouseMove',
      x,
      y,
      button,
      clickCount,
    })
    session.webContents.sendInputEvent({
      type: 'mouseDown',
      x,
      y,
      button,
      clickCount,
    })
    session.webContents.sendInputEvent({
      type: 'mouseUp',
      x,
      y,
      button,
      clickCount,
    })
  }

  private async animateVirtualPointer(
    session: BrowserSession,
    path: BrowserPointerPoint[],
    pressed: boolean
  ): Promise<void> {
    if (session.webContents.isDestroyed() || path.length === 0) return

    try {
      await session.webContents.executeJavaScript(
        this.buildVirtualPointerScript(path, pressed),
        true
      )
    } catch (error) {
      this.log.debug('更新浏览器虚拟指针浮层失败', {
        error: AppError.from(error).message,
      })
      // 即使浮层渲染失败，鼠标输入也应继续执行。
    }
  }

  private async updateVirtualPointer(
    session: BrowserSession,
    x: number,
    y: number,
    pressed: boolean
  ): Promise<void> {
    if (session.webContents.isDestroyed()) return

    try {
      await session.webContents.executeJavaScript(
        this.buildVirtualPointerScript([{ x, y }], pressed),
        true
      )
    } catch (error) {
      this.log.debug('更新浏览器虚拟指针浮层失败', {
        error: AppError.from(error).message,
      })
      // 即使浮层渲染失败，鼠标输入也应继续执行。
    }
  }

  private buildVirtualPointerScript(path: BrowserPointerPoint[], pressed: boolean): string {
    const payload = JSON.stringify({
      path,
      pressed,
      durationMs: path.length > 1 ? Math.min(420, Math.max(150, path.length * 14)) : 0,
    })

    return `(() => {
  const payload = ${payload};
  const pointerId = '__velaros_virtual_pointer__';
  const pulseId = '__velaros_virtual_pointer_pulse__';
  const trailId = '__velaros_virtual_pointer_trail__';
  const hotspotX = 5;
  const hotspotY = 3;
  const svgNamespace = 'http://www.w3.org/2000/svg';
  const ensureTrail = () => {
    let trail = document.getElementById(trailId);
    if (!trail) {
      trail = document.createElementNS(svgNamespace, 'svg');
      trail.id = trailId;
      trail.setAttribute('aria-hidden', 'true');
      Object.assign(trail.style, {
        position: 'fixed',
        inset: '0',
        width: '100vw',
        height: '100vh',
        overflow: 'visible',
        zIndex: '2147483646',
        pointerEvents: 'none',
      });
      (document.body || document.documentElement).appendChild(trail);
    }
    return trail;
  };
  let pointer = document.getElementById(pointerId);
  if (!pointer) {
    pointer = document.createElement('div');
    pointer.id = pointerId;
    pointer.setAttribute('aria-hidden', 'true');
    pointer.innerHTML = '<svg width="28" height="28" viewBox="0 0 28 28" fill="none" xmlns="http://www.w3.org/2000/svg"><path d="M5 3L5.85 22.4L11.3 16.95L15.15 25.35L18.75 23.68L14.9 15.5L23.25 15.38L5 3Z" fill="white" stroke="rgba(0,0,0,0.42)" stroke-width="3.8" stroke-linejoin="round"/><path d="M5 3L5.85 22.4L11.3 16.95L15.15 25.35L18.75 23.68L14.9 15.5L23.25 15.38L5 3Z" fill="#111111" stroke="white" stroke-width="1.35" stroke-linejoin="round"/></svg><span id="' + pulseId + '"></span>';
    Object.assign(pointer.style, {
      position: 'fixed',
      left: '0',
      top: '0',
      width: '28px',
      height: '28px',
      zIndex: '2147483647',
      pointerEvents: 'none',
      opacity: '0.98',
      transformOrigin: hotspotX + 'px ' + hotspotY + 'px',
      transition: 'opacity 110ms ease',
      filter: 'drop-shadow(0 2px 4px rgba(0, 0, 0, 0.3))'
    });
    const pulse = pointer.querySelector('#' + pulseId);
    Object.assign(pulse.style, {
      position: 'absolute',
      left: (hotspotX - 11) + 'px',
      top: (hotspotY - 11) + 'px',
      width: '22px',
      height: '22px',
      borderRadius: '999px',
      border: '1.5px solid rgba(255, 255, 255, 0.86)',
      background: 'rgba(10, 132, 255, 0.28)',
      boxShadow: '0 0 0 1px rgba(10, 132, 255, 0.35)',
      opacity: '0',
      transform: 'scale(0.85)',
      transition: 'opacity 100ms ease, transform 120ms ease'
    });
    (document.body || document.documentElement).appendChild(pointer);
  }
  const points = Array.isArray(payload.path) ? payload.path : [];
  const lastPoint = points[points.length - 1];
  if (!lastPoint) return false;
  if (points.length > 1) {
    const trail = ensureTrail();
    const line = document.createElementNS(svgNamespace, 'polyline');
    line.setAttribute('points', points.map((point) => point.x + ',' + point.y).join(' '));
    line.setAttribute('fill', 'none');
    line.setAttribute('stroke', 'rgba(10, 132, 255, 0.72)');
    line.setAttribute('stroke-width', '2.4');
    line.setAttribute('stroke-linecap', 'round');
    line.setAttribute('stroke-linejoin', 'round');
    Object.assign(line.style, {
      filter: 'drop-shadow(0 1px 2px rgba(15, 23, 42, 0.18))',
      transition: 'opacity 420ms ease 760ms, stroke-dashoffset ' + payload.durationMs + 'ms cubic-bezier(0.16, 1, 0.3, 1)',
    });
    trail.appendChild(line);
    const length = typeof line.getTotalLength === 'function' ? line.getTotalLength() : 0;
    if (length > 0) {
      line.style.strokeDasharray = String(length);
      line.style.strokeDashoffset = String(length);
      requestAnimationFrame(() => {
        line.style.strokeDashoffset = '0';
      });
    }
    window.setTimeout(() => {
      line.style.opacity = '0';
      window.setTimeout(() => line.remove(), 520);
    }, Math.max(240, payload.durationMs));
  }
  const pulse = pointer.querySelector('#' + pulseId);
  const setPointer = (point, isPressed) => {
    pointer.style.transform =
      'translate(' + (point.x - hotspotX) + 'px, ' + (point.y - hotspotY) + 'px) scale(' + (isPressed ? '0.92' : '1') + ')';
    pointer.dataset.x = String(point.x);
    pointer.dataset.y = String(point.y);
    pointer.dataset.pressed = isPressed ? 'true' : 'false';
    if (pulse) {
      pulse.style.opacity = isPressed ? '1' : '0';
      pulse.style.transform = isPressed ? 'scale(1.55)' : 'scale(0.85)';
    }
  };
  if (points.length === 1 || payload.durationMs <= 0) {
    setPointer(lastPoint, payload.pressed);
    return true;
  }

  const ease = (value) => 1 - Math.pow(1 - value, 3);
  const duration = payload.durationMs;
  const startedAt = performance.now();
  return new Promise((resolve) => {
    const frame = () => {
      const rawProgress = Math.min(1, (performance.now() - startedAt) / duration);
      const segmentPosition = rawProgress * (points.length - 1);
      const segmentIndex = Math.min(points.length - 2, Math.floor(segmentPosition));
      const localProgress = ease(segmentPosition - segmentIndex);
      const current = points[segmentIndex];
      const next = points[segmentIndex + 1];
      setPointer({
        x: Math.round(current.x + (next.x - current.x) * localProgress),
        y: Math.round(current.y + (next.y - current.y) * localProgress),
      }, false);
      if (rawProgress < 1) {
        requestAnimationFrame(frame);
        return;
      }
      setPointer(lastPoint, payload.pressed);
      resolve(true);
    };
    frame();
  });
})()`
  }

  public focusWebContents(session: BrowserSession): void {
    try {
      if (!session.webContents.isDestroyed()) {
        const ownerWindow = session.webContents.hostWebContents
          ? electron.BrowserWindow.fromWebContents(session.webContents.hostWebContents)
          : null
        if (ownerWindow && !ownerWindow.isDestroyed()) {
          ownerWindow.focus()
        }
        session.webContents.focus()
      }
    } catch (error) {
      this.log.debug('聚焦浏览器 WebContents 失败', {
        error: AppError.from(error).message,
      })
      // Embedded webview focus is best-effort.
    }
  }


  public async setViewport(
    sessionId: string,
    context: BrowserSiteContext,
    options: BrowserViewportOptions,
    abortSignal?: AbortSignal
  ): Promise<BrowserViewportResult> {
    abortSignal?.throwIfAborted()
    const width = clampInteger(options.width, 320, 3840, DEFAULT_BROWSER_VIEWPORT.width)
    const height = clampInteger(options.height, 240, 2160, DEFAULT_BROWSER_VIEWPORT.height)
    const pageSession = await this.getLivePageDriverSessionUnlocked(sessionId, abortSignal)
    if (!pageSession.driver.setViewport) {
      throw new AppError('VALIDATION', '当前浏览器 driver 不支持 viewport 调整。')
    }

    await pageSession.driver.setViewport({ width, height })
    const state = await this.refreshPageDriverSessionState(sessionId, pageSession, context.url)

    return {
      url: state.url || context.url,
      width,
      height,
      capturedAt: Date.now(),
    }
  }


  public async setPageZoom(
    sessionId: string,
    context: BrowserSiteContext,
    options: BrowserPageZoomOptions,
    abortSignal?: AbortSignal
  ): Promise<BrowserPageZoomResult> {
    abortSignal?.throwIfAborted()
    const pageSession = await this.getLivePageDriverSessionUnlocked(sessionId, abortSignal)
    if (!pageSession.driver.setPageZoomFactor) {
      throw new AppError('VALIDATION', '当前浏览器 driver 不支持页面缩放。')
    }

    const previousZoomFactor = clampZoomFactor(pageSession.driver.getPageZoomFactor?.(), 1)
    const zoomFactor = this.resolvePageZoomFactor(options, previousZoomFactor)
    await pageSession.driver.setPageZoomFactor(zoomFactor)
    if (pageSession.browserSession) {
      await this.showPageZoomHud(pageSession.browserSession, zoomFactor)
    }
    const state = await this.refreshPageDriverSessionState(sessionId, pageSession, context.url)

    return {
      url: state.url || context.url,
      zoomFactor,
      previousZoomFactor,
      capturedAt: Date.now(),
    }
  }

  private async readViewportSize(
    session: BrowserSession,
    fallback: { width: number; height: number }
  ): Promise<{ width: number; height: number }> {
    if (session.webContents.isDestroyed()) return fallback

    try {
      const size = (await session.webContents.executeJavaScript(
        `(() => ({
  width: Math.max(1, Math.round(window.innerWidth || document.documentElement.clientWidth || ${fallback.width})),
  height: Math.max(1, Math.round(window.innerHeight || document.documentElement.clientHeight || ${fallback.height})),
}))()`,
        true
      )) as { width?: number; height?: number }

      return {
        width: clampInteger(size.width, 1, 3840, fallback.width),
        height: clampInteger(size.height, 1, 2160, fallback.height),
      }
    } catch (error) {
      this.log.debug('读取浏览器 viewport 尺寸失败，使用默认边界锁定鼠标', {
        error: AppError.from(error).message,
      })
      return fallback
    }
  }

  private resolvePageZoomFactor(
    options: BrowserPageZoomOptions,
    currentZoomFactor: number
  ): number {
    const step = this.clampZoomStep(options.step, 0.1)

    switch (options.action) {
      case 'in':
        return clampZoomFactor(currentZoomFactor + step, 1)
      case 'out':
        return clampZoomFactor(currentZoomFactor - step, 1)
      case 'reset':
        return 1
      case 'set':
        return clampZoomFactor(options.zoomFactor, 1)
      default:
        return currentZoomFactor
    }
  }

  private clampZoomStep(value: number | undefined, fallback: number): number {
    if (!Number.isFinite(value)) return fallback

    const normalized = Math.round((value as number) * 100) / 100
    return Math.min(Math.max(normalized, 0.05), 0.5)
  }

  private async showPageZoomHud(session: BrowserSession, zoomFactor: number): Promise<void> {
    if (session.webContents.isDestroyed()) return

    try {
      await session.webContents.executeJavaScript(this.buildPageZoomHudScript(zoomFactor), true)
    } catch (error) {
      this.log.debug('显示浏览器缩放提示失败', {
        error: AppError.from(error).message,
      })
    }
  }

  private buildPageZoomHudScript(zoomFactor: number): string {
    const percent = Math.round(zoomFactor * 100)

    return `(() => {
  const id = '__velaros_page_zoom_hud__';
  const existing = document.getElementById(id);
  if (existing) existing.remove();
  const hud = document.createElement('div');
  hud.id = id;
  hud.setAttribute('aria-hidden', 'true');
  hud.textContent = '${percent}%';
  Object.assign(hud.style, {
    position: 'fixed',
    top: '14px',
    right: '14px',
    zIndex: '2147483647',
    minWidth: '56px',
    height: '34px',
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    padding: '0 12px',
    borderRadius: '8px',
    background: '#ffffff',
    color: '#111111',
    font: '600 13px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
    boxShadow: '0 10px 28px rgba(15, 15, 15, 0.16), inset 0 0 0 1px rgba(15, 15, 15, 0.08)',
    pointerEvents: 'none',
    opacity: '1',
    transition: 'opacity 180ms ease, transform 180ms ease',
  });
  (document.body || document.documentElement).appendChild(hud);
  window.setTimeout(() => {
    hud.style.opacity = '0';
    hud.style.transform = 'translateY(-4px)';
    window.setTimeout(() => hud.remove(), 220);
  }, 2200);
  return true;
})()`
  }


  public async scrollPage(
    sessionId: string,
    context: BrowserSiteContext,
    options: BrowserPageScrollOptions = {},
    abortSignal?: AbortSignal
  ): Promise<BrowserPageScrollResult> {
    abortSignal?.throwIfAborted()
    const externalSession = this.getExternalPageSession(sessionId)
    if (externalSession) {
      const result = await externalSession.driver.executeJavaScript<BrowserPageScrollResult>(
        this.scripts.buildScrollScript(options),
        true
      )
      this.syncExternalPageStateFromScriptResult(sessionId, externalSession, result, context.url)
      return result
    }

    const session = await this.getLivePageSessionUnlocked(sessionId, abortSignal)

    // 滚动脚本返回滚动位置和最大滚动范围。
    return session.webContents.executeJavaScript(
      this.scripts.buildScrollScript(options),
      true
    ) as Promise<BrowserPageScrollResult>
  }

}
