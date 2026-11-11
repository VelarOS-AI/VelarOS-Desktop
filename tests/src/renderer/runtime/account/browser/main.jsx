import { useState } from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'

import { CloudAccountProvider, useCloudAccount } from '@/runtime/account/CloudAccountContext'
import { CloudAccountPreviewSnapshot } from '@/runtime/account/cloudAccountModel'
import { ModelPricingProvider, useModelPricing } from '@/runtime/ModelPricingContext'

import { accountIpcProof } from './accountIpc'

const root = createRoot(document.getElementById('root'))
const operations = new Map()
let account
let generation = 0
let consumerRenders = 0

function Probe() {
  consumerRenders += 1
  account = useCloudAccount()
  const { catalog } = useModelPricing()
  const [renderCount, setRenderCount] = useState(0)
  return (
    <>
      <output id="account-state">{JSON.stringify(account.state)}</output>
      <output id="pricing">{catalog?.version ?? 'none'}</output>
      <button id="rerender" onClick={() => setRenderCount(renderCount + 1)}>
        {renderCount}
      </button>
    </>
  )
}

function mount(preview = false) {
  flushSync(() =>
    root.render(
      <MemoryRouter key={++generation} initialEntries={[preview ? '/?accountPreview=active' : '/']}>
        <CloudAccountProvider>
          <ModelPricingProvider>
            <Probe />
          </ModelPricingProvider>
        </CloudAccountProvider>
      </MemoryRouter>
    )
  )
}

function start(label, method) {
  const promise =
    method === 'signIn' ? account.signIn('new@example.com', 'password') : account[method]()
  const operation = { promise, status: 'pending' }
  operations.set(label, operation)
  void promise.then(
    (value) => {
      operation.status = 'fulfilled'
      operation.value = value
    },
    (error) => {
      operation.status = 'rejected'
      operation.code = error.code
    }
  )
}

Object.assign(window, {
  accountProof: {
    ...accountIpcProof,
    renders: () => consumerRenders,
    mount,
    unmount: () => flushSync(() => root.render(null)),
    start,
    operation: (label) => {
      const { promise: _promise, ...result } = operations.get(label)
      return result
    },
    samePromise: (first, second) =>
      operations.get(first).promise === operations.get(second).promise,
    makeSnapshot: (id) => ({
      ...CloudAccountPreviewSnapshot,
      account: { ...CloudAccountPreviewSnapshot.account, id, displayName: id },
    }),
  },
})
mount()
