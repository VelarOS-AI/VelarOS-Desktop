import { readdirSync } from 'node:fs'
import { basename, resolve } from 'node:path'

import { formatShortList } from './architectureFileUtils.mjs'
import { RENDERER_I18N_MESSAGES_DIR } from './architecturePaths.mjs'
import { collectInterpolationParams, readLocaleMessageLeaves } from './architectureTsUtils.mjs'

function checkRendererI18nParity(_context, report) {
  const i18nSection = report.section('Renderer i18n parity')
  const i18nMessageFiles = readdirSync(RENDERER_I18N_MESSAGES_DIR)
    .filter((fileName) => fileName.endsWith('.ts') && fileName !== 'index.ts')
    .map((fileName) => resolve(RENDERER_I18N_MESSAGES_DIR, fileName))
    .sort()
  const localeMessageLeaves = new Map(
    i18nMessageFiles.map((filePath) => [
      basename(filePath).replace(/\.ts$/, ''),
      readLocaleMessageLeaves(filePath),
    ])
  )
  const canonicalLocale = localeMessageLeaves.has('zh-CN')
    ? 'zh-CN'
    : localeMessageLeaves.keys().next().value
  const canonicalMessages = localeMessageLeaves.get(canonicalLocale)

  if (!canonicalMessages) {
    i18nSection.add('No locale messages found in renderer i18n messages directory.')
    return
  }

  for (const [locale, messages] of localeMessageLeaves) {
    if (locale === canonicalLocale) continue

    const missingKeys = [...canonicalMessages.keys()].filter((key) => !messages.has(key))
    const extraKeys = [...messages.keys()].filter((key) => !canonicalMessages.has(key))

    if (missingKeys.length) {
      i18nSection.add(
        `${locale}: missing keys compared with ${canonicalLocale}:${formatShortList(missingKeys)}`
      )
    }

    if (extraKeys.length) {
      i18nSection.add(
        `${locale}: extra keys compared with ${canonicalLocale}:${formatShortList(extraKeys)}`
      )
    }

    for (const [key, canonicalMessage] of canonicalMessages) {
      const message = messages.get(key)
      if (typeof message !== 'string') continue

      const canonicalParams = collectInterpolationParams(canonicalMessage).join(',')
      const params = collectInterpolationParams(message).join(',')
      if (canonicalParams !== params) {
        i18nSection.add(
          `${locale}.${key}: interpolation params must match ${canonicalLocale}. ` +
            `Expected {${canonicalParams}}, got {${params}}.`
        )
      }
    }
  }
}

export { checkRendererI18nParity }
