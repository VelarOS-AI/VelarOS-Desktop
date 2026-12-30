import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { test } from 'node:test'

import { createElement } from 'react'

import { AuxiliaryModelSettingsCard } from '@/components/business/model/AuxiliaryModelSettingsCard'

// 本地联调时 UI 包经符号链接加载，让服务端渲染器与选择框使用同一个 React 实例。
const { renderToStaticMarkup }: typeof import('react-dom/server') = createRequire(
  import.meta.resolve('@velaros-ai/ui/primitives/forms/Select')
)('react-dom/server')

function renderAssistant(enabled: boolean) {
  const toggle = { enabled: false, disabled: false, onChange: () => {} }
  return renderToStaticMarkup(
    createElement(AuxiliaryModelSettingsCard, {
      assistant: {
        ...toggle,
        enabled,
        label: '辅助模型',
        description: '整理上下文并更新工作简报',
        value: 'follow',
        options: [{ value: 'follow', label: '跟随主模型' }],
        onSelect: () => {},
        depth: {
          label: '思考深度',
          value: 'auto',
          options: [{ value: 'auto', label: '自动' }],
          onChange: () => {},
        },
      },
      skillCapture: { ...toggle, label: '自动沉淀技能', description: '整理为技能草稿' },
      suggestions: { ...toggle, label: '下一步建议', description: '推荐可继续做的事' },
    })
  )
}

void test('one model picker serves the assistant and its optional features', () => {
  const enabled = renderAssistant(true)
  assert.equal(enabled.match(/data-slot="select-trigger"/g)?.length, 2)
  assert.match(enabled, /思考深度/)
  assert.match(enabled, /自动/)
  assert.equal(enabled.match(/data-slot="switch"/g)?.length, 3)
  assert.match(enabled, /跟随主模型/)
  assert.match(enabled, /下一步建议/)
  assert.match(enabled, /自动沉淀技能/)
  assert.match(enabled, /整理为技能草稿/)
  assert.match(enabled, /推荐可继续做的事/)
  assert.doesNotMatch(enabled, /翻译思考过程|保存项目约定|自动保存/)
  const disabled = renderAssistant(false)
  assert.doesNotMatch(disabled, /select-trigger|下一步建议|自动沉淀技能/)
  assert.equal(disabled.match(/data-slot="switch"/g)?.length, 1)
})
