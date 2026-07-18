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
  '用户要求 HTML/CSS/JavaScript、网页式预览、HTML Artifact，或说“用 Widget HTML 渲染”时选择 html-artifact。',
  '只有紧凑的原生图表、图解或交互卡片才选择 widget；html-artifact 与 widget 不要同时选择。',
  'Office 子能力只用于对应的文档、表格、演示文稿、PDF 或 LaTeX PDF 任务。',
].join(' ')

const HajimiTaskPromptFeatureAliases: Readonly<Record<string, ChatPromptFeatureId>> = {
  html: 'html-artifact',
  'html-artifact': 'html-artifact',
  'html-artifacts': 'html-artifact',
  'html artifact': 'html-artifact',
  'widget-html': 'html-artifact',
  word: 'office-document',
  excel: 'office-spreadsheet',
  spreadsheet: 'office-spreadsheet',
  powerpoint: 'office-presentation',
  ppt: 'office-presentation',
  pdf: 'office-pdf-edit',
  latex: 'office-latex-pdf',
  'computer use': 'computer-use',
}

/** 过滤模型生成的未知能力，并统一解决 Widget / HTML Artifact 互斥。 */
export function normalizeHajimiTaskPromptFeatures(value: unknown): ChatPromptFeatureId[] {
  const values = isString(value) ? value.split(/[,，]/u) : value
  if (!Array.isArray(values)) return []
  const requested = new Set(
    values
      .filter((entry): entry is string => typeof entry === 'string')
      .map((entry) => entry.trim().toLowerCase())
      .map((entry) => HajimiTaskPromptFeatureAliases[entry] ?? entry)
  )
  if (requested.has('html-artifact')) requested.delete('widget')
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
