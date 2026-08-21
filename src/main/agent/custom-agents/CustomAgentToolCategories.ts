import type { ToolCategoryId } from '@velaros-ai/agent/protocol'
import { isEmpty } from '@velaros-ai/core'

import { AllDesktopToolCategoryIds } from '@shared/capabilities/DesktopToolSpacePolicy'

/**
 * 解析自定义 Agent 的显式工具分类。
 *
 * 缺省值返回 null（继承 base）；显式配置里的未知分类直接丢弃，
 * 全部无效时返回显式空集，不扩大成 base 的完整工具权限。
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
