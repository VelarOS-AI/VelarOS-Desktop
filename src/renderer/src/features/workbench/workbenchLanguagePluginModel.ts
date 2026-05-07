export interface WorkbenchLanguagePluginDescriptor {
  id: string
  label: string
  packageName: string
  extensions: string[]
  languages: string[]
}

export interface WorkbenchLanguagePluginRecommendation {
  plugin: WorkbenchLanguagePluginDescriptor
  matchedFileCount: number
  selectedFileMatched: boolean
  samplePaths: string[]
}

interface WorkbenchLanguagePluginRecommendationInput {
  files: Array<{ path: string; language?: string | null }>
  selectedPath?: string | null
  limit?: number
}

const DownloadableLanguagePlugins: WorkbenchLanguagePluginDescriptor[] = [
  {
    id: 'typescript-javascript',
    label: 'TypeScript / JavaScript',
    packageName: '@velaros/workbench-language-typescript',
    extensions: ['cjs', 'cts', 'js', 'jsx', 'mjs', 'mts', 'ts', 'tsx'],
    languages: ['javascript', 'jsx', 'typescript', 'tsx'],
  },
  {
    id: 'web',
    label: 'HTML / CSS',
    packageName: '@velaros/workbench-language-web',
    extensions: ['css', 'htm', 'html', 'less', 'sass', 'scss', 'xml'],
    languages: ['css', 'html', 'xml'],
  },
  {
    id: 'python',
    label: 'Python',
    packageName: '@velaros/workbench-language-python',
    extensions: ['py'],
    languages: ['python'],
  },
  {
    id: 'java',
    label: 'Java',
    packageName: '@velaros/workbench-language-java',
    extensions: ['java'],
    languages: ['java'],
  },
  {
    id: 'cpp',
    label: 'C/C++',
    packageName: '@velaros/workbench-language-cpp',
    extensions: ['c', 'cc', 'cpp', 'cxx', 'h', 'hh', 'hpp', 'hxx'],
    languages: ['c', 'cpp'],
  },
  {
    id: 'go',
    label: 'Go',
    packageName: '@velaros/workbench-language-go',
    extensions: ['go'],
    languages: ['go'],
  },
  {
    id: 'rust',
    label: 'Rust',
    packageName: '@velaros/workbench-language-rust',
    extensions: ['rs'],
    languages: ['rust'],
  },
]

function extensionFromPath(path: string | null): string {
  return path?.split('.').at(-1)?.toLowerCase() ?? ''
}

export function normalizeWorkbenchLanguage(language: string): string {
  return language.trim().toLowerCase()
}

export function resolveDownloadableWorkbenchLanguagePlugin(
  token: string
): WorkbenchLanguagePluginDescriptor | null {
  if (!token) {
    return null
  }

  return (
    DownloadableLanguagePlugins.find(
      (plugin) => plugin.extensions.includes(token) || plugin.languages.includes(token)
    ) ?? null
  )
}

function pathMatchesPlugin(path: string, plugin: WorkbenchLanguagePluginDescriptor): boolean {
  const extension = extensionFromPath(path)
  return !!extension && plugin.extensions.includes(extension)
}

export function getWorkbenchPathExtension(path: string | null): string {
  return extensionFromPath(path)
}

export function getDownloadableWorkbenchLanguagePlugins(): readonly WorkbenchLanguagePluginDescriptor[] {
  return DownloadableLanguagePlugins
}

export function recommendWorkbenchLanguagePlugins({
  files,
  selectedPath = null,
  limit = 4,
}: WorkbenchLanguagePluginRecommendationInput): WorkbenchLanguagePluginRecommendation[] {
  const recommendations = DownloadableLanguagePlugins.map((plugin) => {
    const matchedPaths = files
      .map((file) => file.path)
      .filter((path) => pathMatchesPlugin(path, plugin))

    return {
      plugin,
      matchedFileCount: matchedPaths.length,
      selectedFileMatched: selectedPath ? pathMatchesPlugin(selectedPath, plugin) : false,
      samplePaths: matchedPaths.slice(0, 3),
    } satisfies WorkbenchLanguagePluginRecommendation
  })

  return recommendations
    .filter(
      (recommendation) => recommendation.matchedFileCount > 0 || recommendation.selectedFileMatched
    )
    .sort(
      (left, right) =>
        Number(right.selectedFileMatched) - Number(left.selectedFileMatched) ||
        right.matchedFileCount - left.matchedFileCount ||
        left.plugin.label.localeCompare(right.plugin.label)
    )
    .slice(0, Math.max(0, limit))
}
