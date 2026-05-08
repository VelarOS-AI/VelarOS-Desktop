import type { Extension } from '@codemirror/state'
import { json } from '@codemirror/lang-json'
import { markdown } from '@codemirror/lang-markdown'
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

export type WorkbenchCodeMirrorLanguageSupportMode = 'builtin' | 'plain-text' | 'plugin-required'

export interface WorkbenchCodeMirrorLanguageSupport {
  extension: Extension
  languageId: string
  mode: WorkbenchCodeMirrorLanguageSupportMode
  plugin: WorkbenchLanguagePluginDescriptor | null
}

export function resolveWorkbenchCodeMirrorLanguage(
  path: string | null,
  language: string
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
      return {
        extension: [],
        languageId: token || 'text',
        mode: plugin ? 'plugin-required' : 'plain-text',
        plugin,
      }
    }
  }
}
