import type { Extension } from '@codemirror/state'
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
import {
  getWorkbenchPathExtension,
  normalizeWorkbenchLanguage,
  resolveDownloadableWorkbenchLanguagePlugin,
  type WorkbenchLanguagePluginDescriptor,
} from '@/features/workbench/models/editor/workbenchLanguagePluginModel'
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
  plugin: WorkbenchLanguagePluginDescriptor | null
}

const NoDownloadedLanguagePlugins = new Set<string>()
const TypeScriptTokens = new Set(['cts', 'mts', 'ts', 'tsx', 'typescript'])
const JsxTokens = new Set(['jsx', 'tsx'])
const CssTokens = new Set(['css', 'less', 'sass', 'scss'])

function createDownloadedLanguagePluginExtension(
  plugin: WorkbenchLanguagePluginDescriptor,
  token: string
): Extension | null {
  if (plugin.id === 'typescript-javascript') {
    return javascript({
      jsx: JsxTokens.has(token),
      typescript: TypeScriptTokens.has(token),
    })
  }

  if (plugin.id === 'web') {
    return CssTokens.has(token) ? css() : html()
  }

  if (plugin.id === 'python') {
    return python()
  }

  if (plugin.id === 'java') {
    return java()
  }

  if (plugin.id === 'cpp') {
    return cpp()
  }

  if (plugin.id === 'go') {
    return go()
  }

  if (plugin.id === 'rust') {
    return rust()
  }

  return null
}

export function resolveWorkbenchCodeMirrorLanguage(
  path: string | null,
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
