import { useLayoutEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { EditorView } from '@codemirror/view'

import { CodeViewerCodePane } from '@/features/codeViewer/CodeViewerCodePane'

const editing = { saved: [], current: null }
window.projectEditing = editing
const root = createRoot(document.getElementById('root'))

function Editor({ initialContent }) {
  const [content, setContent] = useState(initialContent)
  useLayoutEffect(() => {
    editing.current = { content, replace: setContent }
  })
  return (
    <div style={{ height: 240 }}>
      <CodeViewerCodePane
        content={content}
        path="example.txt"
        editable
        onChange={setContent}
        onSave={() => editing.saved.push(content)}
      />
    </div>
  )
}

editing.openEditor = (content) => root.render(<Editor initialContent={content} />)
editing.view = () => EditorView.findFromDOM(document.querySelector('.cm-editor'))
