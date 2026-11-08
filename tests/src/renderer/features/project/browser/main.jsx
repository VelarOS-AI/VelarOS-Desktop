import { useLayoutEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { EditorView } from '@codemirror/view'

import { CodeViewerCodePane } from '@/features/codeViewer/CodeViewerCodePane'
import { ProjectWorkspaceSetupPlaceholder } from '@/features/project/ProjectWorkspaceSetupPlaceholder'

const editing = { saved: [], created: [], current: null, createPending: null }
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
editing.openSetup = () =>
  root.render(
    <ProjectWorkspaceSetupPlaceholder
      onCreateFolder={(name) => {
        editing.created.push(name)
        editing.createPending = Promise.withResolvers()
        return editing.createPending.promise
      }}
      onOpenFolder={async () => {}}
      onOpenRecentProject={async () => {}}
    />
  )
