function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')
}

export function formatRecalledMemoryCardTitle(title: string, sourceRoleLabel: string): string {
  const trimmedTitle = title.trim()
  const trimmedSourceRoleLabel = sourceRoleLabel.trim()
  if (!trimmedTitle || !trimmedSourceRoleLabel) return trimmedTitle

  const sourcePrefixPattern = new RegExp(
    `^${escapeRegExp(trimmedSourceRoleLabel)}\\s*[:：]\\s*`,
    'iu'
  )
  const nextTitle = trimmedTitle.replace(sourcePrefixPattern, '').trim()

  return nextTitle || trimmedTitle
}
