import type { AppLocale, ToolCategoryId, ToolPermission } from '@shared/types'
import { isTranslationKeyDebugModeEnabled, messages } from '@/i18n'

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
  if (isTranslationKeyDebugModeEnabled()) {
    return `tools.${section}.${id}`
  }

  const sectionMessages = messages[locale].tools[section] as Record<string, unknown> | undefined
  const value = sectionMessages?.[id]
  return typeof value === 'string' ? value : null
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
  return (<T,>(value: T) => (isPresent(value) ? value : null))(readToolMessage(locale, 'toolDescriptions', toolName) ?? fallback)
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
  return (<T,>(value: T) => (isPresent(value) ? value : null))(readToolMessage(locale, 'categoryDescriptions', categoryId) ?? fallback)
}

export function getToolPermissionDisplayName(
  permission: ToolPermission,
  locale: AppLocale
): string {
  return readToolMessage(locale, 'permissionNames', permission) ?? permission
}
