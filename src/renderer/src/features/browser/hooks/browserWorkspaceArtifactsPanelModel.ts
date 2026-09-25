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

export {
  BrowserWorkspaceArtifactKindLabelKeys,
  BrowserWorkspaceArtifactPanelKinds,
  groupBrowserWorkspaceArtifacts,
}
export type { BrowserWorkspaceArtifactGroups }
