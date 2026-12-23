// 用途：使用真实会话文件舞台、图片和文档预览，替换本机文件、监听和外部打开端口。
import { lazy, Suspense, useState } from 'react'
import { createRoot } from 'react-dom/client'

import { Result } from '@velaros-ai/velaros/core/result'

import { useChatPreviewFocus } from '@/features/chat/surfaces/useChatPreviewFocus'
import { useLayout } from '@/hooks/app/navigation/useLayout'
import { ProjectFileStage } from '@/features/workbench/ProjectFileStage'

import { useWorkbenchStageLayout } from '@/features/workbench/useWorkbenchStageLayout'
import { WorkbenchStage } from '@/features/workbench/WorkbenchStage'

import { useWorkbenchSidePanel } from '@/features/workbench/workbenchSidePanel'

import '@/styles/index.css'

const SourceLinks = lazy(() => import('./SourceLinks'))

const files = [
  'data.json',
  'diagram.SVG',
  'image.png',
  'invalid.png',
  'App.jsx',
  'App.tsx',
  'main.py',
]
const svg =
  '<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="2400"><rect width="1200" height="2400" fill="red"/></svg>'
const png = Uint8Array.fromBase64(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jMhsAAAAASUVORK5CYII='
)
const opened = []
let savedContent = '{}'

window.fileStageIpc = {
  project: {
    listProjectDirectory: async () =>
      Result.ok({ entries: files.map((path) => ({ name: path, path, type: 'file' })) }),
    getProjectGitStatus: async () => Result.ok({ entries: [] }),
    onProjectFilesChanged: () => () => {},
    setProjectFileWatch: async () => Result.ok(null),
    readProjectFile: async ({ path }) =>
      Result.ok({ path, content: savedContent, truncated: false, revision: 'current' }),
    writeProjectFile: async ({ content }) => {
      savedContent = content
      return Result.ok({ content, revision: 'saved' })
    },
  },
  chat: {
    readLocalAttachmentFile: async ({ path }) => {
      if (path.endsWith('.docx')) {
        const data = Uint8Array.fromBase64(window.fileStageProof.docx)
        return Result.ok({ path, data, size: data.length, mediaType: 'application/octet-stream' })
      }
      const data = path.endsWith('image.png')
        ? png
        : new TextEncoder().encode(path.endsWith('diagram.SVG') ? svg : 'broken image')
      return Result.ok({ path, size: data.length, data, mediaType: 'application/octet-stream' })
    },
  },
  system: {
    openPath: async (_sessionId, path) => {
      opened.push(path)
      return Result.ok(null)
    },
  },
}
window.fileStageProof = { opened, savedContent: () => savedContent }

function FileStageFixture() {
  const [tabHost, setTabHost] = useState(null)
  const layout = useWorkbenchStageLayout({
    open: true,
    hasStage: true,
    expanded: true,
    debugOpen: false,
  })
  return (
    <WorkbenchStage
      open
      hasStage
      expanded
      layout={layout}
      panelLabel="Files"
      closeLabel="Hide files"
      expandLabel="Restore"
      resizeLabel="Resize"
      onExpand={() => {}}
      onClose={() => {}}
      rail={null}
      tabHostRef={setTabHost}
    >
      <ProjectFileStage
        tabHost={tabHost}
        projectRoots={[]}
        embeddedChrome={{ filePanelWidth: 180, isFilePanelInline: true, isFilePanelOpen: true }}
        onRequestedFilesConsumed={() => {}}
        requestedFiles={[]}
        sessionId="file-stage-test"
        workspaceRootPath="/workspace"
      />
    </WorkbenchStage>
  )
}

function PreviewFocusFixture() {
  const [rail, setRail] = useState(null)
  const [open, setOpen] = useState(false)
  const [session, setSession] = useState('first')
  const layout = useLayout(open)
  useChatPreviewFocus(rail, open, session)
  return (
    <div data-collapsed={layout.sidebarCollapsed}>
      <div ref={setRail}>
        <div data-chat-input-root="">
          <textarea aria-label="Draft" rows={3} defaultValue={'Draft line\n'.repeat(20)} />
        </div>
        <a
          href="#notes"
          onClick={(event) => {
            event.preventDefault()
            setOpen(true)
          }}
        >
          Notes
        </a>
      </div>
      {open && <button onClick={() => setOpen(false)}>Close</button>}
      <button
        onClick={() => {
          setSession('next')
          setOpen(false)
        }}
      >
        Next
      </button>
    </div>
  )
}

const Workspace = lazy(async () => ({
  default: (await import('@/features/chat/surfaces/ChatWorkspaceStageChrome'))
    .ChatWorkspaceStageChrome,
}))

function SessionFixture({ sources }) {
  const [session, setSession] = useState('A')
  const panel = useWorkbenchSidePanel(session)
  return (
    <Workspace
      key={session}
      sessionId={session}
      sidePanel={panel}
      projectRoot="/workspace"
      projectRoots={[{ path: '/workspace', exists: true }]}
      workerThreads={[]}
    >
      {({ onOpenProjectPath }) =>
        sources ? (
          <SourceLinks onOpenProjectPath={onOpenProjectPath} />
        ) : (
          <div>
            <button onClick={() => setSession(session === 'A' ? 'B' : 'A')}>Switch</button>
            {[
              '/workspace/data.json',
              '/workspace/saved.txt',
              '/local/test.docx',
              '/local/image.png',
            ].map((path) => (
              <button key={path} onClick={() => onOpenProjectPath(path)}>
                {path}
              </button>
            ))}
          </div>
        )
      }
    </Workspace>
  )
}

createRoot(document.getElementById('root')).render(
  <Suspense>
    {location.search === '?focus' ? (
      <PreviewFocusFixture />
    ) : location.search === '?sessions' || location.search === '?sources' ? (
      <SessionFixture sources={location.search === '?sources'} />
    ) : (
      <FileStageFixture />
    )}
  </Suspense>
)
