import type { BrowserWorkspaceArtifactKind, BrowserWorkspaceArtifactListItem } from '@velaros/ipc'

const BrowserWorkspaceArtifactKindLabelKeys = {
  screenshot: 'browser.workspaceArtifactKindScreenshot',
  export: 'browser.workspaceArtifactKindExport',
  recording: 'browser.workspaceArtifactKindRecording',
  diagnostic: 'browser.workspaceArtifactKindDiagnostic',
  file: 'browser.workspaceArtifactKindFile',
} as const satisfies Record<BrowserWorkspaceArtifactKind, `browser.${string}`>

const BrowserWorkspaceArtifactPanelKinds = Object.keys(
  BrowserWorkspaceArtifactKindLabelKeys
) as BrowserWorkspaceArtifactKind[]

type BrowserWorkspaceArtifactGroups = Record<
  BrowserWorkspaceArtifactKind,
  BrowserWorkspaceArtifactListItem[]
>

function groupBrowserWorkspaceArtifacts(
  artifacts: BrowserWorkspaceArtifactListItem[]
): BrowserWorkspaceArtifactGroups {
  const grouped = Object.fromEntries(
    BrowserWorkspaceArtifactPanelKinds.map((kind) => [
      kind,
      [] as BrowserWorkspaceArtifactListItem[],
    ])
  ) as BrowserWorkspaceArtifactGroups
  for (const artifact of artifacts) grouped[artifact.kind]?.push(artifact)
  return grouped
}

/** 能直接当图看的（截图、录成的 gif、存下来的图片）。 */
function isBrowserArtifactImage(name: string): boolean {
  return /\.(png|jpe?g|webp|gif)$/iu.test(name)
}

/** 能当文字预览的。 */
function isBrowserArtifactText(name: string): boolean {
  return /\.(txt|md|json|csv|tsv|log|html?|xml|ya?ml|js|mjs|ts|css)$/iu.test(name)
}

/** 修改时间：今天的只写时刻，别的带上月日；读不到时间（0）是空串。 */
function formatBrowserArtifactTime(modifiedAt: number, locale: string, now = Date.now()): string {
  if (modifiedAt <= 0) return ''
  const options: Intl.DateTimeFormatOptions = {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }
  if (new Date(modifiedAt).toDateString() !== new Date(now).toDateString()) {
    options.month = '2-digit'
    options.day = '2-digit'
  }
  return new Intl.DateTimeFormat(locale, options).format(modifiedAt)
}

function formatBrowserArtifactSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

export {
  BrowserWorkspaceArtifactKindLabelKeys,
  BrowserWorkspaceArtifactPanelKinds,
  formatBrowserArtifactSize,
  formatBrowserArtifactTime,
  groupBrowserWorkspaceArtifacts,
  isBrowserArtifactImage,
  isBrowserArtifactText,
}
export type { BrowserWorkspaceArtifactGroups }
