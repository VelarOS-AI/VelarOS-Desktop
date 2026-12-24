import { basename, resolve } from 'node:path'

import { defineCheck } from '@velaros-ai/engineering/guard/plugin'
import { formatShortList } from '@velaros-ai/engineering/guard/plugin'

import {
  collectInterpolationParams,
  listLocaleFiles,
  readLocaleMessageDefinition,
  readSharedConversationCatalogs,
  resolveLocaleMessageLeaves,
  type SharedConversationCatalogExport,
} from './_locale'

/**
 * 通用规则：locale 文件之间的 key 集合和插值参数必须一致。
 *
 * options:
 *   - `messagesDir`: locale 文件目录（相对 rootDir 或绝对路径），必填。
 *   - `canonicalLocale`: 基准 locale baseName，缺省取 zh-CN，其次取首个发现的。
 *   - `namePattern`: 匹配 export 标识符的模式（如 `Messages$`），缺省 `/Messages$/`。
 */
const localeKeyParity = defineCheck({
  id: 'i18n/locale-key-parity',
  title: 'Locale Key Parity',
  description: '多语言 locale 文件的 key 集合和 {param} 插值参数必须保持一致。',
  verifies: [
    '每个 locale 文件都能定位到导出对象（按 namePattern）。',
    '非基准 locale 与基准 locale 之间无 missing/extra key。',
    '同一个 key 在不同 locale 之间的 {param} 集合一致。',
  ],
  tags: ['i18n'],
  defaultSeverity: 'error',
  run({ context, report }) {
    const messagesDirOption = context.options.messagesDir
    if (typeof messagesDirOption !== 'string' || messagesDirOption.length === 0) return
    const messagesDir = resolve(context.rootDir, messagesDirOption)

    const namePattern =
      context.options.namePattern instanceof RegExp ? context.options.namePattern : /Messages$/

    const localeFiles = listLocaleFiles(messagesDir)
    if (localeFiles.length === 0) return

    const localeMessages = new Map<string, Map<string, string>>()
    let sharedCatalogs:
      | ReadonlyMap<SharedConversationCatalogExport, ReadonlyMap<string, string>>
      | undefined
    for (const file of localeFiles) {
      try {
        const definition = readLocaleMessageDefinition(file, namePattern)
        let messages = new Map(definition.localLeaves)
        if (definition.sharedCatalogExport) {
          const catalogs = sharedCatalogs || readSharedConversationCatalogs(context.rootDir)
          sharedCatalogs = catalogs
          messages = resolveLocaleMessageLeaves(definition, catalogs)
        }
        localeMessages.set(basename(file).replace(/\.ts$/, ''), messages)
      } catch (error) {
        report.section('Locale parse errors').add({
          ruleId: 'parse-error',
          message: `${file}: ${error instanceof Error ? error.message : String(error)}`,
          file,
          fingerprintInput: `${file}::parse-error`,
        })
      }
    }

    const canonical =
      typeof context.options.canonicalLocale === 'string'
        ? context.options.canonicalLocale
        : localeMessages.has('zh-CN')
          ? 'zh-CN'
          : localeMessages.keys().next().value
    if (!canonical) return
    const canonicalMessages = localeMessages.get(canonical)
    if (!canonicalMessages) return

    const keySection = report.section('Locale key parity')
    const paramSection = report.section('Locale interpolation parity')

    for (const [locale, messages] of localeMessages) {
      if (locale === canonical) continue
      const missingKeys = [...canonicalMessages.keys()].filter((key) => !messages.has(key))
      const extraKeys = [...messages.keys()].filter((key) => !canonicalMessages.has(key))

      if (missingKeys.length > 0) {
        keySection.add({
          ruleId: 'missing-keys',
          message: `${locale}: missing keys compared with ${canonical}:${formatShortList(missingKeys)}`,
          fingerprintInput: `${locale}::missing::${missingKeys.join(',')}`,
        })
      }
      if (extraKeys.length > 0) {
        keySection.add({
          ruleId: 'extra-keys',
          message: `${locale}: extra keys compared with ${canonical}:${formatShortList(extraKeys)}`,
          fingerprintInput: `${locale}::extra::${extraKeys.join(',')}`,
        })
      }

      for (const [key, canonicalMessage] of canonicalMessages) {
        const message = messages.get(key)
        if (typeof message !== 'string') continue
        const canonicalParams = collectInterpolationParams(canonicalMessage).join(',')
        const params = collectInterpolationParams(message).join(',')
        if (canonicalParams !== params) {
          paramSection.add({
            ruleId: 'interpolation-mismatch',
            message: `${locale}.${key}: interpolation params differ from ${canonical}. Expected {${canonicalParams}}, got {${params}}.`,
            fingerprintInput: `${locale}::${key}`,
          })
        }
      }
    }
  },
})

export { localeKeyParity }
