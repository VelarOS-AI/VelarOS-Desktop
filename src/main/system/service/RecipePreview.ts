import { AppError } from '@shared/error'
import type {
  BrowserRecipeSkeleton,
  BrowserRecipeSkeletonPreview,
  BrowserRecipeSkeletonStepInput,
} from '@shared/types'
import { platformCompatibility } from '@shared/utils/PlatformCompatibilityHelper'

const log = Log.tag('RecipePreview')

/**
 * 标准化 recipe 路径。
 *
 * 只允许访问当前浏览器网站 workspace 的 recipes/ 目录下 JSON 文件，
 * 防止用户用 ../ 或绝对路径读取其他 artifact。
 */
function normalizeBrowserRecipePath(path: string): string {
  const normalizedPath = platformCompatibility.stripLeadingPathTextSeparators(
    platformCompatibility.normalizePathTextForComparison(path)
  )
  const segments = normalizedPath.split('/').filter(Boolean)

  if (
    normalizedPath !== segments.join('/') ||
    segments.length < 2 ||
    segments[0] !== 'recipes' ||
    segments.some((segment) => segment === '.' || segment === '..') ||
    !normalizedPath.endsWith('.json')
  ) {
    throw new AppError('VALIDATION', '只能预览当前网站工区 recipes/ 目录下的 JSON recipe。')
  }

  return normalizedPath
}

/** 获取 URL origin；非法 URL 或 file/data 等 null origin 返回 null。 */
function getBrowserUrlOrigin(url: string): Nullable<string> {
  try {
    const origin = new URL(url).origin
    return origin === 'null' ? null : origin
  } catch (error) {
    log.debug('解析 recipe URL origin 失败，按未知来源处理', {
      url,
      error: String(error),
    })
    return null
  }
}

/** 确保 recipe 目标网站与当前浏览器网站同源。 */
function assertSameBrowserOrigin(recipeUrl: string, contextUrl: string): void {
  const recipeOrigin = getBrowserUrlOrigin(recipeUrl)
  const contextOrigin = getBrowserUrlOrigin(contextUrl)

  if (recipeOrigin && contextOrigin && recipeOrigin !== contextOrigin) {
    throw new AppError('PERMISSION', 'recipe 不属于当前网站，不能在当前网站工区预览或运行。')
  }
}

/** 从 recipe skeleton 中解析用户输入定义，格式不完整的 input 会被忽略。 */
function parseRecipeInputs(value: unknown): BrowserRecipeSkeletonStepInput[] {
  if (!Array.isArray(value)) {
    return []
  }

  return value
    .map((input): Nullable<BrowserRecipeSkeletonStepInput> => {
      if (!input || typeof input !== 'object') {
        return null
      }

      const record = input as Partial<BrowserRecipeSkeletonStepInput>
      if (
        typeof record.name !== 'string' ||
        typeof record.label !== 'string' ||
        typeof record.type !== 'string' ||
        typeof record.required !== 'boolean'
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

/** 解析 recipe skeleton JSON，并生成 UI 预览需要的摘要结构。 */
function buildRecipeSkeletonPreview(path: string, content: string): BrowserRecipeSkeletonPreview {
  const parsed = JSON.parse(content) as Partial<BrowserRecipeSkeleton>
  if (
    parsed.version !== 1 ||
    typeof parsed.url !== 'string' ||
    typeof parsed.title !== 'string' ||
    typeof parsed.summary !== 'string'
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

export { assertSameBrowserOrigin, buildRecipeSkeletonPreview, normalizeBrowserRecipePath }
