import type { ChatPromptFeatureId, ToolCategoryId } from '../shared/types'

/** Office 下更细粒度的 prompt feature，分别控制 Word/Excel/PPT/PDF/LaTeX。 */
const OfficePromptFeatures: ChatPromptFeatureId[] = [
  'office-document',
  'office-spreadsheet',
  'office-presentation',
  'office-pdf-convert',
  'office-pdf-edit',
  'office-latex-pdf',
]

/** 插件/特性入口当前支持的 feature 白名单。 */
const PluginPromptFeatures: ChatPromptFeatureId[] = [
  'office',
  ...OfficePromptFeatures,
  'browser',
  'widget',
]

/** feature 在 UI 或提示文案中的短标签。 */
const PromptFeatureLabels: Record<ChatPromptFeatureId, string> = {
  plan: 'Plan',
  office: 'Office',
  'office-document': 'Word',
  'office-spreadsheet': 'Excel',
  'office-presentation': 'PowerPoint',
  'office-pdf-convert': 'PDF Convert',
  'office-pdf-edit': 'PDF Edit',
  'office-latex-pdf': 'LaTeX PDF',
  browser: 'Browser Use',
  widget: 'Widget',
}

/**
 * 工具级 feature 要求。
 *
 * 某些类别虽然已经启用，但具体工具还需要更细粒度的 prompt feature，
 * 例如只允许 Word 时不应自动开放 PowerPoint。
 */
const ToolPromptFeatureRequirements: Partial<Record<string, ChatPromptFeatureId>> = {
  create_word_document: 'office-document',
  create_spreadsheet: 'office-spreadsheet',
  create_presentation: 'office-presentation',
  convert_word_to_pdf: 'office-pdf-convert',
  convert_pdf_to_word: 'office-pdf-convert',
  create_latex_pdf: 'office-latex-pdf',
  edit_pdf_document: 'office-pdf-edit',
  visualize_read_me: 'widget',
  show_widget: 'widget',
}

/** 判断 feature 是否属于 Office 家族；office 总开关可覆盖细分开关。 */
function isOfficePromptFeature(feature: ChatPromptFeatureId): boolean {
  return feature === 'office' || OfficePromptFeatures.includes(feature)
}

/** 去重并过滤未知 feature，防止旧客户端或脏数据扩大工具权限。 */
function normalizePromptFeatures(
  features: readonly ChatPromptFeatureId[] = []
): ChatPromptFeatureId[] {
  return [...new Set(features)].filter((feature) => PluginPromptFeatures.includes(feature))
}

/** 根据 prompt feature 推导应开启的工具类别。 */
function getCategoriesForFeatures(
  features: readonly ChatPromptFeatureId[] = []
): ToolCategoryId[] {
  const categories = new Set<ToolCategoryId>()

  // 同一类别可能由多个 feature 命中，用 Set 保证输出不重复。
  normalizePromptFeatures(features).forEach((feature) => {
    switch (feature) {
      case 'office':
      case 'office-document':
      case 'office-spreadsheet':
      case 'office-presentation':
      case 'office-pdf-convert':
      case 'office-pdf-edit':
      case 'office-latex-pdf':
        categories.add('office')
        break
      case 'browser':
        categories.add('browser')
        break
      case 'widget':
        categories.add('general')
        break
      case 'plan':
        break
    }
  })

  return [...categories]
}

/** 根据已启用类别反推对应 prompt feature，用于恢复 UI 状态。 */
function getFeaturesForCategories(
  categories: readonly ToolCategoryId[] = []
): ChatPromptFeatureId[] {
  const features = new Set<ChatPromptFeatureId>()

  categories.forEach((categoryId) => {
    switch (categoryId) {
      case 'office':
        features.add('office')
        break
      case 'browser':
        features.add('browser')
        break
      default:
        break
    }
  })

  return [...features]
}

/** 查询某个工具调用前是否还需要特定 prompt feature。 */
function getRequiredFeatureForTool(
  toolName: string,
  categoryId: ToolCategoryId
): ChatPromptFeatureId | null {
  if (categoryId === 'browser') {
    return 'browser'
  }

  return ToolPromptFeatureRequirements[toolName] ?? null
}

/** 获取 feature 展示标签；未知值兜底为原始 id，便于诊断。 */
function getPromptFeatureLabel(feature: ChatPromptFeatureId): string {
  return PromptFeatureLabels[feature] ?? feature
}

export {
  getPromptFeatureLabel,
  getFeaturesForCategories,
  getRequiredFeatureForTool,
  getCategoriesForFeatures,
  isOfficePromptFeature,
  normalizePromptFeatures,
  OfficePromptFeatures,
  PluginPromptFeatures,
}
export { getFeaturesForCategories as getPromptFeaturesForToolCategories }
export { getRequiredFeatureForTool as getRequiredPromptFeatureForTool }
export { getCategoriesForFeatures as getToolCategoriesForPromptFeatures }
