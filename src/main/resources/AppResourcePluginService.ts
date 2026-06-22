import { join, normalize, sep } from 'node:path'

import {
  type CloakBrowserRuntimeProvider,
  cloakBrowserRuntimeResolver,
  type CloakBrowserRuntimeSpec,
} from '@velaros/browser-runtime'
import type {
  AppResourcePluginCatalog,
  AppResourcePluginInstallSource,
  AppResourcePluginRecord,
} from '@velaros/core/types'
import { markItDownBinaryResolver, type MarkItDownLaunchSpec } from '@velaros/office-tools'

import {
  codeGraphBinaryResolver,
  type CodeGraphLaunchSpec,
} from '../codeIntelligence/codegraph/CodeGraphBinaryResolver'

interface AppResourceResolver<T> {
  resolve(): Nullable<T>
}

interface AppResourcePluginServiceDependencies {
  codeGraphResolver?: AppResourceResolver<CodeGraphLaunchSpec>
  markItDownResolver?: AppResourceResolver<MarkItDownLaunchSpec>
  cloakBrowserResolver?: CloakBrowserRuntimeProvider
  now?: () => number
}

class AppResourcePluginService {
  private readonly codeGraphResolver: AppResourceResolver<CodeGraphLaunchSpec>
  private readonly markItDownResolver: AppResourceResolver<MarkItDownLaunchSpec>
  private readonly cloakBrowserResolver: AppResourceResolver<CloakBrowserRuntimeSpec>
  private readonly now: () => number

  constructor(dependencies: AppResourcePluginServiceDependencies = {}) {
    this.codeGraphResolver = dependencies.codeGraphResolver ?? codeGraphBinaryResolver
    this.markItDownResolver = dependencies.markItDownResolver ?? markItDownBinaryResolver
    this.cloakBrowserResolver = dependencies.cloakBrowserResolver ?? cloakBrowserRuntimeResolver
    this.now = dependencies.now ?? Date.now
  }

  public listCatalog(): AppResourcePluginCatalog {
    return {
      generatedAt: this.now(),
      plugins: [
        this.describeCodeGraph(this.codeGraphResolver.resolve()),
        this.describeMarkItDown(this.markItDownResolver.resolve()),
        this.describeCloakBrowser(this.cloakBrowserResolver.resolve()),
      ],
    }
  }

  private describeCodeGraph(spec: Nullable<CodeGraphLaunchSpec>): AppResourcePluginRecord {
    return spec ? describeAvailableCodeGraph(spec) : describeMissingCodeGraph()
  }

  private describeMarkItDown(spec: Nullable<MarkItDownLaunchSpec>): AppResourcePluginRecord {
    return spec ? describeAvailableMarkItDown(spec) : describeMissingMarkItDown()
  }

  private describeCloakBrowser(spec: Nullable<CloakBrowserRuntimeSpec>): AppResourcePluginRecord {
    return spec ? describeAvailableCloakBrowser(spec) : describeMissingCloakBrowser()
  }
}

function describeAvailableCodeGraph(spec: CodeGraphLaunchSpec): AppResourcePluginRecord {
  return {
    id: 'codegraph',
    category: 'code-intelligence',
    status: 'available',
    installed: true,
    installSource: detectInstallSource(spec.packageRoot),
    canInstall: false,
    fallbackAvailable: true,
    fallbackReason: 'built-in-language-services',
    runtime: {
      packageRoot: spec.packageRoot,
      command: spec.command,
      version: spec.version,
    },
    capabilities: [
      { id: 'workbench-code-graph', status: 'available' },
      { id: 'code-intelligence-tool', status: 'available' },
      { id: 'language-service-fallback', status: 'fallback' },
    ],
  }
}

function describeMissingCodeGraph(): AppResourcePluginRecord {
  return {
    id: 'codegraph',
    category: 'code-intelligence',
    status: 'fallback',
    installed: false,
    installSource: 'not-installed',
    canInstall: false,
    fallbackAvailable: true,
    fallbackReason: 'built-in-language-services',
    missingReason: 'codegraph-resource-missing',
    capabilities: [
      {
        id: 'workbench-code-graph',
        status: 'disabled',
        reason: 'codegraph-resource-missing',
      },
      {
        id: 'code-intelligence-tool',
        status: 'disabled',
        reason: 'codegraph-resource-missing',
      },
      { id: 'language-service-fallback', status: 'fallback' },
    ],
  }
}

function describeAvailableMarkItDown(spec: MarkItDownLaunchSpec): AppResourcePluginRecord {
  return {
    id: 'markitdown',
    category: 'document',
    status: 'available',
    installed: true,
    installSource: detectInstallSource(spec.packageRoot),
    canInstall: false,
    fallbackAvailable: false,
    runtime: {
      packageRoot: spec.packageRoot,
      command: spec.command,
      version: spec.version,
    },
    capabilities: [{ id: 'convert-document-to-markdown', status: 'available' }],
  }
}

function describeMissingMarkItDown(): AppResourcePluginRecord {
  return {
    id: 'markitdown',
    category: 'document',
    status: 'missing',
    installed: false,
    installSource: 'not-installed',
    canInstall: false,
    fallbackAvailable: false,
    missingReason: 'markitdown-resource-missing',
    capabilities: [
      {
        id: 'convert-document-to-markdown',
        status: 'disabled',
        reason: 'markitdown-resource-missing',
      },
    ],
  }
}

function describeAvailableCloakBrowser(spec: CloakBrowserRuntimeSpec): AppResourcePluginRecord {
  return {
    id: 'cloakbrowser',
    category: 'browser',
    status: 'available',
    installed: true,
    installSource: detectInstallSource(spec.packageRoot),
    canInstall: false,
    fallbackAvailable: true,
    fallbackReason: 'foreground-webview-browser',
    runtime: {
      packageRoot: spec.packageRoot,
      moduleEntry: spec.moduleEntry,
      version: spec.version,
    },
    capabilities: [
      { id: 'background-browser-delegate', status: 'available' },
      { id: 'foreground-webview-browser', status: 'fallback' },
    ],
  }
}

function describeMissingCloakBrowser(): AppResourcePluginRecord {
  return {
    id: 'cloakbrowser',
    category: 'browser',
    status: 'fallback',
    installed: false,
    installSource: 'not-installed',
    canInstall: false,
    fallbackAvailable: true,
    fallbackReason: 'foreground-webview-browser',
    missingReason: 'cloakbrowser-resource-missing',
    capabilities: [
      {
        id: 'background-browser-delegate',
        status: 'disabled',
        reason: 'cloakbrowser-resource-missing',
      },
      { id: 'foreground-webview-browser', status: 'fallback' },
    ],
  }
}

function detectInstallSource(packageRoot: string): AppResourcePluginInstallSource {
  const normalized = normalize(packageRoot)
  const resourceMarkers = [
    join('out', 'resources'),
    `${sep}Resources${sep}`,
    `${sep}resources${sep}`,
    `${sep}app.asar.unpacked${sep}`,
  ]

  if (resourceMarkers.some((marker) => normalized.includes(marker))) return 'app-resource'

  return 'node-package'
}

export { AppResourcePluginService, type AppResourcePluginServiceDependencies }
