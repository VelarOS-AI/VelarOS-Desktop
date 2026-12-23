// 用途：在真实归档页上验证多选、部分失败重试及行级操作。
import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { I18nContext } from '@/i18n/core/I18nContext'
import { translateMessage } from '@/i18n/core/i18n.shared'
import ArchivePage from '@/pages/ArchivePage'
import '@/styles/index.css'

const titles = [
  '桌面端导航与页面布局',
  '消息列表滚动测试',
  '工具安装记录',
  '任务执行日志整理',
  '版本发布检查清单',
  '工作区文件预览',
]
const member = { id: 'member', title: '布局草稿' }
const folder = { folderId: 'folder', title: '设计讨论', members: [member] }
const proof = { calls: [], errors: [], failOnce: '', list: null }
window.archiveProof = proof
function Fixture() {
  const [sessions, setSessions] = useState(titles.map((title, i) => ({ id: `s${i}`, title })))
  const [folders, setFolders] = useState([folder])
  const act = (name, id) => {
    proof.calls.push([name, id])
    if (proof.failOnce === id) {
      proof.failOnce = ''
      throw new Error('fixture failure')
    }
    if (id === folder.folderId) setFolders([])
    else if (id === member.id) setFolders([{ ...folder, members: [] }])
    else setSessions((current) => current.filter((s) => s.id !== id))
    return Promise.resolve()
  }
  proof.list = {
    archivedSessions: sessions,
    archivedFolderGroups: folders,
    pendingOperationIds: new Set(),
    deleteSession: (id) => act('deleteFolder', id),
    deleteWorkspace: (id) => act('deleteSession', id),
    unarchiveSession: (id) => act('restoreFolder', id),
    unarchiveWorkspace: (id) => act('restoreSession', id),
    unarchiveWorkspaceOnlyFromArchivedFolder: (id) => act('restoreMember', id),
  }
  return (
    <I18nContext.Provider
      value={{ locale: 'zh-CN', t: (key, params) => translateMessage('zh-CN', key, params) }}
    >
      <ArchivePage />
    </I18nContext.Provider>
  )
}
createRoot(document.getElementById('root')).render(<Fixture />)
