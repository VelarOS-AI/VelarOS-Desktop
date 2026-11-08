// 用途：真实用户脚本面板及 controller，仅控制 Main 管理回执与原生确认窗口。
import { startTransition, StrictMode, Suspense, useLayoutEffect } from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'

import { AppError } from '@velaros-ai/velaros/core/error'
import { Result } from '@velaros-ai/velaros/core/result'

import { BrowserUserScriptsPanel } from '@/features/browser/panels/BrowserUserScriptsPanel'
import { useBrowserUserScriptsPanel } from '@/features/browser/hooks/useBrowserUserScriptsPanel'

const requests = []
const confirmations = []
const operations = new Map()
const captured = new Map()
const suspendedRenders = []
const suspension = new Promise(() => {})
let root
let props
let committedProps
let controller
let confirmed = true
window.confirm = (message) => {
  confirmations.push(message)
  return confirmed
}

function Controller({ sessionId, currentUrl }) {
  const value = useBrowserUserScriptsPanel({ sessionId, currentUrl })
  useLayoutEffect(() => {
    controller = value
  }, [value])
  return <output>{JSON.stringify(value.overview)}</output>
}
function ScopeSuspender({ suspend, currentUrl }) {
  if (suspend) {
    suspendedRenders.push(currentUrl)
    throw suspension
  }
  return null
}
function Scene(value) {
  useLayoutEffect(() => {
    committedProps = value
  }, [value])
  return (
    <>
      {value.mode === 'controller' ? (
        <Controller {...value} />
      ) : (
        <BrowserUserScriptsPanel {...value} />
      )}
      <ScopeSuspender {...value} />
    </>
  )
}
function view() {
  const content = (
    <Suspense fallback={<p>Suspended user scripts</p>}>
      <Scene {...props} />
    </Suspense>
  )
  return props.strict ? <StrictMode>{content}</StrictMode> : content
}

const proof = {
  mount(options = {}) {
    root ??= createRoot(document.getElementById('root'))
    flushSync(() => root.render(null))
    props = {
      sessionId: 'session',
      currentUrl: 'https://a.example.test/one',
      mode: 'panel',
      strict: false,
      suspend: false,
      ...options,
    }
    flushSync(() => root.render(view()))
  },
  render(patch) {
    props = { ...props, ...patch }
    flushSync(() => root.render(view()))
  },
  transition(patch) {
    props = { ...props, ...patch }
    startTransition(() => root.render(view()))
  },
  capture(label) {
    captured.set(label, controller)
  },
  call({ label, method, args = [], from }) {
    operations.set(label, { status: 'pending' })
    const target = from ? captured.get(from) : controller
    void Promise.resolve()
      .then(() => target[method](...args))
      .then(
        (value) => operations.set(label, { status: 'fulfilled', value }),
        (error) =>
          operations.set(label, { status: 'rejected', code: error.code, message: error.message })
      )
  },
  unmount() {
    flushSync(() => root.unmount())
    root = null
  },
  confirm(value) {
    confirmed = value
  },
  request(sessionId, input) {
    return new Promise((resolve, reject) =>
      requests.push({
        sessionId,
        input,
        pageUrl: committedProps.currentUrl,
        resolve,
        reject,
        settled: false,
      })
    )
  },
  complete(index, { data, failure, reject }) {
    const request = requests[index]
    request.settled = true
    if (reject) request.reject(new Error(reject))
    else if (failure) request.resolve(Result.fail(new AppError('IO', failure)))
    else {
      if (!data) throw new Error('The boundary requires an explicit Main result')
      request.resolve(Result.ok(data))
    }
  },
  snapshot() {
    return {
      requests: requests.map(({ sessionId, input, pageUrl, settled }) => ({
        sessionId,
        input,
        pageUrl,
        settled,
      })),
      confirmations,
      suspendedRenders,
      operations: Object.fromEntries(operations),
      controller: controller
        ? {
            overview: controller.overview,
            isLoading: controller.isLoading,
            error: controller.error,
          }
        : null,
    }
  },
}
window.userScriptProof = proof
