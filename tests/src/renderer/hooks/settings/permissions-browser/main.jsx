// 用途：真实权限 hook、请求代次与 I18n Provider，只控制权限 IPC 和外围配置/通知端口。
import { useLayoutEffect } from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'

import { AppError } from '@velaros-ai/velaros/core/error'
import { Result } from '@velaros-ai/velaros/core/result'

import { usePermissionSettings } from '@/hooks/settings/usePermissionSettings'
import { I18nContext } from '@/i18n/core/I18nContext'
import { translateMessage } from '@/i18n/core/i18n.shared'

const requests = []
const notices = []
const listeners = new Set()
const unhandled = []
let root
let current

window.addEventListener('unhandledrejection', (event) => unhandled.push(String(event.reason)))

function Probe() {
  const model = usePermissionSettings()
  useLayoutEffect(() => {
    current = model
  })
  return <output>{JSON.stringify(model.items.map(({ id, granted }) => ({ id, granted })))}</output>
}

window.permissionOwnershipProof = {
  message: { error: (notice) => notices.push(notice) },
  request() {
    return new Promise((resolve) => requests.push({ resolve, settled: false }))
  },
  subscribe(listener) {
    listeners.add(listener)
    return () => listeners.delete(listener)
  },
  mount() {
    root = createRoot(document.getElementById('root'))
    flushSync(() =>
      root.render(
        <I18nContext.Provider
          value={{
            locale: 'en-US',
            setLocale: async () => {},
            t: (key, params) => translateMessage('en-US', key, params),
          }}
        >
          <Probe />
        </I18nContext.Provider>
      )
    )
  },
  changed() {
    for (const listener of listeners) listener()
  },
  complete(index, response) {
    const result = response.failure
      ? Result.fail(new AppError('UNAVAILABLE', response.failure))
      : Result.ok([
          {
            id: 'screen-recording',
            status: response.status,
            canRequest: true,
            plugins: ['Computer Use'],
          },
        ])
    requests[index].settled = true
    requests[index].resolve(structuredClone(result))
  },
  snapshot() {
    return {
      requests: requests.map(({ settled }) => ({ settled })),
      items:
        current?.items
          .filter(({ id }) => id !== 'notification')
          .map(({ id, granted }) => ({ id, granted })) ?? [],
      notices: [...notices],
      subscriptions: listeners.size,
      unhandled: [...unhandled],
    }
  },
  unmount() {
    flushSync(() => root.unmount())
  },
}
