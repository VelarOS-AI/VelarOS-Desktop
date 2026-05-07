import { AppError } from '@shared/error'
import type { BrowserPageInspection, BrowserRecipeSkeleton } from '@shared/types'
import type { BrowserRecipeRunStepResult } from './BrowserRecipePlanHelper'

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

function parseRecipeSkeleton(path: string, content: string): BrowserRecipeSkeleton {
  let parsed: unknown
  try {
    parsed = JSON.parse(content)
  } catch (error) {
    throw new AppError('VALIDATION', `无法解析 recipe skeleton：${path}`, error)
  }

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

function parseBrowserPageSnapshot(path: string, content: string): BrowserPageInspection {
  let parsed: unknown
  try {
    parsed = JSON.parse(content)
  } catch (error) {
    throw new AppError('VALIDATION', `无法解析页面快照：${path}`, error)
  }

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

function parseBrowserRecipeRunRecord(path: string, content: string): BrowserRecipeRunRecord {
  let parsed: unknown
  try {
    parsed = JSON.parse(content)
  } catch (error) {
    throw new AppError('VALIDATION', `无法解析运行记录：${path}`, error)
  }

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

export {
  parseBrowserPageSnapshot,
  parseBrowserRecipeRunRecord,
  parseRecipeSkeleton,
}
export type { BrowserRecipeRunRecord }
