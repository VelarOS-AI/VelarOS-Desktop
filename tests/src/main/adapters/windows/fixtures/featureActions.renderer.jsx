import { useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'

import { ChatFeatureActions } from '@/features/chat/surfaces/ChatFeatureActions'
import { I18nContext } from '@/i18n/core/I18nContext'
import { rendererIpc } from '@/ipc'

function Chat() {
  const transcript = useRef(null)
  const [draft, setDraft] = useState('one\n  \ntwo\nthree')
  return (
    <I18nContext.Provider value={{ locale: 'en-US' }}>
      <textarea value={draft} onChange={(event) => setDraft(event.target.value)} />
      <div ref={transcript}>
        <pre id="excerpt">{'red\n\nblue'}</pre>
      </div>
      <p id="outside">outside this conversation</p>
      <ChatFeatureActions
        sessionId="action-test"
        projectBound={false}
        draft={draft}
        transcript={transcript}
      />
    </I18nContext.Provider>
  )
}

window.selectParagraph = (id) => {
  const range = document.createRange()
  range.selectNodeContents(document.getElementById(id))
  const selection = document.getSelection()
  selection.removeAllRanges()
  selection.addRange(range)
}
window.invokeAction = rendererIpc.settings.invokeFeatureAction
createRoot(document.getElementById('root')).render(<Chat />)
