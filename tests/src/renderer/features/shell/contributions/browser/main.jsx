// 用途：实际贡献渲染、侧栏投影和 UI 错误边界一起运行，只替换宿主自愈端口。
import { RenderErrorBoundary } from '@velaros-ai/ui'
import { useState } from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'

import { defineShellSidePanelContribution } from '@/features/shell/contributions/shellContributionRegistry'
import { ShellContributionContent } from '@/features/shell/contributions/ShellContributionSurfaces'
import { projectShellSidePanelsToAuxiliaryTabs } from '@/features/shell/contributions/shellSidePanelProjection'

const caught = []
const unhandled = []
let root
let dock
let sidePanel
window.addEventListener('unhandledrejection', (event) => unhandled.push(String(event.reason)))

function HealthyCounter() {
  const [count, setCount] = useState(0)
  return <button onClick={() => setCount((value) => value + 1)}>Healthy {count}</button>
}

function ThrowingChild() {
  throw new Error('child render failed')
}

const healthy = {
  id: 'healthy',
  axis: 'dock',
  order: 0,
  when: null,
  render: () => <HealthyCounter />,
}
const childFailure = {
  id: 'child-failure',
  axis: 'dock',
  order: 0,
  when: null,
  render: () => <ThrowingChild />,
}
const context = { activePanelId: null, onSelect() {}, onClose() {} }

function render() {
  const tabs = projectShellSidePanelsToAuxiliaryTabs([sidePanel], context)
  flushSync(() =>
    root.render(
      <RenderErrorBoundary scope="outer" fallback={() => <p id="outer-failure">Outer failed</p>}>
        <ShellContributionContent contribution={healthy} />
        <div id="dock">
          <ShellContributionContent contribution={dock} />
        </div>
        <div id="side-panel">{tabs[0].content}</div>
        <ShellContributionContent contribution={childFailure} />
      </RenderErrorBoundary>
    )
  )
}

window.shellContributionProof = {
  caught(error) {
    caught.push(error.message)
  },
  mount() {
    root = createRoot(document.getElementById('root'))
    dock = {
      id: 'dock',
      axis: 'dock',
      order: 0,
      when: null,
      render() {
        throw new Error('dock callback failed')
      },
    }
    sidePanel = defineShellSidePanelContribution({
      id: 'side',
      title: 'Side',
      render() {
        throw new Error('side callback failed')
      },
    })
    render()
  },
  rerender: render,
  replaceBroken() {
    dock = {
      id: 'dock',
      axis: 'dock',
      order: 0,
      when: null,
      render: () => <p>Recovered dock</p>,
    }
    sidePanel = defineShellSidePanelContribution({
      id: 'side',
      title: 'Side',
      render: () => 'Recovered side',
    })
    render()
  },
  snapshot() {
    return { caught: [...caught], unhandled: [...unhandled] }
  },
  unmount() {
    flushSync(() => root.unmount())
  },
}
