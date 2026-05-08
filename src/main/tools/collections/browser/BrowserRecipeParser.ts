import { AppError } from '@shared/error'
import type { BrowserPageInspection, BrowserRecipeSkeleton } from '@shared/types'
import type { BrowserRecipeRunStepResult } from './BrowserRecipePlanHelper'

/** 持久化到 runs/ 的 recipe 执行记录结构。 */
interface BrowserRecipeRunRecord {
  /** 原始 recipe artifact 路径。 */
  recipePath: string
  /** recipe 创建时的页面 URL。 */
  recipeUrl: string
  /** recipe 标题。 */
  recipeTitle: string
  /** 是否为 dryRun 预检。 */
  dryRun: boolean
  /** 执行开始时间戳。 */
  startedAt: number
  /** 执行结束时间戳。 */
  finishedAt: number
  /** recipe 中可执行步骤数量。 */
  executableStepCount: number
  /** 实际执行成功的步骤数量。 */
  executedStepCount: number
  /** 跳过/未命中/缺输入的步骤数量。 */
  skippedStepCount: number
  /** 必填输入名列表。 */
  requiredInputNames: string[]
  /** 可选输入名列表。 */
  optionalInputNames: string[]
  /** 调用方传入但 recipe 没用到的输入名。 */
  unusedInputNames: string[]
  /** 缺失输入详情。 */
  missingInputs: Array<{
    stepId: string
    name: string
    label: string
    type: string
    required: boolean
  }>
  /** 每一步预览或执行结果。 */
  stepResults: BrowserRecipeRunStepResult[]
}

/** 解析并校验 recipe skeleton JSON。 */
function parseRecipeSkeleton(path: string, content: string): BrowserRecipeSkeleton {
  let parsed: unknown
  try {
    parsed = JSON.parse(content)
  } catch (error) {
    throw new AppError('VALIDATION', `无法解析 recipe skeleton：${path}`, error)
  }

  // 最小结构校验：version=1 且包含 suggestedSteps。
  if (
    !parsed ||
    typeof parsed !== 'object' ||
    (parsed as { version?: unknown }).version !== 1 ||
    !Array.isArray((parsed as { suggestedSteps?: unknown }).suggestedSteps)
  ) {
    throw new AppError('VALIDATION', `无效的 recipe skeleton：${path}`)
  }

  return parsed as BrowserRecipeSkeleton
}

/** 解析并校验 page snapshot JSON。 */
function parseBrowserPageSnapshot(path: string, content: string): BrowserPageInspection {
  let parsed: unknown
  try {
    parsed = JSON.parse(content)
  } catch (error) {
    throw new AppError('VALIDATION', `无法解析页面快照：${path}`, error)
  }

  // 快照必须包含 inspectPage 产出的核心字段。
  if (
    !parsed ||
    typeof parsed !== 'object' ||
    typeof (parsed as { url?: unknown }).url !== 'string' ||
    typeof (parsed as { title?: unknown }).title !== 'string' ||
    !Array.isArray((parsed as { headings?: unknown }).headings) ||
    !Array.isArray((parsed as { links?: unknown }).links) ||
    !Array.isArray((parsed as { actions?: unknown }).actions) ||
    !Array.isArray((parsed as { formFields?: unknown }).formFields) ||
    typeof (parsed as { capturedAt?: unknown }).capturedAt !== 'number'
  ) {
    throw new AppError('VALIDATION', `无效的页面快照：${path}`)
  }

  return parsed as BrowserPageInspection
}

/** 解析并校验 recipe run record JSON。 */
function parseBrowserRecipeRunRecord(path: string, content: string): BrowserRecipeRunRecord {
  let parsed: unknown
  try {
    parsed = JSON.parse(content)
  } catch (error) {
    throw new AppError('VALIDATION', `无法解析运行记录：${path}`, error)
  }

  // run record 只做必要字段校验，兼容未来追加字段。
  if (
    !parsed ||
    typeof parsed !== 'object' ||
    typeof (parsed as { recipePath?: unknown }).recipePath !== 'string' ||
    typeof (parsed as { recipeUrl?: unknown }).recipeUrl !== 'string' ||
    typeof (parsed as { recipeTitle?: unknown }).recipeTitle !== 'string' ||
    typeof (parsed as { startedAt?: unknown }).startedAt !== 'number' ||
    typeof (parsed as { finishedAt?: unknown }).finishedAt !== 'number' ||
    !Array.isArray((parsed as { stepResults?: unknown }).stepResults)
  ) {
    throw new AppError('VALIDATION', `无效的运行记录：${path}`)
  }

  return parsed as BrowserRecipeRunRecord
}

export { parseBrowserPageSnapshot, parseBrowserRecipeRunRecord, parseRecipeSkeleton }
export type { BrowserRecipeRunRecord }
