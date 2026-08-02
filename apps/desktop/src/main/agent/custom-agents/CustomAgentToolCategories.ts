import { isEmpty } from '@velaros-ai/core'
import type { ToolCategoryId } from '@velaros-ai/core/types'

import { AllDesktopToolCategoryIds } from '@shared/capabilities/DesktopToolSpacePolicy'

/**
 * 解析自定义 Agent 的显式工具分类。
 *
 * 缺省值返回 null（继承 base）；只要用户写过 tools，即使全是退役分类也返回显式空集，
 * 绝不能把一次 clean break 迁移静默扩大成 base 的完整工具权限。
 */
function parseCustomAgentToolCategories(
  raw: LooseOptional<string>
): Nullable<ToolCategoryId[]> {
  const trimmed = raw?.trim()
  if (!trimmed) return null
  const known = new Set<string>(AllDesktopToolCategoryIds)
  const categories = trimmed
    .split(/[,，]/)
    .map((item) => item.trim())
    .filter((item): item is ToolCategoryId => known.has(item))
  return isEmpty(categories) ? [] : [...new Set(categories)]
}

export { parseCustomAgentToolCategories }
