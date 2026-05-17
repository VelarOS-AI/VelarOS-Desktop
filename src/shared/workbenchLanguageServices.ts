export type WorkbenchLanguageServiceInstallKind = 'builtin' | 'plugin'

export type WorkbenchLanguageServiceRuntime =
  | 'typescript-language-service'
  | 'html-language-service'
  | 'css-language-service'
  | 'python-language-server'
  | 'lsp-server'

export interface WorkbenchLanguageServiceDescriptor {
  id: string
  label: string
  installKind: WorkbenchLanguageServiceInstallKind
  runtime: WorkbenchLanguageServiceRuntime
  extensions: string[]
  languages: string[]
  packageName?: string
  command?: string
  args?: string[]
}

const BuiltinLanguageServices: WorkbenchLanguageServiceDescriptor[] = [
  {
    id: 'typescript-javascript',
    label: 'TypeScript / JavaScript',
    installKind: 'builtin',
    runtime: 'typescript-language-service',
    extensions: ['cjs', 'cts', 'js', 'jsx', 'mjs', 'mts', 'ts', 'tsx'],
    languages: ['javascript', 'jsx', 'typescript', 'tsx'],
  },
  {
    id: 'web-html',
    label: 'HTML',
    installKind: 'builtin',
    runtime: 'html-language-service',
    extensions: ['htm', 'html'],
    languages: ['html'],
  },
  {
    id: 'web-css',
    label: 'CSS',
    installKind: 'builtin',
    runtime: 'css-language-service',
    extensions: ['css', 'less', 'sass', 'scss'],
    languages: ['css', 'less', 'sass', 'scss'],
  },
  {
    id: 'python',
    label: 'Python',
    installKind: 'builtin',
    runtime: 'python-language-server',
    packageName: 'pyright',
    command: 'pyright-langserver',
    args: ['--stdio'],
    extensions: ['py', 'pyi'],
    languages: ['python'],
  },
]

const PluginLanguageServices: WorkbenchLanguageServiceDescriptor[] = [
  {
    id: 'java',
    label: 'Java',
    installKind: 'plugin',
    runtime: 'lsp-server',
    packageName: '@velaros/workbench-language-java',
    command: 'java-language-server',
    extensions: ['java'],
    languages: ['java'],
  },
  {
    id: 'cpp',
    label: 'C/C++',
    installKind: 'plugin',
    runtime: 'lsp-server',
    packageName: '@velaros/workbench-language-cpp',
    command: 'clangd',
    extensions: ['c', 'cc', 'cpp', 'cxx', 'h', 'hh', 'hpp', 'hxx'],
    languages: ['c', 'cpp'],
  },
  {
    id: 'go',
    label: 'Go',
    installKind: 'plugin',
    runtime: 'lsp-server',
    packageName: '@velaros/workbench-language-go',
    command: 'gopls',
    extensions: ['go'],
    languages: ['go'],
  },
  {
    id: 'rust',
    label: 'Rust',
    installKind: 'plugin',
    runtime: 'lsp-server',
    packageName: '@velaros/workbench-language-rust',
    command: 'rust-analyzer',
    extensions: ['rs'],
    languages: ['rust'],
  },
]

function normalizeToken(token: string): string {
  return token.trim().toLowerCase()
}

function extensionFromPath(path: Nullable<string>): string {
  return path?.split('.').at(-1)?.toLowerCase() ?? ''
}

function matchesLanguageService(
  descriptor: WorkbenchLanguageServiceDescriptor,
  token: string
): boolean {
  const normalized = normalizeToken(token)
  return descriptor.extensions.includes(normalized) || descriptor.languages.includes(normalized)
}

export function getWorkbenchPathExtension(path: Nullable<string>): string {
  return extensionFromPath(path)
}

export function normalizeWorkbenchLanguage(language: string): string {
  return normalizeToken(language)
}

export function getBuiltinWorkbenchLanguageServices(): readonly WorkbenchLanguageServiceDescriptor[] {
  return BuiltinLanguageServices
}

export function getPluginWorkbenchLanguageServices(): readonly WorkbenchLanguageServiceDescriptor[] {
  return PluginLanguageServices
}

export function resolveBuiltinWorkbenchLanguageService(
  token: string
): Nullable<WorkbenchLanguageServiceDescriptor> {
  if (!token) {
    return null
  }

  return (<T,>(value: T) => (isPresent(value) ? value : null))(BuiltinLanguageServices.find((service) => matchesLanguageService(service, token)))
}

export function resolvePluginWorkbenchLanguageService(
  token: string
): Nullable<WorkbenchLanguageServiceDescriptor> {
  if (!token) {
    return null
  }

  return (<T,>(value: T) => (isPresent(value) ? value : null))(PluginLanguageServices.find((service) => matchesLanguageService(service, token)))
}
