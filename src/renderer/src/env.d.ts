/// <reference types="vite/client" />

import type { CloudAccountBridge } from './runtime/account/cloudAccountModel'

declare global {
  interface Window {
    /** 预览和测试宿主可以注入账户桥。 */
    readonly velarosCloudAccount?: CloudAccountBridge
  }
}
