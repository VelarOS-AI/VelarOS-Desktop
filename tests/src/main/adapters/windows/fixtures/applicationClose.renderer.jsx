import { useEffect } from 'react'
import { createRoot } from 'react-dom/client'

import { useChatPersistence } from '../../../../../../src/renderer/src/hooks/chat/runtime/hooks/useChatPersistence'
import { chatStore } from '../../../../../../src/renderer/src/hooks/chat/runtime/models/chatStore'
import { createFolder, createSession } from '../../../../../../src/renderer/src/hooks/chat/state/session/chatSessionFactories'
import { prepareComposerFiles } from '../../../../../../src/renderer/src/hooks/chat/composer/composerPersistence'
import { I18nContext } from '../../../../../../src/renderer/src/i18n/core/I18nContext'

window.probeReports = []
window.probeMessage = { error: value => { window.probeReports.push(value); console.error('UNEXPECTED_PROBE_TOAST', value) } }
window.probeImageData = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jMhsAAAAASUVORK5CYII='
const session = createSession({ id: 'probe', folderId: 'folder' })
session.messages = [{
  id: 'original', role: 'user', conversationKind: 'turn-input', timestamp: 1,
  blocks: [{ type: 'text', text: 'original user text' }],
  serialized: {
    role: 'user', textBlocks: ['original user text'], toolCalls: [],
    imageAttachments: [{ id: 'image', kind: 'image', filename: 'clipboard.png', mediaType: 'image/png', size: 68, data: window.probeImageData }],
  },
}]
const folder = { ...createFolder({ id: 'folder' }), memberSessionIds: ['probe'] }
// 另一个草稿尚未读完附件，也不能阻止当前窗口关闭。
const pendingFile = new File(['pending'], 'pending.txt')
Object.defineProperty(pendingFile, 'arrayBuffer', { value: () => new Promise(() => {}) })
prepareComposerFiles('another-draft', [pendingFile])
chatStore.setState({
  chat: { sessions: [session], folders: [folder], activeSessionId: session.id },
  diskSessionHydrated: true,
})

function Probe() {
  useChatPersistence()
  useEffect(() => { window.probeReady = true }, [])
  return <button id="ready">Ready</button>
}

createRoot(document.getElementById('root'), {
  onUncaughtError: window.reportProbeError,
}).render(<I18nContext.Provider value={{ locale: 'en-US', t: key => key, setLocale: async () => undefined }}><Probe /></I18nContext.Provider>)
