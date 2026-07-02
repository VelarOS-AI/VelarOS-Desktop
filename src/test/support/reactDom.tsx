/**
 * 组件渲染测试环境：happy-dom 全局 DOM（按文件安装/卸载）+ React act 标记 + testing-library。
 *
 * bun test 在同一进程串行跑所有测试文件，DOM 全局一旦常驻会污染纯逻辑测试
 * （它们可能按 `typeof window` 分支）。因此渲染测试文件在顶层调用：
 *
 *   const { render, fireEvent, cleanup, changeTextValue } = await installDomTestEnvironment()
 *
 * 安装时注册 happy-dom，并用当前文件作用域的 afterAll 在文件结束时恢复 Node 全局。
 * 不要直接 import `@testing-library/react`——RTL 需在 DOM 注册后加载。
 */
// 渲染树依赖链会在模块顶层使用 Log / isPresent 等全局注入，必须最先加载。
import '@shared/extensions'

import { GlobalRegistrator } from '@happy-dom/global-registrator'
import type * as TestingLibrary from '@testing-library/react'
import { afterAll } from 'bun:test'

export interface DomTestTools {
  cleanup: TestingLibrary['cleanup']
  fireEvent: TestingLibrary['fireEvent']
  render: TestingLibrary['render']
  waitFor: TestingLibrary['waitFor']
  within: TestingLibrary['within']
  /**
   * 受控输入写值：happy-dom 的 value 访问器定义在实例上，testing-library 的原型 setter
   * 绕不开 React value tracker 的去重（写入后 tracker 已同步 → React 认为值没变，
   * 不派发 onChange）。这里手动重置 tracker 再派发 input 事件，等价于真实用户输入。
   */
  changeTextValue: (node: HTMLInputElement | HTMLTextAreaElement, value: string) => void
}

export async function installDomTestEnvironment(): Promise<DomTestTools> {
  const registeredHere = !('document' in globalThis) || !globalThis.document
  if (registeredHere) {
    GlobalRegistrator.register()
  }
  // React 18+ 在测试环境要求显式声明 act 环境，否则 testing-library 的更新会告警。
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

  const { cleanup, fireEvent, render, waitFor, within } = await import('@testing-library/react')

  // 文件结束即恢复 Node 全局，避免 DOM 泄漏到同进程后续的纯逻辑测试。
  afterAll(async () => {
    cleanup()
    if (registeredHere) {
      await GlobalRegistrator.unregister()
    }
  })

  const changeTextValue: DomTestTools['changeTextValue'] = (node, value) => {
    node.value = value
    const tracker = (node as unknown as { _valueTracker?: { setValue: (v: string) => void } })
      ._valueTracker
    tracker?.setValue('')
    fireEvent(node, new Event('input', { bubbles: true }))
  }

  return { cleanup, fireEvent, render, waitFor, within, changeTextValue }
}
