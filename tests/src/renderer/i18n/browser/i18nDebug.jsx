import { createContext, useCallback, useLayoutEffect, useState } from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'

import { useConversationBlockHooks } from '@velaros-ai/ui/conversation'
import { useConversationI18n } from '@velaros-ai/ui/conversation/i18n'
import { useUiLocalization } from '@velaros-ai/ui/i18n/UiLocalizationProvider'

import { userFacingError } from '@shared/UserFacingError'
import { translateAppErrorMessage } from '@/i18n/core/errorMessage'
import { readMessageOrNull, translateMessage } from '@/i18n/core/i18n.shared'
import { useI18n } from '@/i18n/core/I18nContext'
import { I18nProvider, StaticI18nProvider } from '@/i18n/core/I18nProvider'
import { buildComposerMessage } from '@/utils/chat/chatComposer.utils'

const preferenceContext = createContext(null)
const preferenceControls = new Map()
const renderControls = new Map()
const localeControls = new Map()

const fixture = {
  preferenceContext,
  ready: false,
  updatePreferences(owner, patch) {
    flushSync(() => preferenceControls.get(owner)(patch))
  },
  refreshTree(owner) {
    flushSync(() => renderControls.get(owner)())
  },
  setLocale(owner, locale) {
    flushSync(() => {
      void localeControls.get(owner)(locale)
    })
  },
  async businessText() {
    const file = new File(['note contents'], 'memo.txt', { type: 'text/plain', lastModified: 42 })
    const submission = await buildComposerMessage('Read the note', [file], 'en-US', [], {
      resolveFilePath: () => '/workspace/memo.txt',
    })
    return {
      pureText: translateMessage('en-US', 'composer.attachmentsLabel'),
      lookup: readMessageOrNull('en-US', 'common.today'),
      error: translateAppErrorMessage(
        'en-US',
        userFacingError('STORAGE_READ_FAILED', 'Unreadable session', {
          key: 'errors.storage.payloadUnavailable',
        })
      ),
      serializedText: submission.serialized.textBlocks,
    }
  },
}
window.i18nDebugFixture = fixture

function Preferences({ owner, locale, children }) {
  const [preferences, setPreferences] = useState({
    locale,
    debugFeaturesEnabled: true,
    showTranslationKeys: false,
  })
  const update = useCallback((patch) => {
    setPreferences((current) => ({ ...current, ...patch }))
  }, [])
  const setLocale = useCallback(async (nextLocale) => {
    setPreferences((current) => ({ ...current, locale: nextLocale }))
  }, [])
  useLayoutEffect(() => {
    preferenceControls.set(owner, update)
    return () => {
      preferenceControls.delete(owner)
    }
  }, [owner, update])
  return (
    <preferenceContext.Provider value={{ ...preferences, setLocale }}>
      {children}
    </preferenceContext.Provider>
  )
}

function Probe({ owner }) {
  const i18n = useI18n()
  const ui = useUiLocalization()
  const conversation = useConversationI18n()
  const { executionDebug } = useConversationBlockHooks()
  const [, setRenderVersion] = useState(0)
  useLayoutEffect(() => {
    renderControls.set(owner, () => setRenderVersion((version) => version + 1))
    localeControls.set(owner, i18n.setLocale)
    return () => {
      renderControls.delete(owner)
      localeControls.delete(owner)
    }
  }, [i18n.setLocale, owner])
  return (
    <section data-tree={owner} data-execution-debug={!!executionDebug}>
      <p data-copy="desktop">{i18n.t('common.today')}</p>
      <p data-copy="primitive">{ui.today}</p>
      <p data-copy="parameter">{ui.hourOption('13')}</p>
      <p data-copy="conversation">{conversation.t('status.phaseExecuting')}</p>
    </section>
  )
}

const root = createRoot(document.getElementById('root'))
flushSync(() => {
  root.render(
    <>
      <Preferences owner="main" locale="en-US">
        <I18nProvider>
          <Probe owner="main" />
        </I18nProvider>
      </Preferences>
      <Preferences owner="independent" locale="zh-CN">
        <I18nProvider>
          <Probe owner="independent" />
        </I18nProvider>
      </Preferences>
      <StaticI18nProvider locale="zh-CN">
        <Probe owner="static" />
      </StaticI18nProvider>
    </>
  )
})
fixture.ready = true
