import { isString } from '@velaros-ai/core'
import {
  isReasoningLevel,
  isRunProfileSelectionId,
  RunProfileSelectionIdValues,
} from '@velaros-ai/core/constants/typedFieldAsserts'
import type {
  ChatPromptFeatureId,
  ReasoningLevel,
  RunProfileSelectionId,
} from '@velaros-ai/core/types'

import { DesktopPluginPromptFeatures, getDesktopPromptFeatureLabel } from './DesktopPromptFeatures'

/** 哈基米只能选择由 Desktop 产品实际组装的能力。 */
const HajimiTaskPromptFeatureIds = DesktopPluginPromptFeatures

const HajimiTaskPromptFeatureGuidance = [
  `可用能力：${HajimiTaskPromptFeatureIds.map(
    (feature) => `${feature}=${getDesktopPromptFeatureLabel(feature)}`
  ).join('；')}。`,
  '简单 HTML/CSS 页面与轻交互预览选择 html-artifact。',
  '复杂图表、数据驱动界面或多步交互选择 widget。',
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

function normalizeHajimiTaskPromptFeatures(value: unknown): ChatPromptFeatureId[] {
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

function normalizeHajimiRunProfile(value: unknown): RunProfileSelectionId | undefined {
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

function normalizeHajimiReasoningLevel(value: unknown): ReasoningLevel | undefined {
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

export {
  HajimiTaskPromptFeatureGuidance,
  HajimiTaskPromptFeatureIds,
  normalizeHajimiReasoningLevel,
  normalizeHajimiRunProfile,
  normalizeHajimiTaskPromptFeatures,
  RunProfileSelectionIdValues as RunProfileSelectionIds,
}
