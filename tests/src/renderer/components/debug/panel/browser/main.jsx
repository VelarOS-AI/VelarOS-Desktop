// 用途：挂载真实调试面板和标签，观察原生指针捕获、回执和卸载后的交互。
import { StrictMode, useState } from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'

import { DebugPanelShell } from '@/components/debug/panel/DebugPanelShell'
import { DebugPanelTabBar } from '@/components/debug/panel/DebugPanelTabBar'

let root
let controller
let lastPointerId
let widthChanges = []
let tabChanges = []
let resetCount = 0
let outsideClicks = 0
document.addEventListener(
  'pointerdown',
  (event) => {
    lastPointerId = event.pointerId
  },
  true
)
document.getElementById('outside').addEventListener('click', () => {
  outsideClicks++
})

const tabs = ['turns', 'ipc', 'console', 'evaluation'].map((id) => ({
  id,
  label: `${id} diagnostic section`,
}))

function App() {
  const [open, setOpen] = useState(true)
  const [width, setWidth] = useState(360)
  const [active, setActive] = useState('turns')
  controller = { setOpen }
  return (
    <>
      <div data-panel>
        <DebugPanelShell
          open={open}
          panelWidthPx={width}
          onPanelWidthChange={(value) => {
            widthChanges.push(value)
            setWidth(value)
          }}
          onPanelWidthReset={() => {
            resetCount++
            setWidth(360)
          }}
          showCloseButton={false}
        >
          Panel content
        </DebugPanelShell>
      </div>
      <div data-tabs>
        <DebugPanelTabBar
          tabs={tabs}
          activeTab={active}
          onTabChange={(value) => {
            tabChanges.push(value)
            setActive(value)
          }}
        />
      </div>
    </>
  )
}

window.debugDragProof = {
  mount() {
    root ??= createRoot(document.getElementById('root'))
    flushSync(() => root.render(null))
    widthChanges = []
    tabChanges = []
    resetCount = 0
    outsideClicks = 0
    flushSync(() =>
      root.render(
        <StrictMode>
          <App />
        </StrictMode>
      )
    )
  },
  setOpen(value) {
    flushSync(() => controller.setOpen(value))
  },
  unmount() {
    flushSync(() => root?.unmount())
    root = null
    controller = null
  },
  snapshot() {
    return {
      widthChanges: [...widthChanges],
      tabChanges: [...tabChanges],
      resetCount,
      outsideClicks,
      lastPointerId,
    }
  },
}
