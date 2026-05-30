import { cpp } from '@codemirror/lang-cpp'
import { css } from '@codemirror/lang-css'
import { go } from '@codemirror/lang-go'
import { html } from '@codemirror/lang-html'
import { java } from '@codemirror/lang-java'
import { javascript } from '@codemirror/lang-javascript'
import { json } from '@codemirror/lang-json'
import { markdown } from '@codemirror/lang-markdown'
import { python } from '@codemirror/lang-python'
import { rust } from '@codemirror/lang-rust'
import type { Extension } from '@codemirror/state'

import {
  resolveDownloadableWorkbenchLanguagePlugin,
  type WorkbenchLanguagePluginDescriptor,
} from '@/features/workbench/models/editor/workbenchLanguagePluginModel'
import {
  getWorkbenchPathExtension,
  normalizeWorkbenchLanguage,
  resolveBuiltinWorkbenchLanguageService,
} from '@/features/workbench/models/editor/workbenchLanguageServiceModel'
export {
  getDownloadableWorkbenchLanguagePlugins,
  recommendWorkbenchLanguagePlugins,
  type WorkbenchLanguagePluginRecommendation,
} from '@/features/workbench/models/editor/workbenchLanguagePluginModel'

export type WorkbenchCodeMirrorLanguageSupportMode =
  | 'builtin'
  | 'plain-text'
  | 'plugin-required'
  | 'plugin-installed'

export interface WorkbenchCodeMirrorLanguageSupport {
  extension: Extension
  languageId: string
  mode: WorkbenchCodeMirrorLanguageSupportMode
  plugin: Nullable<WorkbenchLanguagePluginDescriptor>
}

const NoDownloadedLanguagePlugins = new Set<string>()
const TypeScriptTokens = new Set(['cts', 'mts', 'ts', 'tsx', 'typescript'])
const JsxTokens = new Set(['jsx', 'tsx'])
const CssTokens = new Set(['css', 'less', 'sass', 'scss'])
const HtmlTokens = new Set(['htm', 'html'])
const PythonTokens = new Set(['py', 'pyi', 'python'])

function createDownloadedLanguagePluginExtension(
  plugin: WorkbenchLanguagePluginDescriptor,
  _token: string
): Nullable<Extension> {
  switch (plugin.id) {
    case 'java': {
      return java()
    }
    case 'cpp': {
      return cpp()
    }
    case 'go': {
      return go()
    }
    case 'rust': {
      return rust()
    }
    default: {
      return null
    }
  }
}

function createBuiltinLanguageExtension(token: string): Nullable<Extension> {
  if (
    TypeScriptTokens.has(token) ||
    JsxTokens.has(token) ||
    token === 'javascript' ||
    token === 'jsx'
  ) {
    return javascript({
      jsx: JsxTokens.has(token),
      typescript: TypeScriptTokens.has(token),
    })
  }

  if (CssTokens.has(token)) {
    return css()
  }

  if (HtmlTokens.has(token)) {
    return html()
  }

  if (PythonTokens.has(token)) {
    return python()
  }

  return null
}

export function resolveWorkbenchCodeMirrorLanguage(
  path: Nullable<string>,
  language: string,
  downloadedPluginIds: ReadonlySet<string> = NoDownloadedLanguagePlugins
): WorkbenchCodeMirrorLanguageSupport {
  const extension = getWorkbenchPathExtension(path)
  const normalizedLanguage = normalizeWorkbenchLanguage(language)
  const token = extension || normalizedLanguage

  switch (token) {
    case 'json':
    case 'jsonc':
      return {
        extension: json(),
        languageId: 'json',
        mode: 'builtin',
        plugin: null,
      }
    case 'markdown':
    case 'md':
    case 'mdx':
      return {
        extension: markdown(),
        languageId: 'markdown',
        mode: 'builtin',
        plugin: null,
      }
    default: {
      const builtinService = resolveBuiltinWorkbenchLanguageService(token)
      const builtinExtension = builtinService ? createBuiltinLanguageExtension(token) : null
      if (builtinService && builtinExtension) {
        return {
          extension: builtinExtension,
          languageId: (token || builtinService.languages[0]) ?? 'text',
          mode: 'builtin',
          plugin: null,
        }
      }

      const plugin = resolveDownloadableWorkbenchLanguagePlugin(token)
      const downloadedExtension =
        plugin && downloadedPluginIds.has(plugin.id)
          ? createDownloadedLanguagePluginExtension(plugin, token)
          : null

      if (plugin && downloadedExtension) {
        return {
          extension: downloadedExtension,
          languageId: token || 'text',
          mode: 'plugin-installed',
          plugin,
        }
      }

      return {
        extension: [],
        languageId: token || 'text',
        mode: plugin ? 'plugin-required' : 'plain-text',
        plugin,
      }
    }
  }
}
