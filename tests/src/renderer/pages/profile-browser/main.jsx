// 用途：真实 Profile 事件经账号 Context 交付失败回执，记录页面提示与未处理拒绝。
import '@/errors'

import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'

import ProfilePage from '@/pages/ProfilePage'
import { CloudAccountProvider } from '@/runtime/account/CloudAccountContext'
import {
  CloudAccountPreviewRewards,
  CloudAccountPreviewSnapshot,
} from '@/runtime/account/cloudAccountModel'

import { accountIpcProof } from '../../runtime/account/browser/accountIpc'

const unhandled = []
window.addEventListener('unhandledrejection', (event) => unhandled.push(String(event.reason)))
window.profileProof = {
  ...accountIpcProof,
  unhandled,
  toasts: [],
  snapshotValue: CloudAccountPreviewSnapshot,
  rewardsValue: CloudAccountPreviewRewards,
}
createRoot(document.getElementById('root')).render(
  <MemoryRouter>
    <CloudAccountProvider>
      <ProfilePage />
    </CloudAccountProvider>
  </MemoryRouter>
)
