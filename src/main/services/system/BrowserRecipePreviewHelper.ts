import { AppError } from '@shared/error'
import { platformCompatibility } from '@shared/utils/PlatformCompatibilityHelper'
import type {
  BrowserRecipeSkeleton,
  BrowserRecipeSkeletonPreview,
  BrowserRecipeSkeletonStepInput,
} from '@shared/types'

function normalizeBrowserRecipePath(path: string): string {
  const normalizedPath = platformCompatibility.stripLeadingPathTextSeparators(
    platformCompatibility.normalizePathTextForComparison(path)
  )
  const segments = normalizedPath.split('/').filter(Boolean)

  if (
    normalizedPath !== segments.join('/')
    || segments.length < 2
    || segments[0] !== 'recipes'
    || segments.some((segment) => segment === '.' || segment === '..')
    || !normalizedPath.endsWith('.json')
  ) {
    throw new AppError('VALIDATION', '只能预览当前网站工区 recipes/ 目录下的 JSON recipe。')
  }

  return normalizedPath
}

function getBrowserUrlOrigin(url: string): string | null {
  try {
    const origin = new URL(url).origin
    return origin === 'null' ? null : origin
  } catch {
    return null
  }
}

function assertSameBrowserOrigin(recipeUrl: string, contextUrl: string): void {
  const recipeOrigin = getBrowserUrlOrigin(recipeUrl)
  const contextOrigin = getBrowserUrlOrigin(contextUrl)

  if (recipeOrigin && contextOrigin && recipeOrigin !== contextOrigin) {
    throw new AppError('PERMISSION', 'recipe 不属于当前网站，不能在当前网站工区预览或运行。')
  }
}

function parseRecipeInputs(value: unknown): BrowserRecipeSkeletonStepInput[] {
  if (!Array.isArray(value)) {
    return []
  }

  return value
    .map((input): BrowserRecipeSkeletonStepInput | null => {
      if (!input || typeof input !== 'object') {
        return null
      }

      const record = input as Partial<BrowserRecipeSkeletonStepInput>
      if (
        typeof record.name !== 'string'
        || typeof record.label !== 'string'
        || typeof record.type !== 'string'
        || typeof record.required !== 'boolean'
      ) {
        return null
      }

      return {
        name: record.name,
        label: record.label,
        type: record.type,
        required: record.required,
      }
    })
    .filter((input): input is BrowserRecipeSkeletonStepInput => !!input)
}

function buildRecipeSkeletonPreview(path: string, content: string): BrowserRecipeSkeletonPreview {
  const parsed = JSON.parse(content) as Partial<BrowserRecipeSkeleton>
  if (
    parsed.version !== 1
    || typeof parsed.url !== 'string'
    || typeof parsed.title !== 'string'
    || typeof parsed.summary !== 'string'
  ) {
    throw new AppError('VALIDATION', 'recipe skeleton 格式无效。')
  }

  const inputs = parseRecipeInputs(parsed.inputs)
  const requiredInputNames = inputs.filter((input) => input.required).map((input) => input.name)
  const optionalInputNames = inputs.filter((input) => !input.required).map((input) => input.name)

  return {
    path,
    url: parsed.url,
    title: parsed.title,
    summary: parsed.summary,
    inputs,
    stepCount: Array.isArray(parsed.suggestedSteps) ? parsed.suggestedSteps.length : 0,
    requiredInputNames,
    optionalInputNames,
    generatedAt: typeof parsed.generatedAt === 'number' ? parsed.generatedAt : 0,
  }
}

export {
  assertSameBrowserOrigin,
  buildRecipeSkeletonPreview,
  normalizeBrowserRecipePath,
}
