import { isString } from '../typeGuards.js'
import type { ChatPromptFeatureId } from '../types'
import type { RunProfileSelectionId } from '../types/runProfile'
import type { ReasoningLevel } from '../types/team'

import { PromptFeatureManifests } from './promptFeatures'
import { isRunProfileSelectionId } from './typedFieldAsserts'
import { isReasoningLevel } from './typedFieldAsserts'

/** 哈吉米派发正式任务时可选择的真实 Composer 能力目录。 */
export const HajimiTaskPromptFeatureIds = PromptFeatureManifests.map(
  (feature) => feature.id
) as readonly ChatPromptFeatureId[]

export const HajimiTaskPromptFeatureGuidance = [
  `可用能力：${PromptFeatureManifests.map((feature) => `${feature.id}=${feature.label}`).join('；')}。`,
  '简单的 HTML/CSS 页面、卡片、落地页、静态内容或轻交互预览选择 html-artifact。',
  '复杂图表、Canvas/WebGL、数据驱动界面、多状态或多步交互选择 widget；用户明确说 Widget 时也选择 widget。',
  'html-artifact 与 widget 可以同时选择；同时开启时由主模型按任务复杂度优先使用一种，只有确实需要两种不同呈现时才都输出。',
  'Office 子能力只用于对应的文档、表格、演示文稿、PDF 或 LaTeX PDF 任务。',
].join(' ')

const HajimiTaskPromptFeatureAliases: Readonly<Record<string, ChatPromptFeatureId>> = {
  html: 'html-artifact',
  'html-artifact': 'html-artifact',
  'html-artifacts': 'html-artifact',
  'html artifact': 'html-artifact',
  'widget-html': 'widget',
  word: 'office-document',
  excel: 'office-spreadsheet',
  spreadsheet: 'office-spreadsheet',
  powerpoint: 'office-presentation',
  ppt: 'office-presentation',
  pdf: 'office-pdf-edit',
  latex: 'office-latex-pdf',
  'computer use': 'computer-use',
}

/** 过滤模型生成的未知能力；渲染能力可并存，具体使用哪一种由主模型按任务选择。 */
export function normalizeHajimiTaskPromptFeatures(value: unknown): ChatPromptFeatureId[] {
  const values = isString(value) ? value.split(/[,，]/u) : value
  if (!Array.isArray(values)) return []
  const requested = new Set(
    values
      .filter((entry): entry is string => typeof entry === 'string')
      .map((entry) => entry.trim().toLowerCase())
      .map((entry) => HajimiTaskPromptFeatureAliases[entry] ?? entry)
  )
  return HajimiTaskPromptFeatureIds.filter((feature) => requested.has(feature))
}

export function normalizeHajimiRunProfile(value: unknown): RunProfileSelectionId | undefined {
  if (typeof value !== 'string') return undefined
  const normalized = value.trim().toLowerCase()
  const aliased =
    normalized === 'fast'
      ? 'compact'
      : normalized === 'normal' || normalized === 'default'
        ? 'auto'
        : normalized === 'full' || normalized === 'experimental'
          ? 'expanded'
          : normalized
  return isRunProfileSelectionId(aliased) ? aliased : undefined
}

export function normalizeHajimiReasoningLevel(value: unknown): ReasoningLevel | undefined {
  if (typeof value !== 'string') return undefined
  const normalized = value.trim().toLowerCase()
  const aliased =
    normalized === 'fast'
      ? 'low'
      : normalized === 'balanced' || normalized === 'normal'
        ? 'medium'
        : normalized === 'deep'
          ? 'high'
          : normalized
  return isReasoningLevel(aliased) ? aliased : undefined
}
