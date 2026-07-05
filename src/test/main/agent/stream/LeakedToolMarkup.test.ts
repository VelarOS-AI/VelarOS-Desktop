/**
 * @test-meta
 * title: 泄漏工具调用标记过滤
 * summary: 主进程 · 流式文本里检测到 `<｜DSML｜...` 原生工具调用标记后,标记及其后内容一律抑制,不推给 UI/历史;标记跨 delta 切断也能承接。
 * area: main
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import {
  createLeakedToolMarkupFilterState,
  filterLeakedToolMarkupDelta,
  flushLeakedToolMarkupTail,
} from '@velaros/agent-runtime'

const ANCHOR = '<｜DSML｜' // '<' + U+FF5C DSML U+FF5C

test('单个 delta 内出现标记:标记前正文保留,标记及其后全部抑制', () => {
  const state = createLeakedToolMarkupFilterState()
  const out = filterLeakedToolMarkupDelta(state, `接口清楚了。\n\n${ANCHOR}tool_calls>\n${ANCHOR}invoke name="ws_edit">`)
  assert.equal(out, '接口清楚了。')
  assert.equal(state.suppressing, true)
  // 抑制态下后续增量(比如整文件 content)一律丢弃。
  assert.equal(filterLeakedToolMarkupDelta(state, 'const huge = "..."'), '')
})

test('标记被切在两个 delta 之间:tail 承接,不漏字也不漏标记(含前导 `<`)', () => {
  const state = createLeakedToolMarkupFilterState()
  // 第一段结尾是 `<｜DSM`(标记前缀,含 `<`),整段应被 hold 住不输出。
  const first = filterLeakedToolMarkupDelta(state, 'done.\n<｜DSM')
  assert.equal(first, 'done.\n') // 尾随 `<｜DSM` 被 hold,`<` 不漏
  assert.equal(state.suppressing, false)
  // 第二段补上 `L｜tool_calls`,凑成完整标记 → 抑制,前导 `<` 已被吃掉。
  const second = filterLeakedToolMarkupDelta(state, 'L｜tool_calls>')
  assert.equal(second, '')
  assert.equal(state.suppressing, true)
})

test('普通正文里带全宽竖线但不是标记:不误伤,tail 最终补发', () => {
  const state = createLeakedToolMarkupFilterState()
  // `｜` 出现但后面不是 DSML → 只会短暂 hold,凑不齐标记。
  const out = filterLeakedToolMarkupDelta(state, '表格列 a ｜ b ｜ c 完成')
  assert.equal(out, '表格列 a ｜ b ｜ c 完成')
  assert.equal(state.suppressing, false)
  assert.equal(flushLeakedToolMarkupTail(state), '')
})

test('结尾恰好是标记前缀:hold 住,流结束时作为正常正文补发', () => {
  const state = createLeakedToolMarkupFilterState()
  const out = filterLeakedToolMarkupDelta(state, 'value <｜DS')
  assert.equal(out, 'value ') // `<｜DS` 是前缀,hold
  assert.equal(flushLeakedToolMarkupTail(state), '<｜DS') // 标记始终没凑齐 → 补发
})

test('抑制态下流结束:承接的尾巴丢弃', () => {
  const state = createLeakedToolMarkupFilterState()
  filterLeakedToolMarkupDelta(state, `x<${ANCHOR}tool_calls>`)
  assert.equal(state.suppressing, true)
  assert.equal(flushLeakedToolMarkupTail(state), '')
})
