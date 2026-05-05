import { z } from 'zod'
import { AppError } from '@shared/error'
import type {
  BrowserClickCoordinatesOptions,
  BrowserClickCoordinatesResult,
  BrowserElementQueryResult,
  BrowserElementTargetHint,
  BrowserEvaluateScriptOptions,
  BrowserEvaluateScriptResult,
  BrowserPageDiagnostics,
  BrowserPageInspection,
  BrowserMoveMouseOptions,
  BrowserMoveMouseResult,
  BrowserPageNavigationOptions,
  BrowserPageNavigationResult,
  BrowserPageScrollOptions,
  BrowserPageScrollResult,
  BrowserPageStorageOptions,
  BrowserPageStorageResult,
  BrowserPressKeyOptions,
  BrowserPressKeyResult,
  BrowserRecipeSkeleton,
  BrowserRecipeSkeletonStep,
  BrowserTypeTextResult,
  BrowserViewportResult,
  BrowserWaitForSelectorOptions,
  BrowserWaitForSelectorResult,
  BrowserTargetActionOptions,
  BrowserWorkspaceArtifactFormat,
  BrowserWorkspaceArtifactKind,
} from '@shared/types'
import { BrowserWorkspaceArtifactManager } from '../../infrastructure/browser'
import { BrowserPageScriptBuilder } from '../../infrastructure/browser/BrowserPageScriptBuilder'
import type { VelaTool } from '../ToolTypes'
import {
  optionalReadEndLine,
  optionalReadMaxChars,
  optionalReadStartLine,
  refineBoundedReadInput,
  refineRecursiveTraversalInput,
  requiredResultLimit,
} from '../utils/ToolInputBoundHelper'

function requireActiveBrowserSite(
  ctx: Parameters<VelaTool<Record<string, never>>['execute']>[1]
): void {
  if (!ctx.browser.isActive()) {
    throw new AppError(
      'VALIDATION',
      '当前还没有激活浏览器网站工作区，请先调用 enter_browser_site。'
    )
  }
}

function createArtifactManager(
  ctx: Parameters<VelaTool<Record<string, never>>['execute']>[1]
): BrowserWorkspaceArtifactManager {
  requireActiveBrowserSite(ctx)

  return new BrowserWorkspaceArtifactManager({
    readFile: (path, startLine, endLine, maxChars) =>
      ctx.browser.readFile(path, startLine, endLine, maxChars),
    writeFile: (path, content, options) => ctx.browser.writeFile(path, content, options),
    listFiles: (options) => ctx.browser.listFiles(options),
  })
}

function getActiveBrowserContext(
  ctx: Parameters<VelaTool<Record<string, never>>['execute']>[1]
) {
  requireActiveBrowserSite(ctx)
  const browserContext = ctx.browser.getContext()
  if (!browserContext) {
    throw new AppError('VALIDATION', '当前还没有激活浏览器网站工作区。')
  }

  return browserContext
}

const browserTargetHintSchema = z
  .object({
    css: z.string().min(1).nullable().optional(),
    role: z.string().min(1).nullable().optional(),
    text: z.string().nullable().optional(),
    name: z.string().nullable().optional(),
    attributes: z.record(z.string(), z.string()).optional(),
  })
  .superRefine((value, issueCtx) => {
    const hasTarget =
      !!value.css
      || !!value.text
      || !!value.name
      || Object.keys(value.attributes ?? {}).length > 0

    if (!hasTarget) {
      issueCtx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'target 至少需要提供 css、text、name 或 attributes 中的一项。',
      })
    }
  })

type BrowserTargetHintInput = z.infer<typeof browserTargetHintSchema>

function normalizeBrowserTargetHint(target: BrowserTargetHintInput): BrowserElementTargetHint {
  return {
    css: target.css ?? null,
    role: target.role ?? null,
    text: target.text ?? null,
    name: target.name ?? null,
    attributes: target.attributes ?? {},
  }
}

function requireRecipePath(path: string): string {
  const normalized = path.trim().replace(/^\/+/, '')
  if (
    !normalized.startsWith('recipes/')
    || !normalized.endsWith('.json')
    || normalized.includes('..')
  ) {
    throw new AppError(
      'VALIDATION',
      'recipe runner 只能读取当前网站工区 recipes/ 目录下的 JSON 文件。'
    )
  }

  return normalized
}

function requirePageSnapshotPath(path: string): string {
  const normalized = path.trim().replace(/^\/+/, '')
  if (
    !normalized.startsWith('pages/')
    || !normalized.endsWith('.json')
    || normalized.includes('..')
  ) {
    throw new AppError(
      'VALIDATION',
      '只能读取当前网站工区 pages/ 目录下的 JSON 页面快照。'
    )
  }

  return normalized
}

function requireRunPath(path: string): string {
  const normalized = path.trim().replace(/^\/+/, '')
  if (
    !normalized.startsWith('runs/')
    || !normalized.endsWith('.json')
    || normalized.includes('..')
  ) {
    throw new AppError(
      'VALIDATION',
      '只能读取当前网站工区 runs/ 目录下的 JSON 运行记录。'
    )
  }

  return normalized
}

function isSameBrowserOrigin(leftUrl: string, rightUrl: string): boolean {
  try {
    return new URL(leftUrl).origin === new URL(rightUrl).origin
  } catch {
    return leftUrl === rightUrl
  }
}

function requireSameBrowserOrigin(
  artifactUrl: string,
  contextUrl: string,
  label: string
): void {
  if (!isSameBrowserOrigin(artifactUrl, contextUrl)) {
    throw new AppError(
      'VALIDATION',
      `${label} 不属于当前网站，已拒绝跨网站复用。`
    )
  }
}

function parseRecipeSkeleton(path: string, content: string): BrowserRecipeSkeleton {
  let parsed: unknown
  try {
    parsed = JSON.parse(content)
  } catch (error) {
    throw new AppError('VALIDATION', `无法解析 recipe skeleton：${path}`, error)
  }

  if (
    !parsed
    || typeof parsed !== 'object'
    || (parsed as { version?: unknown }).version !== 1
    || !Array.isArray((parsed as { suggestedSteps?: unknown }).suggestedSteps)
  ) {
    throw new AppError('VALIDATION', `无效的 recipe skeleton：${path}`)
  }

  return parsed as BrowserRecipeSkeleton
}

function parseBrowserPageSnapshot(path: string, content: string): BrowserPageInspection {
  let parsed: unknown
  try {
    parsed = JSON.parse(content)
  } catch (error) {
    throw new AppError('VALIDATION', `无法解析页面快照：${path}`, error)
  }

  if (
    !parsed
    || typeof parsed !== 'object'
    || typeof (parsed as { url?: unknown }).url !== 'string'
    || typeof (parsed as { title?: unknown }).title !== 'string'
    || !Array.isArray((parsed as { headings?: unknown }).headings)
    || !Array.isArray((parsed as { links?: unknown }).links)
    || !Array.isArray((parsed as { actions?: unknown }).actions)
    || !Array.isArray((parsed as { formFields?: unknown }).formFields)
    || typeof (parsed as { capturedAt?: unknown }).capturedAt !== 'number'
  ) {
    throw new AppError('VALIDATION', `无效的页面快照：${path}`)
  }

  return parsed as BrowserPageInspection
}

interface BrowserRecipeRunRecord {
  recipePath: string
  recipeUrl: string
  recipeTitle: string
  dryRun: boolean
  startedAt: number
  finishedAt: number
  executableStepCount: number
  executedStepCount: number
  skippedStepCount: number
  requiredInputNames: string[]
  optionalInputNames: string[]
  unusedInputNames: string[]
  missingInputs: Array<{
    stepId: string
    name: string
    label: string
    type: string
    required: boolean
  }>
  stepResults: BrowserRecipeRunStepResult[]
}

function parseBrowserRecipeRunRecord(path: string, content: string): BrowserRecipeRunRecord {
  let parsed: unknown
  try {
    parsed = JSON.parse(content)
  } catch (error) {
    throw new AppError('VALIDATION', `无法解析运行记录：${path}`, error)
  }

  if (
    !parsed
    || typeof parsed !== 'object'
    || typeof (parsed as { recipePath?: unknown }).recipePath !== 'string'
    || typeof (parsed as { recipeUrl?: unknown }).recipeUrl !== 'string'
    || typeof (parsed as { recipeTitle?: unknown }).recipeTitle !== 'string'
    || typeof (parsed as { startedAt?: unknown }).startedAt !== 'number'
    || typeof (parsed as { finishedAt?: unknown }).finishedAt !== 'number'
    || !Array.isArray((parsed as { stepResults?: unknown }).stepResults)
  ) {
    throw new AppError('VALIDATION', `无效的运行记录：${path}`)
  }

  return parsed as BrowserRecipeRunRecord
}

function isExecutableRecipeStep(
  step: BrowserRecipeSkeletonStep
): step is BrowserRecipeSkeletonStep & {
  kind: 'click_action' | 'fill_field' | 'follow_link'
} {
  return (
    step.kind === 'click_action'
    || step.kind === 'fill_field'
    || step.kind === 'follow_link'
  )
}

type BrowserRecipeRunStepStatus =
  | 'ready'
  | 'executed'
  | 'skipped'
  | 'not_found'
  | 'missing_input'

interface BrowserRecipeRunStepResult {
  id: string
  kind: BrowserRecipeSkeletonStep['kind']
  status: BrowserRecipeRunStepStatus
  action: 'click' | 'fill' | null
  message: string
  inputName?: string
  /** C1: 执行时使用的 target selector 信息，帮助模型判断 not_found 原因 */
  targetCss?: string | null
  targetRole?: string | null
  targetText?: string | null
  result?: unknown
  /** C1: 执行失败时的错误信息 */
  error?: string
}

interface BrowserRecipeStepPlan {
  step: BrowserRecipeSkeletonStep
  status: Extract<BrowserRecipeRunStepStatus, 'ready' | 'skipped' | 'missing_input'>
  action: BrowserTargetActionOptions | null
  message: string
  inputName?: string
}

function buildRecipeStepPlan(
  step: BrowserRecipeSkeletonStep,
  inputs: Record<string, string>
): BrowserRecipeStepPlan {
  // C2: condition 求値 — 支持 {{inputName}} 占位符替换，求値结果为空则跳过
  if (step.condition !== undefined && step.condition !== null) {
    const resolved = step.condition.replace(/\{\{(\w+)\}\}/g, (_m, key) => inputs[key] ?? '')
    if (!resolved.trim()) {
      return {
        step,
        status: 'skipped',
        action: null,
        message: `条件不满足（condition: ${step.condition}），已跳过。`,
      }
    }
  }

  if (!isExecutableRecipeStep(step) || !step.target) {
    return {
      step,
      status: 'skipped',
      action: null,
      message: step.target ? '不可执行步骤，已跳过。' : '缺少 target，已跳过。',
    }
  }

  if (step.kind === 'fill_field') {
    if (!step.input) {
      return {
        step,
        status: 'skipped',
        action: null,
        message: '缺少 input schema，已跳过。',
      }
    }

    const inputName = step.input.name
    const hasInput = Object.prototype.hasOwnProperty.call(inputs, inputName)
    if (!hasInput) {
      return {
        step,
        status: step.input.required ? 'missing_input' : 'skipped',
        action: null,
        message: step.input.required ? `缺少必填输入：${inputName}` : `缺少可选输入：${inputName}`,
        inputName,
      }
    }

    return {
      step,
      status: 'ready',
      action: {
        action: 'fill',
        target: step.target,
        value: inputs[inputName],
      },
      message: '准备填入字段。',
      inputName,
    }
  }

  return {
    step,
    status: 'ready',
    action: {
      action: 'click',
      target: step.target,
    },
    message: '准备点击目标。',
  }
}

function getRecipeInputNames(recipe: BrowserRecipeSkeleton): {
  requiredInputNames: string[]
  optionalInputNames: string[]
} {
  const requiredInputNames = new Set<string>()
  const optionalInputNames = new Set<string>()

  for (const step of recipe.suggestedSteps) {
    if (!step.input) {
      continue
    }

    if (step.input.required) {
      requiredInputNames.add(step.input.name)
    } else {
      optionalInputNames.add(step.input.name)
    }
  }

  return {
    requiredInputNames: [...requiredInputNames],
    optionalInputNames: [...optionalInputNames],
  }
}

function buildRecipeExecutionPlan(
  recipe: BrowserRecipeSkeleton,
  inputs: Record<string, string>,
  maxSteps?: number
): {
  executableSteps: BrowserRecipeSkeletonStep[]
  limitedSteps: BrowserRecipeSkeletonStep[]
  inputNames: {
    requiredInputNames: string[]
    optionalInputNames: string[]
  }
  unusedInputNames: string[]
  stepPlan: BrowserRecipeStepPlan[]
  missingInputs: Array<{
    stepId: string
    name: string
    label: string
    type: string
    required: boolean
  }>
  previewStepResults: BrowserRecipeRunStepResult[]
  readyStepCount: number
  missingInputCount: number
  skippedStepCount: number
} {
  const executableSteps = recipe.suggestedSteps.filter(isExecutableRecipeStep)
  const limitedSteps = executableSteps.slice(0, maxSteps ?? executableSteps.length)
  const inputNames = getRecipeInputNames(recipe)
  const unusedInputNames = Object.keys(inputs).filter(
    (inputName) =>
      !inputNames.requiredInputNames.includes(inputName)
      && !inputNames.optionalInputNames.includes(inputName)
  )
  const stepPlan = limitedSteps.map((step) => buildRecipeStepPlan(step, inputs))
  const missingInputs = stepPlan
    .filter((entry) => entry.status === 'missing_input')
    .map((entry) => ({
      stepId: entry.step.id,
      name: entry.step.input?.name ?? entry.inputName ?? entry.step.id,
      label: entry.step.input?.label ?? entry.step.text ?? entry.step.id,
      type: entry.step.input?.type ?? 'text',
      required: entry.step.input?.required ?? true,
    }))
  const previewStepResults: BrowserRecipeRunStepResult[] = stepPlan.map((entry) => ({
    id: entry.step.id,
    kind: entry.step.kind,
    status: entry.status,
    action: entry.action?.action ?? null,
    message: entry.message,
    inputName: entry.inputName,
  }))

  return {
    executableSteps,
    limitedSteps,
    inputNames,
    unusedInputNames,
    stepPlan,
    missingInputs,
    previewStepResults,
    readyStepCount: previewStepResults.filter((step) => step.status === 'ready').length,
    missingInputCount: missingInputs.length,
    skippedStepCount: previewStepResults.filter(
      (step) => step.status !== 'ready' && step.status !== 'executed'
    ).length,
  }
}

function getErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function buildRecipeRunArtifactName(
  recipe: BrowserRecipeSkeleton,
  runName: string | undefined,
  startedAt: number,
  suffix: string
): string {
  const baseName = runName || `${recipe.title || 'recipe'}-${new Date(startedAt).toISOString()}`
  return `${baseName}-${suffix}`
}

const enterBrowserSite: VelaTool<{ url: string }> = {
  description:
    '打开并进入某个网站的浏览器会话。' +
    '会加载页面、把当前 session 的 browser mode 绑定到这个网站，并切换后续 browser 工具的私有文件目录。' +
    '【何时调用】：用户提到网站/URL、或要求访问/打开/分析某个页面时必须先调用本工具；' +
    '若 browser mode 已激活但目标 URL 与当前绑定网站不属于同一主站点，也应重新调用切换。' +
    '【首次进入 vs 切换】：首次进入会新建工作区；切换到新主站点会自动保留旧网站工作区内容，并以新主站点创建独立工作区。' +
    '【注意】：不要在未调用本工具的情况下直接调用 browser_inspect_page 或其他 browser 操作工具。',
  schema: z.object({
    url: z
      .string()
      .min(1)
      .describe(
        '要绑定的目标网站 URL；支持 https://、http:// 和 localhost；不带协议时默认补全 https://。',
      ),
  }),
  permissions: ['network', 'fs:write'],
  isConcurrencySafe: () => false,
  execute: async ({ url }, ctx) => {
    ctx.abortSignal.throwIfAborted()
    const browserContext = await ctx.browser.enterSite(url)
    const workspaceManifest = await createArtifactManager(ctx).ensureManifest(browserContext)

    return {
      active: true,
      browserContext,
      workspaceManifest,
      message: '已打开并进入当前网站的浏览器会话；如果之前已绑定其他网站，则已同步切换。',
    }
  },
}

const leaveBrowserSite: VelaTool<Record<string, never>> = {
  description:
    '退出当前浏览器网站工作区。' +
    '退出后当前 session 不再处于 browser mode，browser 专用文件工具也会失效。',
  schema: z.object({}),
  permissions: [],
  isAvailable: (ctx) => ctx.browser.isActive(),
  isConcurrencySafe: () => false,
  execute: async (_input, ctx) => {
    ctx.abortSignal.throwIfAborted()
    await ctx.browser.leaveSite()

    return {
      active: false,
      message: '已退出当前浏览器网站工作区。',
    }
  },
}

const browserShowPage: VelaTool<Record<string, never>> = {
  description:
    '确认当前内嵌浏览器页面已连接。' +
    '只会使用当前已绑定网站的内嵌页面，不提供任意脚本执行或跨网站文件访问。',
  schema: z.object({}),
  permissions: ['network'],
  isAvailable: (ctx) => ctx.browser.isActive(),
  isConcurrencySafe: () => false,
  execute: async (_input, ctx) => {
    ctx.abortSignal.throwIfAborted()
    requireActiveBrowserSite(ctx)

    return ctx.browser.showPage()
  },
}

const browserHidePage: VelaTool<Record<string, never>> = {
  description:
    '断开当前内嵌浏览器页面但保留浏览器网站工作区。' +
    '适合收起可视页面；再次显示浏览器区域后会重新连接内嵌页面。',
  schema: z.object({}),
  permissions: [],
  isAvailable: (ctx) => ctx.browser.isActive(),
  isConcurrencySafe: () => false,
  execute: async (_input, ctx) => {
    ctx.abortSignal.throwIfAborted()
    requireActiveBrowserSite(ctx)

    return ctx.browser.hidePage()
  },
}

const getBrowserSiteContext: VelaTool<Record<string, never>> = {
  description: '查看当前 session 是否处于 browser mode，以及当前绑定的网站工作区信息。',
  schema: z.object({}),
  permissions: [],
  isConcurrencySafe: () => true,
  execute: async (_input, ctx) => ({
    active: ctx.browser.isActive(),
    browserContext: ctx.browser.getContext(),
  }),
}

const getBrowserWorkspaceManifest: VelaTool<Record<string, never>> = {
  description:
    '查看当前网站浏览器工区的结构化 manifest。' +
    '会返回网站 URL、origin、workspaceRoot 和标准 artifact 目录布局。',
  schema: z.object({}),
  permissions: ['fs:read', 'fs:write'],
  isAvailable: (ctx) => ctx.browser.isActive(),
  isConcurrencySafe: () => true,
  execute: async (_input, ctx) => {
    ctx.abortSignal.throwIfAborted()
    return createArtifactManager(ctx).ensureManifest(getActiveBrowserContext(ctx))
  },
}

const browserInspectPage: VelaTool<{
  maxTextChars?: number
  includeHtml?: boolean
  maxHtmlChars?: number
  maxElements?: number
}> = {
  description:
    '检查当前浏览器页面的可读内容。' +
    '返回标题、URL、meta description、正文文本、标题结构和链接摘要；适合理解真实网页状态。' +
    '交互元素默认返回 80 个（按 button/a/input/select 优先排序），大型页面无需全量获取；' +
    '需要更多元素时显式传入 maxElements，最大 400。',
  schema: z.object({
    maxTextChars: z
      .number()
      .int()
      .positive()
      .max(100000)
      .optional()
      .describe('最多返回多少正文字符，默认 20000'),
    includeHtml: z.boolean().optional().describe('是否同时返回裁剪后的 HTML'),
    maxHtmlChars: z
      .number()
      .int()
      .positive()
      .max(100000)
      .optional()
      .describe('includeHtml=true 时最多返回多少 HTML 字符，默认 30000'),
    maxElements: z
      .number()
      .int()
      .positive()
      .max(400)
      .optional()
      .describe('最多返回多少个交互元素（interactiveElements），默认 80；按 button/a/input/select 优先排序；大型页面建议显式传入避免上下文膨胀'),
  }),
  permissions: ['network'],
  isAvailable: (ctx) => ctx.browser.isActive(),
  isConcurrencySafe: () => true,
  execute: async ({ maxTextChars, includeHtml, maxHtmlChars, maxElements }, ctx) => {
    ctx.abortSignal.throwIfAborted()
    requireActiveBrowserSite(ctx)

    return ctx.browser.inspectPage({
      maxTextChars,
      includeHtml,
      maxHtmlChars,
      maxElements,
    })
  },
}

const browserCaptureScreenshot: VelaTool<{
  path?: string
  width?: number
  height?: number
}> = {
  description:
    '截取当前浏览器页面的可视区域并保存到当前网站浏览器工作区。' +
    '返回截图绝对路径和相对路径，适合做视觉检查、调试和产物归档。',
  schema: z.object({
    path: z
      .string()
      .min(1)
      .max(180)
      .optional()
      .describe('截图保存到当前网站浏览器工作区内的相对路径；默认写入 artifacts/screenshots/'),
    width: z.number().int().min(320).max(3840).optional().describe('截图视口宽度'),
    height: z.number().int().min(240).max(2160).optional().describe('截图视口高度'),
  }),
  permissions: ['screen:capture', 'fs:write'],
  isAvailable: (ctx) => ctx.browser.isActive(),
  isConcurrencySafe: () => false,
  execute: async ({ path, width, height }, ctx) => {
    ctx.abortSignal.throwIfAborted()
    requireActiveBrowserSite(ctx)

    return ctx.browser.captureScreenshot({
      path,
      width,
      height,
    })
  },
}

const browserPerformTargetAction: VelaTool<{
  action: 'click' | 'fill'
  target: BrowserTargetHintInput
  value?: string
}> = {
  description:
    '对当前浏览器页面上的受控 target 执行动作。' +
    'target 通常来自 browser_inspect_page 或 recipe skeleton；只能操作当前页面，不暴露任意脚本执行。',
  schema: z
    .object({
      action: z.enum(['click', 'fill']).describe('要执行的动作'),
      target: browserTargetHintSchema.describe('要操作的页面元素 target hint'),
      value: z.string().optional().describe('fill 动作要写入的值'),
    })
    .superRefine((input, issueCtx) => {
      if (input.action === 'fill' && input.value === undefined) {
        issueCtx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['value'],
          message: 'fill 动作必须提供 value。',
        })
      }
    }),
  permissions: ['network'],
  isAvailable: (ctx) => ctx.browser.isActive(),
  isConcurrencySafe: () => false,
  execute: async ({ action, target, value }, ctx) => {
    ctx.abortSignal.throwIfAborted()
    requireActiveBrowserSite(ctx)

    return ctx.browser.performTargetAction({
      action,
      target: normalizeBrowserTargetHint(target),
      value,
    })
  },
}

const browserNavigatePage: VelaTool<{
  action: BrowserPageNavigationOptions['action']
  url?: string
}> = {
  description:
    '控制当前浏览器页面导航。' +
    '支持后退、前进、刷新，或跳转到指定 URL；执行后会同步当前 browser context 到最终页面。',
  schema: z
    .object({
      action: z.enum(['back', 'forward', 'reload', 'goto']).describe('要执行的导航动作'),
      url: z
        .string()
        .min(1)
        .max(2048)
        .optional()
        .describe('action=goto 时要跳转到的 URL'),
    })
    .superRefine((input, issueCtx) => {
      if (input.action === 'goto' && !input.url?.trim()) {
        issueCtx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['url'],
          message: 'goto 导航必须提供 url。',
        })
      }
    }),
  permissions: ['network'],
  isAvailable: (ctx) => ctx.browser.isActive(),
  isConcurrencySafe: () => false,
  execute: async ({ action, url }, ctx): Promise<BrowserPageNavigationResult> => {
    ctx.abortSignal.throwIfAborted()
    requireActiveBrowserSite(ctx)

    return ctx.browser.navigatePage({
      action,
      url,
    })
  },
}

const browserScrollPage: VelaTool<{
  direction?: BrowserPageScrollOptions['direction']
  amount?: number
  x?: number
  y?: number
}> = {
  description:
    '滚动当前浏览器页面。' +
    '可按方向滚动，也可传入 x/y 像素偏移；返回滚动后的位置和页面可滚动范围。',
  schema: z.object({
    direction: z
      .enum(['up', 'down', 'left', 'right', 'top', 'bottom'])
      .optional()
      .describe('滚动方向；未提供 x/y 时默认 down'),
    amount: z.number().int().positive().max(5000).optional().describe('按方向滚动的像素数'),
    x: z.number().int().min(-10000).max(10000).optional().describe('水平滚动偏移像素'),
    y: z.number().int().min(-10000).max(10000).optional().describe('垂直滚动偏移像素'),
  }),
  permissions: ['network'],
  isAvailable: (ctx) => ctx.browser.isActive(),
  isConcurrencySafe: () => false,
  execute: async ({ direction, amount, x, y }, ctx): Promise<BrowserPageScrollResult> => {
    ctx.abortSignal.throwIfAborted()
    requireActiveBrowserSite(ctx)

    return ctx.browser.scrollPage({
      direction,
      amount,
      x,
      y,
    })
  },
}

const browserQueryElements: VelaTool<{
  selector: string
  attributes?: string[]
  includeHtml?: boolean
  limit: number
  maxTextChars?: number
  maxHtmlChars?: number
}> = {
  description:
    '用安全的 CSS selector 查询当前页面元素并提取结构化信息。' +
    '不会执行任意脚本；适合读取列表、表格、特定组件文本、属性和可复用 target。',
  schema: z.object({
    selector: z.string().min(1).max(1000).describe('CSS selector，例如 main article 或 [data-testid="price"]'),
    attributes: z
      .array(z.string().min(1).max(80))
      .max(20)
      .optional()
      .describe('要额外读取的属性名；默认读取常用定位属性'),
    includeHtml: z.boolean().optional().describe('是否返回每个元素裁剪后的 outerHTML'),
    limit: requiredResultLimit(100, '最多返回多少个匹配元素'),
    maxTextChars: z
      .number()
      .int()
      .positive()
      .max(20000)
      .optional()
      .describe('每个元素最多返回多少文本字符，默认 2000'),
    maxHtmlChars: z
      .number()
      .int()
      .positive()
      .max(50000)
      .optional()
      .describe('includeHtml=true 时每个元素最多返回多少 HTML 字符，默认 5000'),
  }),
  permissions: ['network'],
  isAvailable: (ctx) => ctx.browser.isActive(),
  isConcurrencySafe: () => true,
  execute: async (input, ctx): Promise<BrowserElementQueryResult> => {
    ctx.abortSignal.throwIfAborted()
    requireActiveBrowserSite(ctx)

    return ctx.browser.queryElements(input)
  },
}

const browserGetPageDiagnostics: VelaTool<{
  limit: number
  clear?: boolean
}> = {
  description:
    '读取当前浏览器页面的诊断事件。' +
    '返回近期 console 输出、页面加载错误和渲染进程异常；适合调试网页功能、前端报错和自动化失败。',
  schema: z.object({
    limit: requiredResultLimit(300, '最多返回多少条诊断事件'),
    clear: z.boolean().optional().describe('读取后是否清空已缓存的诊断事件'),
  }),
  permissions: ['network'],
  isAvailable: (ctx) => ctx.browser.isActive(),
  isConcurrencySafe: ({ clear }) => clear !== true,
  execute: async ({ limit, clear }, ctx): Promise<BrowserPageDiagnostics> => {
    ctx.abortSignal.throwIfAborted()
    requireActiveBrowserSite(ctx)

    return ctx.browser.getPageDiagnostics({
      limit,
      clear,
    })
  },
}

const browserTypeText: VelaTool<{
  text: string
}> = {
  description:
    '向当前浏览器页面的焦点元素输入文本。' +
    '适合配合点击、Tab 或页面已有焦点完成真实键盘输入；不会直接修改普通 workspace。',
  schema: z.object({
    text: z.string().min(1).max(20000).describe('要输入到当前焦点元素的文本'),
  }),
  permissions: ['network', 'input:control'],
  isAvailable: (ctx) => ctx.browser.isActive(),
  isConcurrencySafe: () => false,
  execute: async ({ text }, ctx): Promise<BrowserTypeTextResult> => {
    ctx.abortSignal.throwIfAborted()
    requireActiveBrowserSite(ctx)

    return ctx.browser.typeText({
      text,
    })
  },
}

const browserPressKey: VelaTool<{
  key: string
  modifiers?: BrowserPressKeyOptions['modifiers']
  repeat?: number
  waitForNavigation?: boolean
}> = {
  description:
    '向当前浏览器页面发送键盘按键。' +
    '支持 Enter、Escape、Tab、ArrowDown、Backspace 等 keyCode，也支持 shift/control/alt/meta 修饰键。',
  schema: z.object({
    key: z.string().min(1).max(80).describe('要按下的按键，例如 Enter、Tab、Escape、ArrowDown、a'),
    modifiers: z
      .array(z.enum(['shift', 'control', 'alt', 'meta']))
      .max(4)
      .optional()
      .describe('可选修饰键'),
    repeat: z.number().int().positive().max(50).optional().describe('重复按键次数，默认 1'),
    waitForNavigation: z
      .boolean()
      .optional()
      .describe('按键后是否等待可能的页面导航完成；默认 false'),
  }),
  permissions: ['network', 'input:control'],
  isAvailable: (ctx) => ctx.browser.isActive(),
  isConcurrencySafe: () => false,
  execute: async (
    { key, modifiers, repeat, waitForNavigation },
    ctx
  ): Promise<BrowserPressKeyResult> => {
    ctx.abortSignal.throwIfAborted()
    requireActiveBrowserSite(ctx)

    return ctx.browser.pressKey({
      key,
      modifiers,
      repeat,
      waitForNavigation,
    })
  },
}

const browserMoveMouse: VelaTool<{
  x: number
  y: number
}> = {
  description:
    '把虚拟鼠标移动到当前浏览器视口坐标，并在页面上显示可见光标。' +
    '适合截图定位、悬停触发菜单，或在坐标点击前让页面进入接近真人操作的状态；只移动不点击。',
  schema: z.object({
    x: z.number().int().min(0).max(10000).describe('视口内横向坐标'),
    y: z.number().int().min(0).max(10000).describe('视口内纵向坐标'),
  }),
  permissions: ['network', 'input:control'],
  isAvailable: (ctx) => ctx.browser.isActive(),
  isConcurrencySafe: () => false,
  execute: async ({ x, y }, ctx): Promise<BrowserMoveMouseResult> => {
    ctx.abortSignal.throwIfAborted()
    requireActiveBrowserSite(ctx)

    return ctx.browser.moveMouse({
      x,
      y,
    })
  },
}

const browserClickCoordinates: VelaTool<{
  x: number
  y: number
  button?: BrowserClickCoordinatesOptions['button']
  clickCount?: number
  waitForNavigation?: boolean
}> = {
  description:
    '按当前浏览器视口坐标点击页面。' +
    '适合截图定位后的兜底操作；优先使用 target action，只有无法稳定定位元素时再用坐标。',
  schema: z.object({
    x: z.number().int().min(0).max(10000).describe('视口内横向坐标'),
    y: z.number().int().min(0).max(10000).describe('视口内纵向坐标'),
    button: z.enum(['left', 'middle', 'right']).optional().describe('鼠标按钮，默认 left'),
    clickCount: z.number().int().positive().max(5).optional().describe('点击次数，默认 1'),
    waitForNavigation: z
      .boolean()
      .optional()
      .describe('点击后是否等待可能的页面导航完成；默认 true'),
  }),
  permissions: ['network', 'input:control'],
  isAvailable: (ctx) => ctx.browser.isActive(),
  isConcurrencySafe: () => false,
  execute: async (
    { x, y, button, clickCount, waitForNavigation },
    ctx
  ): Promise<BrowserClickCoordinatesResult> => {
    ctx.abortSignal.throwIfAborted()
    requireActiveBrowserSite(ctx)

    return ctx.browser.clickCoordinates({
      x,
      y,
      button,
      clickCount,
      waitForNavigation,
    })
  },
}

const browserWaitForSelector: VelaTool<{
  selector: string
  visible?: boolean
  timeoutMs?: number
}> = {
  description:
    '等待当前页面出现匹配 CSS selector 的元素。' +
    '适合点击、跳转、输入或异步加载后等待页面稳定，可选择要求元素可见。',
  schema: z.object({
    selector: z.string().min(1).max(1000).describe('要等待的 CSS selector'),
    visible: z.boolean().optional().describe('是否要求匹配元素可见；默认 false'),
    timeoutMs: z.number().int().positive().max(60000).optional().describe('最长等待毫秒数，默认 5000'),
  }),
  permissions: ['network'],
  isAvailable: (ctx) => ctx.browser.isActive(),
  isConcurrencySafe: () => false,
  execute: async (
    { selector, visible, timeoutMs },
    ctx
  ): Promise<BrowserWaitForSelectorResult> => {
    ctx.abortSignal.throwIfAborted()
    requireActiveBrowserSite(ctx)

    return ctx.browser.waitForSelector({
      selector,
      visible,
      timeoutMs,
    })
  },
}

const browserSetViewport: VelaTool<{
  width: number
  height: number
}> = {
  description:
    '设置当前浏览器页面视口尺寸。' +
    '适合复现移动端/桌面端布局、截图前定尺寸，或配合坐标点击控制视口。',
  schema: z.object({
    width: z.number().int().min(320).max(3840).describe('视口宽度'),
    height: z.number().int().min(240).max(2160).describe('视口高度'),
  }),
  permissions: ['network'],
  isAvailable: (ctx) => ctx.browser.isActive(),
  isConcurrencySafe: () => false,
  execute: async ({ width, height }, ctx): Promise<BrowserViewportResult> => {
    ctx.abortSignal.throwIfAborted()
    requireActiveBrowserSite(ctx)

    return ctx.browser.setViewport({
      width,
      height,
    })
  },
}

const browserReadPageStorage: VelaTool<{
  includeLocalStorage?: boolean
  includeSessionStorage?: boolean
  includeCookies?: boolean
  limit: number
  maxValueChars?: number
}> = {
  description:
    '读取当前页面可访问的 localStorage、sessionStorage 和 document.cookie。' +
    '只在当前网页上下文内读取，不访问 Electron/系统级 cookie 存储。',
  schema: z.object({
    includeLocalStorage: z.boolean().optional().describe('是否读取 localStorage；默认 true'),
    includeSessionStorage: z.boolean().optional().describe('是否读取 sessionStorage；默认 true'),
    includeCookies: z.boolean().optional().describe('是否读取 document.cookie；默认 false'),
    limit: requiredResultLimit(300, '每类最多返回多少项'),
    maxValueChars: z.number().int().positive().max(50000).optional().describe('每个值最多返回多少字符，默认 4000'),
  }),
  permissions: ['network'],
  isAvailable: (ctx) => ctx.browser.isActive(),
  isConcurrencySafe: () => true,
  execute: async (
    { includeLocalStorage, includeSessionStorage, includeCookies, limit, maxValueChars },
    ctx
  ): Promise<BrowserPageStorageResult> => {
    ctx.abortSignal.throwIfAborted()
    requireActiveBrowserSite(ctx)

    return ctx.browser.readPageStorage({
      includeLocalStorage,
      includeSessionStorage,
      includeCookies,
      limit,
      maxValueChars,
    })
  },
}

const browserEvaluateScript: VelaTool<{
  script: string
  mode?: BrowserEvaluateScriptOptions['mode']
  timeoutMs?: number
  maxResultChars?: number
}> = {
  description:
    '在当前浏览器页面上下文执行 JavaScript 并返回结果。' +
    '用于其他 browser 工具未覆盖的页面检查或调试；运行在网页沙盒内，不提供 Node/Electron 主进程能力，结果会被结构化序列化并裁剪。',
  schema: z.object({
    script: z
      .string()
      .min(1)
      .max(20000)
      .describe('要执行的 JS；mode=expression 时是表达式，mode=function-body 时是 async function body'),
    mode: z
      .enum(['expression', 'function-body'])
      .optional()
      .describe('执行模式；默认 expression'),
    timeoutMs: z.number().int().positive().max(30000).optional().describe('异步等待超时毫秒数，默认 5000'),
    maxResultChars: z.number().int().positive().max(200000).optional().describe('结果 JSON 最多返回多少字符，默认 20000'),
  }),
  permissions: ['network'],
  isAvailable: (ctx) => ctx.browser.isActive(),
  isConcurrencySafe: () => false,
  execute: async (
    { script, mode, timeoutMs, maxResultChars },
    ctx
  ): Promise<BrowserEvaluateScriptResult> => {
    ctx.abortSignal.throwIfAborted()
    requireActiveBrowserSite(ctx)

    return ctx.browser.evaluateScript({
      script,
      mode,
      timeoutMs,
      maxResultChars,
    })
  },
}

// ─── B1: 轻量页面状态查询 ───────────────────────────────────────────────────────
const browserGetPageState: VelaTool<Record<string, never>> = {
  description:
    '轻量查询当前浏览器页面的 URL、title、加载状态和最近导航错误。' +
    '比 browser_inspect_page 快得多，适合在操作前快速确认页面是否正确加载。' +
    '返回 url、title、loadState（loaded/error/unknown）和 lastNavigationError。',
  schema: z.object({}),
  permissions: ['network'],
  isAvailable: (ctx) => ctx.browser.isActive(),
  isConcurrencySafe: () => true,
  execute: async (_args, ctx) => {
    ctx.abortSignal.throwIfAborted()
    requireActiveBrowserSite(ctx)
    return ctx.browser.getPageState()
  },
}

// ─── D1: 表格数据提取 ───────────────────────────────────────────────────────────
const browserExtractTable: VelaTool<{
  selector?: string
  tableIndex?: number
  maxRows?: number
  save?: boolean
  name?: string
}> = {
  description:
    '从当前页面提取表格数据，返回 headers + rows 结构化数据。' +
    '比从 inspect_page 文本手动解析准确得多；支持 CSS selector 定位目标表格。' +
    '可通过 save=true 将结果保存为 extract 产物。',
  schema: z.object({
    selector: z.string().optional().describe('CSS selector 定位目标表格；省略时提取第一张表格'),
    tableIndex: z.number().int().min(0).max(50).optional().describe('当页面有多张表格时，选择第几张（0-based）；默认 0'),
    maxRows: z.number().int().positive().max(2000).optional().describe('最多提取多少行，默认 200'),
    save: z.boolean().optional().describe('是否把提取结果保存为 extract 产物，默认 false'),
    name: z.string().min(1).max(120).optional().describe('save=true 时的产物名称'),
  }),
  permissions: ['network', 'fs:read', 'fs:write'],
  isAvailable: (ctx) => ctx.browser.isActive(),
  isConcurrencySafe: () => true,
  execute: async ({ selector, tableIndex = 0, maxRows = 200, save, name }, ctx) => {
    ctx.abortSignal.throwIfAborted()
    requireActiveBrowserSite(ctx)

    const scripts = new BrowserPageScriptBuilder()
    const result = await ctx.browser.evaluateScript({
      script: scripts.buildTableExtractionScript({ selector, maxRows, tableIndex }),
      mode: 'expression',
      timeoutMs: 10000,
    })
    if (save) {
      const context = getActiveBrowserContext(ctx)
      await createArtifactManager(ctx).writeArtifact({
        context,
        kind: 'extract',
        format: 'json',
        content: `${JSON.stringify(result, null, 2)}\n`,
        name,
      })
    }
    return result
  },
}

// ─── D2: 列表数据提取 ───────────────────────────────────────────────────────────
const browserExtractList: VelaTool<{
  selector?: string
  maxItems?: number
  save?: boolean
  name?: string
}> = {
  description:
    '从当前页面提取列表项（标题 + 链接 + 描述），返回结构化数组。' +
    '适合新闻聚合、电商列表、搜索结果等高频场景，比手动解析文本可靠。' +
    '支持 CSS selector 精确定位，可通过 save=true 保存为 extract 产物。',
  schema: z.object({
    selector: z.string().optional().describe('CSS selector 定位列表容器；省略时自动检测 ul/ol/article/.item 等常见结构'),
    maxItems: z.number().int().positive().max(500).optional().describe('最多提取多少条，默认 50'),
    save: z.boolean().optional().describe('是否把提取结果保存为 extract 产物，默认 false'),
    name: z.string().min(1).max(120).optional().describe('save=true 时的产物名称'),
  }),
  permissions: ['network', 'fs:read', 'fs:write'],
  isAvailable: (ctx) => ctx.browser.isActive(),
  isConcurrencySafe: () => true,
  execute: async ({ selector, maxItems = 50, save, name }, ctx) => {
    ctx.abortSignal.throwIfAborted()
    requireActiveBrowserSite(ctx)

    const scripts = new BrowserPageScriptBuilder()
    const result = await ctx.browser.evaluateScript({
      script: scripts.buildListExtractionScript({ selector, maxItems }),
      mode: 'expression',
      timeoutMs: 10000,
    })
    if (save) {
      const context = getActiveBrowserContext(ctx)
      await createArtifactManager(ctx).writeArtifact({
        context,
        kind: 'extract',
        format: 'json',
        content: `${JSON.stringify(result, null, 2)}\n`,
        name,
      })
    }
    return result
  },
}

// ─── D3: 多页翻页自动化提取 ─────────────────────────────────────────────────────
const browserPaginateExtract: VelaTool<{
  selector?: string
  maxPages?: number
  maxItemsPerPage?: number
  nextPageSelector?: string
  save?: boolean
  name?: string
}> = {
  description:
    '自动翻页并批量提取列表数据，合并多页结果到单个产物。' +
    '自动检测"下一页"按钮（支持自定义 nextPageSelector），直到无更多页面或达到 maxPages 上限。' +
    '每页用 browser_extract_list 提取，最终合并所有条目。',
  schema: z.object({
    selector: z.string().optional().describe('列表容器 CSS selector，透传给每页的 extract_list'),
    maxPages: z.number().int().positive().max(20).optional().describe('最多翻几页，默认 5'),
    maxItemsPerPage: z.number().int().positive().max(500).optional().describe('每页最多提取多少条，默认 50'),
    nextPageSelector: z.string().optional().describe('下一页按钮的 CSS selector；省略时自动检测'),
    save: z.boolean().optional().describe('是否把合并结果保存为 extract 产物，默认 true'),
    name: z.string().min(1).max(120).optional().describe('产物名称'),
  }),
  permissions: ['network', 'fs:read', 'fs:write'],
  isAvailable: (ctx) => ctx.browser.isActive(),
  isConcurrencySafe: () => false,
  execute: async ({ selector, maxPages = 5, maxItemsPerPage = 50, nextPageSelector, save = true, name }, ctx) => {
    ctx.abortSignal.throwIfAborted()
    requireActiveBrowserSite(ctx)

    const scripts = new BrowserPageScriptBuilder()
    const allItems: unknown[] = []
    let pagesVisited = 0
    const nextBtnSelector = nextPageSelector || 'a[rel="next"], button[aria-label*="next" i], button[aria-label*="下一页"], a[aria-label*="next" i], [class*="next"]:not([disabled]), [class*="pagination"] a:last-child'

    for (let page = 0; page < maxPages; page++) {
      ctx.abortSignal.throwIfAborted()
      pagesVisited++

      // 提取当前页数据
      const pageResult = await ctx.browser.evaluateScript({
        script: scripts.buildListExtractionScript({ selector, maxItems: maxItemsPerPage }),
        mode: 'expression',
        timeoutMs: 10000,
      })
      const items = (pageResult as { items?: unknown[] }).items ?? []
      allItems.push(...items)

      if (items.length === 0) break

      // 检查是否有下一页
      const hasNext = await ctx.browser.evaluateScript({
        script: `(() => { const el = document.querySelector(${JSON.stringify(nextBtnSelector)}); return !!(el && !el.getAttribute('disabled') && el.getAttribute('aria-disabled') !== 'true') })()`,
        mode: 'expression',
        timeoutMs: 5000,
      })
      if (!(hasNext as { result?: boolean }).result) break

      // 点击下一页
      await ctx.browser.evaluateScript({
        script: `(() => { const el = document.querySelector(${JSON.stringify(nextBtnSelector)}); if (el) { el.click(); return true } return false })()`,
        mode: 'expression',
        timeoutMs: 5000,
      })
      // 等待页面加载
      await new Promise<void>((res) => setTimeout(res, 1200))
    }

    const summary = { pagesVisited, totalItems: allItems.length, items: allItems }
    if (save) {
      const context = getActiveBrowserContext(ctx)
      await createArtifactManager(ctx).writeArtifact({
        context,
        kind: 'extract',
        format: 'json',
        content: `${JSON.stringify(summary, null, 2)}\n`,
        name,
      })
    }
    return summary
  },
}

const browserListFiles: VelaTool<{
  path?: string
  recursive?: boolean
  maxDepth?: number
  limit: number
}> = {
  description:
    '列出当前网站浏览器工作区中的文件。' +
    '只能访问当前已激活网站目录，不能跨网站读取其他浏览器目录。',
  schema: z
    .object({
      path: z.string().optional().describe('相对于当前网站工作区的子路径'),
      recursive: z.boolean().optional().describe('是否递归列出'),
      maxDepth: z.number().int().min(0).max(12).optional().describe('递归最大深度'),
      limit: requiredResultLimit(500, '最多返回多少项'),
    })
    .superRefine(refineRecursiveTraversalInput),
  permissions: ['fs:read'],
  isAvailable: (ctx) => ctx.browser.isActive(),
  isConcurrencySafe: () => true,
  execute: async ({ path, recursive, maxDepth, limit }, ctx) => {
    ctx.abortSignal.throwIfAborted()
    requireActiveBrowserSite(ctx)

    return ctx.browser.listFiles({
      path,
      recursive,
      maxDepth,
      limit,
    })
  },
}

const browserReadFile: VelaTool<{
  path: string
  startLine?: number
  endLine?: number
  maxChars?: number
}> = {
  description:
    '读取当前网站浏览器工作区中的文件。' +
    '适合读取页面快照、recipe、提取结果和该网站的私有中间产物。',
  schema: z
    .object({
      path: z.string().min(1).describe('相对于当前网站工作区的文件路径'),
      startLine: optionalReadStartLine('起始行号，从 1 开始'),
      endLine: optionalReadEndLine('结束行号，包含该行'),
      maxChars: optionalReadMaxChars(200000, '最多返回多少字符'),
    })
    .superRefine(refineBoundedReadInput),
  permissions: ['fs:read'],
  isAvailable: (ctx) => ctx.browser.isActive(),
  isConcurrencySafe: () => true,
  execute: async ({ path, startLine, endLine, maxChars }, ctx) => {
    ctx.abortSignal.throwIfAborted()
    requireActiveBrowserSite(ctx)

    return ctx.browser.readFile(path, startLine, endLine, maxChars)
  },
}

const browserWriteFile: VelaTool<{ path: string; content: string; overwrite?: boolean }> = {
  description:
    '写入当前网站浏览器工作区中的文件。' +
    '只能写到当前网站目录，适合保存页面结构、自动化 recipe、提取结果和调试产物。' +
    '默认只创建新文件；如果要整体覆盖已有文件，必须显式传 overwrite=true。',
  schema: z.object({
    path: z.string().min(1).describe('相对于当前网站工作区的文件路径'),
    content: z.string().describe('要写入的 UTF-8 文本内容'),
    overwrite: z.boolean().optional().describe('目标文件已存在时是否允许整体覆盖'),
  }),
  permissions: ['fs:read', 'fs:write'],
  isAvailable: (ctx) => ctx.browser.isActive(),
  isConcurrencySafe: () => false,
  execute: async ({ path, content, overwrite }, ctx) => {
    ctx.abortSignal.throwIfAborted()
    requireActiveBrowserSite(ctx)

    return ctx.browser.writeFile(path, content, { overwrite: overwrite === true })
  },
}

const browserListArtifacts: VelaTool<{
  kind?: BrowserWorkspaceArtifactKind
  limit: number
}> = {
  description:
    '列出当前网站浏览器工区里的结构化 artifact。' +
    '如果指定 kind，就只看对应目录；否则会遍历 pages/recipes/extracts/notes/runs。',
  schema: z.object({
    kind: z
      .enum(['page', 'recipe', 'extract', 'note', 'run'])
      .optional()
      .describe('要查看的 artifact 类型'),
    limit: requiredResultLimit(300, '最多返回多少项'),
  }),
  permissions: ['fs:read', 'fs:write'],
  isAvailable: (ctx) => ctx.browser.isActive(),
  isConcurrencySafe: () => true,
  execute: async ({ kind, limit }, ctx) => {
    ctx.abortSignal.throwIfAborted()
    return createArtifactManager(ctx).listArtifacts({
      context: getActiveBrowserContext(ctx),
      kind,
      limit,
    })
  },
}

const browserWriteArtifact: VelaTool<{
  kind: BrowserWorkspaceArtifactKind
  format: BrowserWorkspaceArtifactFormat
  content: string
  name?: string
  overwrite?: boolean
}> = {
  description:
    '把结构化浏览器产物写入当前网站工区。' +
    '适合保存页面快照、recipe、提取结果、笔记和运行日志，不需要手工管理目录结构。',
  schema: z.object({
    kind: z
      .enum(['page', 'recipe', 'extract', 'note', 'run'])
      .describe('产物类型，会自动落到对应目录'),
    format: z
      .enum(['json', 'text', 'markdown', 'html'])
      .describe('产物格式，会自动补对应文件扩展名'),
    content: z.string().describe('要写入的 UTF-8 文本内容'),
    name: z
      .string()
      .min(1)
      .max(120)
      .optional()
      .describe('可选名字；会自动规范化成安全文件名'),
    overwrite: z.boolean().optional().describe('目标文件已存在时是否允许覆盖'),
  }),
  permissions: ['fs:read', 'fs:write'],
  isAvailable: (ctx) => ctx.browser.isActive(),
  isConcurrencySafe: () => false,
  execute: async ({ kind, format, content, name, overwrite }, ctx) => {
    ctx.abortSignal.throwIfAborted()
    return createArtifactManager(ctx).writeArtifact({
      context: getActiveBrowserContext(ctx),
      kind,
      format,
      content: format === 'json' || format === 'html' ? content : `${content}`,
      name,
      overwrite,
    })
  },
}

const browserSavePageSnapshot: VelaTool<{
  name?: string
  includeHtml?: boolean
  maxTextChars?: number
  maxHtmlChars?: number
  overwrite?: boolean
}> = {
  description:
    '检查当前页面，并把页面快照以 JSON artifact 保存到当前网站工区的 pages/ 目录。' +
    '适合在每次到达新页面时沉淀页面结构，供后续 recipe 生成和调试复用。',
  schema: z.object({
    name: z
      .string()
      .min(1)
      .max(120)
      .optional()
      .describe('可选快照名字；默认用标题或时间戳生成'),
    includeHtml: z.boolean().optional().describe('是否把裁剪后的 HTML 一起保存到快照里'),
    maxTextChars: z
      .number()
      .int()
      .positive()
      .max(100000)
      .optional()
      .describe('最多保存多少正文字符'),
    maxHtmlChars: z
      .number()
      .int()
      .positive()
      .max(100000)
      .optional()
      .describe('includeHtml=true 时最多保存多少 HTML 字符'),
    overwrite: z.boolean().optional().describe('目标文件已存在时是否允许覆盖'),
  }),
  permissions: ['network', 'fs:read', 'fs:write'],
  isAvailable: (ctx) => ctx.browser.isActive(),
  isConcurrencySafe: () => false,
  execute: async ({ name, includeHtml, maxTextChars, maxHtmlChars, overwrite }, ctx) => {
    ctx.abortSignal.throwIfAborted()
    requireActiveBrowserSite(ctx)

    const inspection = await ctx.browser.inspectPage({
      maxTextChars,
      includeHtml,
      maxHtmlChars,
    })
    return createArtifactManager(ctx).savePageSnapshot({
      context: getActiveBrowserContext(ctx),
      inspection,
      name,
      overwrite,
    })
  },
}

const browserGenerateRecipeSkeleton: VelaTool<{
  name?: string
  saveSnapshot?: boolean
  snapshotName?: string
  overwriteSnapshot?: boolean
  maxTextChars?: number
  overwrite?: boolean
  template?: 'login' | 'search' | 'pagination' | 'form_submit'
}> = {
  description:
    '基于当前页面生成一个最小 recipe skeleton，并保存到当前网站工区的 recipes/ 目录。' +
    '适合在页面稳定后先沉淀候选流程步骤，再逐步补全成可执行自动化脚本。' +
    '可通过 template 选择预设模板（login/search/pagination/form_submit），自动在首部插入常用步骤骨架。',
  schema: z.object({
    name: z
      .string()
      .min(1)
      .max(120)
      .optional()
      .describe('可选 recipe 名字；默认根据当前页面 URL 生成'),
    saveSnapshot: z
      .boolean()
      .optional()
      .describe('生成 skeleton 前是否同步保存页面 snapshot；默认 true'),
    snapshotName: z
      .string()
      .min(1)
      .max(120)
      .optional()
      .describe('saveSnapshot=true 时可指定 snapshot 名字'),
    overwriteSnapshot: z
      .boolean()
      .optional()
      .describe('saveSnapshot=true 时是否覆盖同名 snapshot；默认 true'),
    maxTextChars: z
      .number()
      .int()
      .positive()
      .max(100000)
      .optional()
      .describe('生成 skeleton 时最多读取多少正文字符'),
    overwrite: z.boolean().optional().describe('目标文件已存在时是否允许覆盖'),
    template: z
      .enum(['login', 'search', 'pagination', 'form_submit'])
      .optional()
      .describe('C3: 预设模板。login=登录、search=搜索、pagination=翻页、form_submit=表单提交；选定后自动在首部插入对应步骤骨架'),
  }),
  permissions: ['network', 'fs:read', 'fs:write'],
  isAvailable: (ctx) => ctx.browser.isActive(),
  isConcurrencySafe: () => false,
  execute: async ({ name, saveSnapshot, snapshotName, overwriteSnapshot, maxTextChars, overwrite, template }, ctx) => {
    ctx.abortSignal.throwIfAborted()
    requireActiveBrowserSite(ctx)

    const inspection = await ctx.browser.inspectPage({
      maxTextChars,
    })
    const context = getActiveBrowserContext(ctx)
    const artifactManager = createArtifactManager(ctx)
    const sourceSnapshot =
      saveSnapshot === false
        ? null
        : await artifactManager.savePageSnapshot({
            context,
            inspection,
            name: snapshotName,
            overwrite: overwriteSnapshot ?? true,
          })
    const recipeSkeleton = await artifactManager.saveRecipeSkeleton({
      context,
      inspection,
      sourceSnapshotPath: sourceSnapshot?.artifact.relativePath ?? null,
      name,
      overwrite,
      template,
    })

    return {
      ...recipeSkeleton,
      sourceSnapshot,
    }
  },
}

const browserGenerateRecipeSkeletonFromSnapshot: VelaTool<{
  path: string
  name?: string
  overwrite?: boolean
  template?: 'login' | 'search' | 'pagination' | 'form_submit'
}> = {
  description:
    '从当前网站工区 pages/ 下已保存的页面快照生成 recipe skeleton。' +
    '适合复用自动快照或历史页面结构，不需要重新访问页面。' +
    '可通过 template 选择预设模板（login/search/pagination/form_submit），自动在首部插入常用步骤骨架。',
  schema: z.object({
    path: z
      .string()
      .min(1)
      .describe('当前网站浏览器工区内 pages/xxx.json 形式的页面快照路径'),
    name: z
      .string()
      .min(1)
      .max(120)
      .optional()
      .describe('可选 recipe 名字；默认根据快照 URL 生成'),
    overwrite: z.boolean().optional().describe('目标 recipe 已存在时是否允许覆盖'),
    template: z
      .enum(['login', 'search', 'pagination', 'form_submit'])
      .optional()
      .describe('C3: 预设模板；选定后自动在首部插入对应步骤骨架'),
  }),
  permissions: ['fs:read', 'fs:write'],
  isAvailable: (ctx) => ctx.browser.isActive(),
  isConcurrencySafe: () => false,
  execute: async ({ path, name, overwrite, template }, ctx) => {
    ctx.abortSignal.throwIfAborted()
    requireActiveBrowserSite(ctx)

    const snapshotPath = requirePageSnapshotPath(path)
    const file = await ctx.browser.readFile(snapshotPath, 1, undefined, 500000)
    const inspection = parseBrowserPageSnapshot(snapshotPath, file.content)
    const context = getActiveBrowserContext(ctx)
    requireSameBrowserOrigin(inspection.url, context.url, '页面快照')
    return createArtifactManager(ctx).saveRecipeSkeleton({
      context,
      inspection,
      sourceSnapshotPath: snapshotPath,
      name,
      overwrite,
      template,
    })
  },
}

const browserReadRecipeSkeleton: VelaTool<{
  path: string
  inputs?: Record<string, string>
  maxSteps?: number
}> = {
  description:
    '读取并预览当前网站工区 recipes/ 下的 recipe skeleton。' +
    '会返回输入 schema、可执行步骤计划和缺失输入；只读当前网站 recipe，不执行页面动作。',
  schema: z.object({
    path: z
      .string()
      .min(1)
      .describe('当前网站浏览器工区内 recipes/xxx.json 形式的 recipe skeleton 路径'),
    inputs: z
      .record(z.string(), z.string())
      .optional()
      .describe('可选，用于预览哪些步骤 ready、哪些输入缺失'),
    maxSteps: z.number().int().positive().max(50).optional().describe('最多预览多少个可执行步骤'),
  }),
  permissions: ['fs:read'],
  isAvailable: (ctx) => ctx.browser.isActive(),
  isConcurrencySafe: () => true,
  execute: async ({ path, inputs, maxSteps }, ctx) => {
    ctx.abortSignal.throwIfAborted()
    requireActiveBrowserSite(ctx)

    const recipePath = requireRecipePath(path)
    const file = await ctx.browser.readFile(recipePath, 1, undefined, 200000)
    const recipe = parseRecipeSkeleton(recipePath, file.content)
    const context = getActiveBrowserContext(ctx)
    requireSameBrowserOrigin(recipe.url, context.url, 'recipe')
    const executionPlan = buildRecipeExecutionPlan(recipe, inputs ?? {}, maxSteps)

    return {
      path: recipePath,
      recipe,
      summary: {
        url: recipe.url,
        title: recipe.title,
        sourceSnapshotPath: recipe.sourceSnapshotPath,
        inputCount: recipe.inputs?.length ?? 0,
        requiredInputNames: executionPlan.inputNames.requiredInputNames,
        optionalInputNames: executionPlan.inputNames.optionalInputNames,
        executableStepCount: executionPlan.executableSteps.length,
        previewStepCount: executionPlan.previewStepResults.length,
        readyStepCount: executionPlan.readyStepCount,
        missingInputCount: executionPlan.missingInputCount,
        skippedStepCount: executionPlan.skippedStepCount,
        unusedInputNames: executionPlan.unusedInputNames,
        missingInputs: executionPlan.missingInputs,
      },
      stepResults: executionPlan.previewStepResults,
    }
  },
}

const browserRunRecipeSkeleton: VelaTool<{
  path: string
  inputs?: Record<string, string>
  maxSteps?: number
  dryRun?: boolean
  stopOnMiss?: boolean
  saveRun?: boolean
  saveSnapshots?: boolean
  runName?: string
}> = {
  description:
    '执行当前网站工区 recipes/ 下的最小 recipe skeleton。' +
    '只执行 fill_field、click_action 和带 target 的 follow_link 步骤；不会读取普通 workspace，也不会运行任意脚本。' +
    'dryRun=false（默认）会真正执行页面操作（点击、输入、表单提交），操作不可撤销；首次执行新 recipe 时建议先传 dryRun=true 做预检，确认步骤无误后再真实执行。',
  schema: z.object({
    path: z
      .string()
      .min(1)
      .describe('当前网站浏览器工区内 recipes/xxx.json 形式的 recipe skeleton 路径'),
    inputs: z
      .record(z.string(), z.string())
      .optional()
      .describe('按 skeleton input.name 传入的字段值'),
    maxSteps: z.number().int().positive().max(50).optional().describe('最多执行多少个可执行步骤'),
    dryRun: z
      .boolean()
      .optional()
      .describe('只预检 recipe，不执行页面动作，也不写入 runs/；默认 false'),
    stopOnMiss: z
      .boolean()
      .optional()
      .describe('target 未命中时是否停止；默认 true'),
    saveRun: z
      .boolean()
      .optional()
      .describe('是否把执行记录保存到当前网站工区 runs/；默认 true'),
    saveSnapshots: z
      .boolean()
      .optional()
      .describe('真实执行时是否保存 before/after 页面快照并写入 run record；默认 true'),
    runName: z
      .string()
      .min(1)
      .max(120)
      .optional()
      .describe('保存 run artifact 时使用的可选名称'),
  }),
  permissions: ['network', 'fs:read', 'fs:write'],
  isAvailable: (ctx) => ctx.browser.isActive(),
  isConcurrencySafe: () => false,
  execute: async ({ path, inputs, maxSteps, dryRun, stopOnMiss, saveRun, saveSnapshots, runName }, ctx) => {
    ctx.abortSignal.throwIfAborted()
    requireActiveBrowserSite(ctx)

    const recipePath = requireRecipePath(path)
    const startedAt = Date.now()
    const file = await ctx.browser.readFile(recipePath, 1, undefined, 200000)
    const recipe = parseRecipeSkeleton(recipePath, file.content)
    const initialContext = getActiveBrowserContext(ctx)
    requireSameBrowserOrigin(recipe.url, initialContext.url, 'recipe')
    const providedInputs = inputs ?? {}
    const executionPlan = buildRecipeExecutionPlan(recipe, providedInputs, maxSteps)
    const stepResults: BrowserRecipeRunStepResult[] = []

    if (executionPlan.missingInputs.length && dryRun !== true) {
      throw new AppError(
        'VALIDATION',
        `recipe 输入缺失：${executionPlan.missingInputs.map((input) => input.name).join(', ')}`
      )
    }

    if (dryRun === true) {
      stepResults.push(...executionPlan.previewStepResults)
    }

    let beforeSnapshot = null
    let afterSnapshot = null
    let snapshotSaveSkippedReason: string | null = null
    const shouldSaveSnapshots = dryRun !== true && saveSnapshots !== false

    if (shouldSaveSnapshots) {
      try {
        const beforeInspection = await ctx.browser.inspectPage({
          maxTextChars: 20_000,
        })
        const beforeContext = getActiveBrowserContext(ctx)
        if (isSameBrowserOrigin(beforeContext.url, recipe.url)) {
          beforeSnapshot = await createArtifactManager(ctx).savePageSnapshot({
            context: beforeContext,
            inspection: beforeInspection,
            name: buildRecipeRunArtifactName(recipe, runName, startedAt, 'before'),
            overwrite: true,
          })
        } else {
          snapshotSaveSkippedReason = '执行前页面已不在 recipe 同源网站，未保存 before snapshot。'
        }
      } catch (error) {
        snapshotSaveSkippedReason = `保存 before snapshot 失败：${getErrorMessage(error)}`
      }
    }

    for (const entry of dryRun === true ? [] : executionPlan.stepPlan) {
      ctx.abortSignal.throwIfAborted()
      const { action, step } = entry
      if (!action) {
        stepResults.push({
          id: step.id,
          kind: step.kind,
          status: entry.status,
          action: null,
          message: entry.message,
          inputName: entry.inputName,
        })
        continue
      }

      // C1: 记录执行时的 target 信息，帮助模型判断 not_found 原因
      const targetCss = action.target?.css ?? null
      const targetRole = action.target?.role ?? null
      const targetText = action.target?.text ?? null
      const selectorDesc = targetCss ?? targetText ?? targetRole ?? step.id

      // C2: retryCount 支持 — 失败时最多重试 N 次，每次间隔 300ms
      const maxAttempts = Math.max(1, (step.retryCount ?? 0) + 1)
      let result = await ctx.browser.performTargetAction(action)
      for (let attempt = 1; !result.matched && attempt < maxAttempts; attempt++) {
        await new Promise<void>((res) => setTimeout(res, 300))
        ctx.abortSignal.throwIfAborted()
        result = await ctx.browser.performTargetAction(action)
      }

      if (!result.matched) {
        const retryNote = maxAttempts > 1 ? `（重试 ${maxAttempts - 1} 次后仍失败）` : ''
        const message = `target 未命中：${step.id}（尝试的 selector: ${selectorDesc}）${retryNote}`
        if (stopOnMiss !== false) {
          throw new AppError('VALIDATION', message)
        }

        stepResults.push({
          id: step.id,
          kind: step.kind,
          status: 'not_found',
          action: action.action,
          message,
          targetCss,
          targetRole,
          targetText,
          result,
        })
        continue
      }

      stepResults.push({
        id: step.id,
        kind: step.kind,
        status: 'executed',
        action: action.action,
        message: '已执行。',
        targetCss,
        targetRole,
        targetText,
        result,
      })
    }

    const finishedAt = Date.now()
    const currentContext = ctx.browser.getContext()

    if (shouldSaveSnapshots && currentContext && isSameBrowserOrigin(currentContext.url, recipe.url)) {
      try {
        const afterInspection = await ctx.browser.inspectPage({
          maxTextChars: 20_000,
        })
        const afterContext = getActiveBrowserContext(ctx)
        if (isSameBrowserOrigin(afterContext.url, recipe.url)) {
          afterSnapshot = await createArtifactManager(ctx).savePageSnapshot({
            context: afterContext,
            inspection: afterInspection,
            name: buildRecipeRunArtifactName(recipe, runName, startedAt, 'after'),
            overwrite: true,
          })
        } else {
          snapshotSaveSkippedReason =
            snapshotSaveSkippedReason
            || '执行后页面已切换到不同网站，未保存 after snapshot。'
        }
      } catch (error) {
        snapshotSaveSkippedReason =
          snapshotSaveSkippedReason
          || `保存 after snapshot 失败：${getErrorMessage(error)}`
      }
    } else if (shouldSaveSnapshots && currentContext) {
      snapshotSaveSkippedReason =
        snapshotSaveSkippedReason
        || '执行后页面已切换到不同网站，未保存 after snapshot。'
    }

    const runRecord = {
      recipePath,
      recipeUrl: recipe.url,
      recipeTitle: recipe.title,
      dryRun: dryRun === true,
      startedAt,
      finishedAt,
      activeBrowserContext: currentContext,
      executableStepCount: executionPlan.executableSteps.length,
      executedStepCount: stepResults.filter((step) => step.status === 'executed').length,
      readyStepCount: stepResults.filter((step) => step.status === 'ready').length,
      missingInputCount: executionPlan.missingInputs.length,
      skippedStepCount: stepResults.filter(
        (step) => step.status !== 'executed' && step.status !== 'ready'
      ).length,
      requiredInputNames: executionPlan.inputNames.requiredInputNames,
      optionalInputNames: executionPlan.inputNames.optionalInputNames,
      unusedInputNames: executionPlan.unusedInputNames,
      missingInputs: executionPlan.missingInputs,
      snapshotArtifacts: {
        before: beforeSnapshot?.artifact ?? null,
        after: afterSnapshot?.artifact ?? null,
      },
      snapshotSaveSkippedReason,
      stepResults,
    }
    let runArtifact = null
    let runSaveSkippedReason: string | null = null
    if (dryRun === true) {
      runSaveSkippedReason = 'dryRun=true，仅预检，不写入运行记录。'
    } else if (saveRun !== false) {
      if (!currentContext) {
        runSaveSkippedReason = '当前没有激活的浏览器网站工区。'
      } else if (!isSameBrowserOrigin(currentContext.url, recipe.url)) {
        runSaveSkippedReason = 'recipe 执行后已切换到不同网站，未把运行记录写入新的站点工区。'
      } else {
        runArtifact = await createArtifactManager(ctx).writeArtifact({
          context: currentContext,
          kind: 'run',
          format: 'json',
          content: `${JSON.stringify(runRecord, null, 2)}\n`,
          name:
            runName
            || `${recipe.title || 'recipe'}-${new Date(finishedAt).toISOString()}-run`,
        })
      }
    }

    return {
      path: recipePath,
      url: recipe.url,
      title: recipe.title,
      executableStepCount: runRecord.executableStepCount,
      executedStepCount: runRecord.executedStepCount,
      readyStepCount: runRecord.readyStepCount,
      missingInputCount: runRecord.missingInputCount,
      skippedStepCount: runRecord.skippedStepCount,
      requiredInputNames: runRecord.requiredInputNames,
      optionalInputNames: runRecord.optionalInputNames,
      unusedInputNames: runRecord.unusedInputNames,
      missingInputs: runRecord.missingInputs,
      dryRun: dryRun === true,
      snapshotArtifacts: runRecord.snapshotArtifacts,
      snapshotSaveSkippedReason,
      runArtifact,
      runSaveSkippedReason,
      stepResults,
    }
  },
}

const browserReadRecipeRun: VelaTool<{
  path: string
}> = {
  description:
    '读取当前网站工区 runs/ 下的 recipe 运行记录。' +
    '用于查看上次执行的 step 结果、before/after snapshot、缺失输入和 run artifact 元数据。',
  schema: z.object({
    path: z
      .string()
      .min(1)
      .describe('当前网站浏览器工区内 runs/xxx.json 形式的运行记录路径'),
  }),
  permissions: ['fs:read'],
  isAvailable: (ctx) => ctx.browser.isActive(),
  isConcurrencySafe: () => true,
  execute: async ({ path }, ctx) => {
    ctx.abortSignal.throwIfAborted()
    requireActiveBrowserSite(ctx)

    const runPath = requireRunPath(path)
    const file = await ctx.browser.readFile(runPath, 1, undefined, 500000)
    const run = parseBrowserRecipeRunRecord(runPath, file.content)
    const context = getActiveBrowserContext(ctx)
    requireSameBrowserOrigin(run.recipeUrl, context.url, '运行记录')

    return {
      path: runPath,
      run,
      summary: {
        recipePath: run.recipePath,
        recipeUrl: run.recipeUrl,
        recipeTitle: run.recipeTitle,
        dryRun: run.dryRun,
        startedAt: run.startedAt,
        finishedAt: run.finishedAt,
        executableStepCount: run.executableStepCount,
        executedStepCount: run.executedStepCount,
        skippedStepCount: run.skippedStepCount,
        requiredInputNames: run.requiredInputNames,
        optionalInputNames: run.optionalInputNames,
        missingInputs: run.missingInputs,
      },
    }
  },
}

const browserRerunRecipeFromRun: VelaTool<{
  path: string
  inputs?: Record<string, string>
  maxSteps?: number
  dryRun?: boolean
  stopOnMiss?: boolean
  saveRun?: boolean
  saveSnapshots?: boolean
  runName?: string
}> = {
  description:
    '从当前网站工区 runs/ 运行记录中读取 recipePath，并重新执行对应 recipe。' +
    '运行记录不会保存敏感输入值，重跑时需要显式传 inputs；仍会做当前网站同源校验。',
  schema: z.object({
    path: z
      .string()
      .min(1)
      .describe('当前网站浏览器工区内 runs/xxx.json 形式的运行记录路径'),
    inputs: z
      .record(z.string(), z.string())
      .optional()
      .describe('重跑时按 recipe input.name 传入的字段值'),
    maxSteps: z.number().int().positive().max(50).optional().describe('最多执行多少个可执行步骤'),
    dryRun: z.boolean().optional().describe('只预检，不执行页面动作；默认 false'),
    stopOnMiss: z.boolean().optional().describe('target 未命中时是否停止；默认 true'),
    saveRun: z.boolean().optional().describe('是否保存新的 run artifact；默认 true'),
    saveSnapshots: z.boolean().optional().describe('是否保存 before/after 页面快照；默认 true'),
    runName: z
      .string()
      .min(1)
      .max(120)
      .optional()
      .describe('保存新 run artifact 时使用的可选名称'),
  }),
  permissions: ['network', 'fs:read', 'fs:write'],
  isAvailable: (ctx) => ctx.browser.isActive(),
  isConcurrencySafe: () => false,
  execute: async ({ path, inputs, maxSteps, dryRun, stopOnMiss, saveRun, saveSnapshots, runName }, ctx) => {
    ctx.abortSignal.throwIfAborted()
    requireActiveBrowserSite(ctx)

    const runPath = requireRunPath(path)
    const file = await ctx.browser.readFile(runPath, 1, undefined, 500000)
    const run = parseBrowserRecipeRunRecord(runPath, file.content)
    const context = getActiveBrowserContext(ctx)
    requireSameBrowserOrigin(run.recipeUrl, context.url, '运行记录')

    return browserRunRecipeSkeleton.execute(
      {
        path: run.recipePath,
        inputs,
        maxSteps,
        dryRun,
        stopOnMiss,
        saveRun,
        saveSnapshots,
        runName: runName ?? `${run.recipeTitle || 'recipe'}-rerun`,
      },
      ctx
    )
  },
}

export const browserTools = {
  enter_browser_site: enterBrowserSite,
  leave_browser_site: leaveBrowserSite,
  browser_get_page_state: browserGetPageState,
  browser_show_page: browserShowPage,
  browser_hide_page: browserHidePage,
  get_browser_site_context: getBrowserSiteContext,
  get_browser_workspace_manifest: getBrowserWorkspaceManifest,
  browser_inspect_page: browserInspectPage,
  browser_capture_screenshot: browserCaptureScreenshot,
  browser_perform_target_action: browserPerformTargetAction,
  browser_navigate_page: browserNavigatePage,
  browser_scroll_page: browserScrollPage,
  browser_query_elements: browserQueryElements,
  browser_get_page_diagnostics: browserGetPageDiagnostics,
  browser_type_text: browserTypeText,
  browser_press_key: browserPressKey,
  browser_move_mouse: browserMoveMouse,
  browser_click_coordinates: browserClickCoordinates,
  browser_wait_for_selector: browserWaitForSelector,
  browser_set_viewport: browserSetViewport,
  browser_read_page_storage: browserReadPageStorage,
  browser_evaluate_script: browserEvaluateScript,
  browser_extract_table: browserExtractTable,
  browser_extract_list: browserExtractList,
  browser_paginate_extract: browserPaginateExtract,
  browser_list_files: browserListFiles,
  browser_list_artifacts: browserListArtifacts,
  browser_read_file: browserReadFile,
  browser_write_file: browserWriteFile,
  browser_write_artifact: browserWriteArtifact,
  browser_save_page_snapshot: browserSavePageSnapshot,
  browser_generate_recipe_skeleton: browserGenerateRecipeSkeleton,
  browser_generate_recipe_skeleton_from_snapshot: browserGenerateRecipeSkeletonFromSnapshot,
  browser_read_recipe_skeleton: browserReadRecipeSkeleton,
  browser_run_recipe_skeleton: browserRunRecipeSkeleton,
  browser_read_recipe_run: browserReadRecipeRun,
  browser_rerun_recipe_from_run: browserRerunRecipeFromRun,
}
