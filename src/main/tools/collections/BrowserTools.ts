import { z } from 'zod'
import { AppError } from '@shared/error'
import type {
  BrowserElementTargetHint,
  BrowserPageInspection,
  BrowserRecipeSkeleton,
  BrowserRecipeSkeletonStep,
  BrowserTargetActionOptions,
  BrowserWorkspaceArtifactFormat,
  BrowserWorkspaceArtifactKind,
} from '@shared/types'
import {
  BrowserWorkspaceArtifactManager,
} from '../../infrastructure/browser'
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
  .transform(
    (value): BrowserElementTargetHint => ({
      css: value.css ?? null,
      role: value.role ?? null,
      text: value.text ?? null,
      name: value.name ?? null,
      attributes: value.attributes ?? {},
    })
  )
  .superRefine((value, issueCtx) => {
    const hasTarget =
      !!value.css
      || !!value.text
      || !!value.name
      || Object.keys(value.attributes).length > 0

    if (!hasTarget) {
      issueCtx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'target 至少需要提供 css、text、name 或 attributes 中的一项。',
      })
    }
  })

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
  result?: unknown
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
    '会加载页面、把当前 session 的 browser mode 绑定到这个网站，并切换后续 browser 工具的私有文件目录。',
  schema: z.object({
    url: z.string().min(1).describe('当前要绑定的网站 URL'),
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
    '显示当前浏览器页面窗口。' +
    '只会展示当前已绑定网站的真实页面，不提供任意脚本执行或跨网站文件访问。',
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
    '隐藏当前浏览器页面窗口但保留浏览器网站工作区。' +
    '适合收起可视页面，同时继续允许受控 browser 工具在当前网站内工作。',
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
}> = {
  description:
    '检查当前浏览器页面的可读内容。' +
    '返回标题、URL、meta description、正文文本、标题结构和链接摘要；适合理解真实网页状态。',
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
  }),
  permissions: ['network'],
  isAvailable: (ctx) => ctx.browser.isActive(),
  isConcurrencySafe: () => true,
  execute: async ({ maxTextChars, includeHtml, maxHtmlChars }, ctx) => {
    ctx.abortSignal.throwIfAborted()
    requireActiveBrowserSite(ctx)

    return ctx.browser.inspectPage({
      maxTextChars,
      includeHtml,
      maxHtmlChars,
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
  target: BrowserElementTargetHint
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
      target,
      value,
    })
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
}> = {
  description:
    '基于当前页面生成一个最小 recipe skeleton，并保存到当前网站工区的 recipes/ 目录。' +
    '适合在页面稳定后先沉淀候选流程步骤，再逐步补全成可执行自动化脚本。',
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
  }),
  permissions: ['network', 'fs:read', 'fs:write'],
  isAvailable: (ctx) => ctx.browser.isActive(),
  isConcurrencySafe: () => false,
  execute: async ({ name, saveSnapshot, snapshotName, overwriteSnapshot, maxTextChars, overwrite }, ctx) => {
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
}> = {
  description:
    '从当前网站工区 pages/ 下已保存的页面快照生成 recipe skeleton。' +
    '适合复用自动快照或历史页面结构，不需要重新访问页面。',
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
  }),
  permissions: ['fs:read', 'fs:write'],
  isAvailable: (ctx) => ctx.browser.isActive(),
  isConcurrencySafe: () => false,
  execute: async ({ path, name, overwrite }, ctx) => {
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
    '只执行 fill_field、click_action 和带 target 的 follow_link 步骤；不会读取普通 workspace，也不会运行任意脚本。',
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

      const result = await ctx.browser.performTargetAction(action)
      if (!result.matched) {
        const message = `target 未命中：${step.id}`
        if (stopOnMiss !== false) {
          throw new AppError('VALIDATION', message)
        }

        stepResults.push({
          id: step.id,
          kind: step.kind,
          status: 'not_found',
          action: action.action,
          message,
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
  browser_show_page: browserShowPage,
  browser_hide_page: browserHidePage,
  get_browser_site_context: getBrowserSiteContext,
  get_browser_workspace_manifest: getBrowserWorkspaceManifest,
  browser_inspect_page: browserInspectPage,
  browser_capture_screenshot: browserCaptureScreenshot,
  browser_perform_target_action: browserPerformTargetAction,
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
