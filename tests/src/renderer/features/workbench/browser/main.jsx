// 用途：使用真实文件舞台和图片预览，替换本机文件、监听和外部打开端口。
import { createRoot } from 'react-dom/client'

import { Result } from '@velaros-ai/velaros/core/result'

import { ProjectFileStage } from '@/features/workbench/ProjectFileStage'

import '@/styles/index.css'

const files = ['data.json', 'diagram.SVG', 'image.png', 'invalid.png']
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

createRoot(document.getElementById('root')).render(
  <ProjectFileStage
    projectRoots={[]}
    embeddedChrome={{ filePanelWidth: 180, isFilePanelInline: true, isFilePanelOpen: true }}
    onRequestedFilesConsumed={() => {}}
    requestedFiles={[]}
    sessionId="file-stage-test"
    workspaceRootPath="/workspace"
  />
)
