import { EditorView } from '@codemirror/view'

import type { WorkbenchThemeId } from '@/features/workbench/models/settings/workbenchPreferences'

function iconBadgeStyle(background: string, border: string) {
  return {
    backgroundColor: background,
    border: `1px solid ${border}`,
  }
}

function createWorkbenchAutocompleteTheme(isDark: boolean) {
  const popupBg = isDark ? '#2b2d30' : '#ffffff'
  const popupBorder = isDark ? '#45494f' : '#d0d7e2'
  const popupFg = isDark ? '#d8dee9' : '#1f2937'
  const selectedBg = isDark ? '#393b40' : '#edf3ff'
  const selectedFg = isDark ? '#e8eef7' : '#1f2937'
  const selectedAccent = isDark ? '#548af7' : '#4f8cff'
  const detailColor = isDark ? '#8bb4f0' : '#5c6b82'
  const matchedColor = isDark ? '#e8b86d' : '#c2410c'
  const infoBg = isDark ? '#313438' : '#f8fafc'

  const iconFunction = isDark ? '#dcdcaa' : '#9a7b0a'
  const iconMethod = isDark ? '#dcdcaa' : '#9a7b0a'
  const iconClass = isDark ? '#56c3d6' : '#0f766e'
  const iconInterface = isDark ? '#56c3d6' : '#0f766e'
  const iconVariable = isDark ? '#cf8efa' : '#7c3aed'
  const iconProperty = isDark ? '#c8c8c8' : '#7c3aed'
  const iconKeyword = isDark ? '#cf8efa' : '#1d4ed8'
  const iconType = isDark ? '#56c3d6' : '#0f766e'
  const iconConstant = isDark ? '#2aacb8' : '#1d4ed8'
  const iconEnum = isDark ? '#c8a56c' : '#a16207'
  const iconNamespace = isDark ? '#c8a56c' : '#a16207'
  const iconTag = isDark ? '#e8b86d' : '#b45309'
  const iconText = isDark ? '#9aa3b2' : '#64748b'

  const iconBase = {
    width: '18px',
    minWidth: '18px',
    height: '18px',
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: '4px',
    fontSize: '9px',
    fontWeight: '800',
    lineHeight: '1',
    opacity: '1',
    padding: '0',
    boxSizing: 'border-box',
    flexShrink: '0',
  } as const

  return EditorView.theme(
    {
      '.cm-tooltip.cm-tooltip-autocomplete': {
        border: `1px solid ${popupBorder}`,
        borderRadius: '8px',
        backgroundColor: popupBg,
        color: popupFg,
        boxShadow: isDark
          ? '0 16px 36px rgba(0, 0, 0, 0.42)'
          : '0 14px 32px rgba(15, 23, 42, 0.14)',
        overflow: 'hidden',
      },
      '.cm-tooltip.cm-tooltip-autocomplete > ul': {
        fontFamily: 'var(--font-mono, ui-monospace, SFMono-Regular, Menlo, monospace)',
        fontSize: '12px',
        lineHeight: '1.4',
        maxHeight: '300px',
        minWidth: '300px',
        maxWidth: 'min(620px, 92vw)',
        padding: '4px 0',
        margin: '0',
      },
      '.cm-tooltip.cm-tooltip-autocomplete ul li': {
        display: 'flex',
        alignItems: 'center',
        gap: '8px',
        minHeight: '30px',
        padding: '4px 10px 4px 8px',
        borderLeft: '2px solid transparent',
        cursor: 'default',
      },
      '.cm-tooltip.cm-tooltip-autocomplete ul li[aria-selected]': {
        backgroundColor: selectedBg,
        color: selectedFg,
        borderLeftColor: selectedAccent,
      },
      '.cm-completionLabel': {
        flex: '1 1 auto',
        minWidth: 0,
        overflow: 'hidden',
        textOverflow: 'ellipsis',
        whiteSpace: 'nowrap',
        fontWeight: '500',
      },
      '.cm-completionDetail': {
        marginLeft: 'auto',
        color: detailColor,
        fontSize: '11px',
        fontStyle: 'normal',
        opacity: '0.95',
        maxWidth: '48%',
        overflow: 'hidden',
        textOverflow: 'ellipsis',
        whiteSpace: 'nowrap',
        flexShrink: '0',
      },
      '.cm-tooltip.cm-tooltip-autocomplete ul li[aria-selected] .cm-completionDetail': {
        color: isDark ? '#a8c7ff' : '#4b5c74',
      },
      '.cm-completionMatchedText': {
        color: matchedColor,
        fontWeight: '700',
        textDecoration: 'none',
      },
      '.cm-tooltip.cm-tooltip-autocomplete ul li[aria-selected] .cm-completionMatchedText': {
        color: isDark ? '#ffd166' : '#b45309',
      },
      '.cm-completionIcon': iconBase,
      '.cm-completionIcon-function': iconBadgeStyle(
        isDark ? '#4a4528' : '#fef9c3',
        isDark ? '#8f8548' : '#eab308'
      ),
      '.cm-completionIcon-function::after': { content: "'ƒ'", color: iconFunction },
      '.cm-completionIcon-method': iconBadgeStyle(
        isDark ? '#4a4528' : '#fef9c3',
        isDark ? '#8f8548' : '#eab308'
      ),
      '.cm-completionIcon-method::after': { content: "'m'", color: iconMethod },
      '.cm-completionIcon-class': iconBadgeStyle(
        isDark ? '#1f3d45' : '#ccfbf1',
        isDark ? '#3d7f8d' : '#14b8a6'
      ),
      '.cm-completionIcon-class::after': { content: "'C'", color: iconClass },
      '.cm-completionIcon-interface': iconBadgeStyle(
        isDark ? '#1f3d45' : '#ccfbf1',
        isDark ? '#3d7f8d' : '#14b8a6'
      ),
      '.cm-completionIcon-interface::after': { content: "'I'", color: iconInterface },
      '.cm-completionIcon-variable': iconBadgeStyle(
        isDark ? '#3d2a52' : '#f3e8ff',
        isDark ? '#7c4dad' : '#a855f7'
      ),
      '.cm-completionIcon-variable::after': { content: "'v'", color: iconVariable },
      '.cm-completionIcon-property': iconBadgeStyle(
        isDark ? '#3a3348' : '#f3e8ff',
        isDark ? '#7c4dad' : '#a855f7'
      ),
      '.cm-completionIcon-property::after': { content: "'p'", color: iconProperty },
      '.cm-completionIcon-keyword': iconBadgeStyle(
        isDark ? '#2a3558' : '#dbeafe',
        isDark ? '#4f7fd6' : '#3b82f6'
      ),
      '.cm-completionIcon-keyword::after': { content: "'kw'", color: iconKeyword, fontSize: '7px' },
      '.cm-completionIcon-type': iconBadgeStyle(
        isDark ? '#1f3d45' : '#ccfbf1',
        isDark ? '#3d7f8d' : '#14b8a6'
      ),
      '.cm-completionIcon-type::after': { content: "'T'", color: iconType },
      '.cm-completionIcon-constant': iconBadgeStyle(
        isDark ? '#1f3550' : '#dbeafe',
        isDark ? '#4f7fd6' : '#3b82f6'
      ),
      '.cm-completionIcon-constant::after': { content: "'c'", color: iconConstant },
      '.cm-completionIcon-enum': iconBadgeStyle(
        isDark ? '#4a3f28' : '#fef3c7',
        isDark ? '#9a7b3c' : '#d97706'
      ),
      '.cm-completionIcon-enum::after': { content: "'E'", color: iconEnum },
      '.cm-completionIcon-namespace': iconBadgeStyle(
        isDark ? '#4a3f28' : '#fef3c7',
        isDark ? '#9a7b3c' : '#d97706'
      ),
      '.cm-completionIcon-namespace::after': { content: "'M'", color: iconNamespace },
      '.cm-completionIcon-tag': iconBadgeStyle(
        isDark ? '#4a3a28' : '#ffedd5',
        isDark ? '#b4834e' : '#ea580c'
      ),
      '.cm-completionIcon-tag::after': { content: "'</>'", color: iconTag, fontSize: '7px' },
      '.cm-completionIcon-text': iconBadgeStyle(
        isDark ? '#353941' : '#f1f5f9',
        isDark ? '#5d6675' : '#94a3b8'
      ),
      '.cm-completionIcon-text::after': { content: "'ab'", color: iconText, fontSize: '7px' },
      '.cm-tooltip.cm-completionInfo': {
        border: `1px solid ${popupBorder}`,
        borderRadius: '8px',
        backgroundColor: infoBg,
        color: popupFg,
        padding: '8px 10px',
        fontFamily: 'var(--font-mono, ui-monospace, SFMono-Regular, Menlo, monospace)',
        fontSize: '11px',
        lineHeight: '1.45',
        boxShadow: isDark
          ? '0 12px 28px rgba(0, 0, 0, 0.36)'
          : '0 10px 24px rgba(15, 23, 42, 0.12)',
      },
    },
    { dark: isDark }
  )
}

export function getWorkbenchCodeMirrorAutocompleteTheme(theme: WorkbenchThemeId) {
  return createWorkbenchAutocompleteTheme(theme === 'darcula')
}
