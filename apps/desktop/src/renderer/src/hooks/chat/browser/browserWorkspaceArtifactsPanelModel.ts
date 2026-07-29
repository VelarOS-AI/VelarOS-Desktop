import type {
  BrowserWorkspaceArtifactKind,
  BrowserWorkspaceArtifactListItem,
} from '@velaros-ai/browser/core/contracts'

const BrowserWorkspaceArtifactKindLabelKeys = {
  page: 'browser.workspaceArtifactKindPage',
  recipe: 'browser.workspaceArtifactKindRecipe',
  extract: 'browser.workspaceArtifactKindExtract',
  note: 'browser.workspaceArtifactKindNote',
  run: 'browser.workspaceArtifactKindRun',
  download: 'browser.workspaceArtifactKindDownload',
} as const satisfies Record<BrowserWorkspaceArtifactKind, `browser.${string}`>

const BrowserWorkspaceArtifactKindSet = new Set<BrowserWorkspaceArtifactKind>(
  Object.keys(BrowserWorkspaceArtifactKindLabelKeys) as BrowserWorkspaceArtifactKind[]
)

const BrowserWorkspaceArtifactPanelKinds = Object.keys(
  BrowserWorkspaceArtifactKindLabelKeys
) as BrowserWorkspaceArtifactKind[]

type BrowserWorkspaceArtifactGroups = Record<
  BrowserWorkspaceArtifactKind,
  BrowserWorkspaceArtifactListItem[]
>

function createEmptyBrowserWorkspaceArtifactGroups(): BrowserWorkspaceArtifactGroups {
  return Object.fromEntries(
    BrowserWorkspaceArtifactPanelKinds.map((kind) => [
      kind,
      [] as BrowserWorkspaceArtifactListItem[],
    ])
  ) as BrowserWorkspaceArtifactGroups
}

function isBrowserWorkspaceArtifactPanelKind(value: string): value is BrowserWorkspaceArtifactKind {
  return BrowserWorkspaceArtifactKindSet.has(value as BrowserWorkspaceArtifactKind)
}

function groupBrowserWorkspaceArtifacts(
  artifacts: BrowserWorkspaceArtifactListItem[]
): BrowserWorkspaceArtifactGroups {
  const grouped = createEmptyBrowserWorkspaceArtifactGroups()

  for (const artifact of artifacts) {
    if (!isBrowserWorkspaceArtifactPanelKind(artifact.kind)) continue

    grouped[artifact.kind].push(artifact)
  }

  return grouped
}

export {
  BrowserWorkspaceArtifactKindLabelKeys,
  BrowserWorkspaceArtifactPanelKinds,
  createEmptyBrowserWorkspaceArtifactGroups,
  groupBrowserWorkspaceArtifacts,
}
export type { BrowserWorkspaceArtifactGroups }
