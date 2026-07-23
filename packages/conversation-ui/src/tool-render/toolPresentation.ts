import { toNullable } from '@velaros/core'
import type { AppLocale, ToolCategoryId, ToolPermission } from '@velaros/core/types'

import { conversationLookupMessage } from '../i18n/conversationTranslator'

type ToolMessageSection =
  | 'toolNames'
  | 'toolDescriptions'
  | 'categoryLabels'
  | 'categoryDescriptions'
  | 'permissionNames'

function readToolMessage(
  locale: AppLocale,
  section: ToolMessageSection,
  id: string
): Nullable<string> {
  // 走注入的目录查询：命中返回文案、真正 miss 返回 null（供 humanize 回落）、调试模式返回 key 路径。
  return conversationLookupMessage(locale, `tools.${section}.${id}`)
}

export function humanizeToolName(toolName: string): string {
  return toolName.replaceAll('_', ' ')
}

export function getToolDisplayName(toolName: string, locale: AppLocale): string {
  return readToolMessage(locale, 'toolNames', toolName) ?? humanizeToolName(toolName)
}

export function getToolDescriptionText(
  toolName: string,
  locale: AppLocale,
  fallback?: LooseOptional<string>
): Nullable<string> {
  return toNullable(readToolMessage(locale, 'toolDescriptions', toolName) ?? fallback)
}

export function getToolCategoryLabel(
  categoryId: ToolCategoryId,
  locale: AppLocale,
  fallback?: LooseOptional<string>
): string {
  return readToolMessage(locale, 'categoryLabels', categoryId) ?? fallback ?? categoryId
}

export function getToolCategoryDescription(
  categoryId: ToolCategoryId,
  locale: AppLocale,
  fallback?: LooseOptional<string>
): Nullable<string> {
  return toNullable(readToolMessage(locale, 'categoryDescriptions', categoryId) ?? fallback)
}

export function getToolPermissionDisplayName(
  permission: ToolPermission,
  locale: AppLocale
): string {
  return readToolMessage(locale, 'permissionNames', permission) ?? permission
}
