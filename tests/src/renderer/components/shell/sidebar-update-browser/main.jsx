// 用可控的 IPC 回执区分按下按钮、主进程接管与安装器异步失败。
import { createRoot } from 'react-dom/client'
import { SidebarAccountMenu } from '@/components/shell/sidebar/SidebarAccountMenu'

let revision = 1
window.updateProof = {
  calls: 0,
  notices: [],
  app: {
    getUpdateState: async () => ({
      ok: true,
      data: { revision, phase: 'downloaded', targetVersion: '2.0.0' },
    }),
    onUpdateStateChanged(listener) {
      window.updateProof.publish = (phase) =>
        listener({ revision: ++revision, phase, targetVersion: '2.0.0' })
      return () => {}
    },
    restartToUpdate() {
      window.updateProof.calls++
      return new Promise((resolve, reject) => {
        window.updateProof.fail = () => reject(Error('handoff unavailable'))
        window.updateProof.accept = () => resolve({ ok: true })
      })
    },
  },
}
createRoot(document.getElementById('root')).render(
  <SidebarAccountMenu collapsed={false} activePageId="chat" onNavigate={() => {}} />
)
