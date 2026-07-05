/**
 * @test-meta
 * title: ws_read 重复回读去重账本
 * summary: 主进程 · 同一 run 内重复读同一文件同一版本的同一段内容判定为冗余;新版本(编辑后)/新范围(先头后尾)照常放行。
 * area: main
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import {
  buildRedundantWorkspaceReadNotice,
  checkAndRecordWorkspaceRead,
} from '../../../main/tools/collections/workspace/WorkspaceReadLedger'

test('同一版本、同一整文件重复读:首读放行,二读起判冗余', () => {
  const session = {}
  assert.equal(checkAndRecordWorkspaceRead(session, 'a.js', 'rev1').redundant, false)
  const second = checkAndRecordWorkspaceRead(session, 'a.js', 'rev1')
  assert.equal(second.redundant, true)
  assert.equal(second.priorReads, 1)
  assert.equal(checkAndRecordWorkspaceRead(session, 'a.js', 'rev1').redundant, true)
})

test('先读头后读尾(新范围)不误伤,再重复读已覆盖段才拦', () => {
  const session = {}
  // 读 1-60(头)
  assert.equal(checkAndRecordWorkspaceRead(session, 'a.js', 'rev1', { startLine: 1, endLine: 60 }).redundant, false)
  // 读 200-260(新的尾部)→ 放行
  assert.equal(checkAndRecordWorkspaceRead(session, 'a.js', 'rev1', { startLine: 200, endLine: 260 }).redundant, false)
  // 再读 210-250(已被 200-260 覆盖)→ 冗余
  assert.equal(checkAndRecordWorkspaceRead(session, 'a.js', 'rev1', { startLine: 210, endLine: 250 }).redundant, true)
  // 再读 1-30(已被 1-60 覆盖)→ 冗余
  assert.equal(checkAndRecordWorkspaceRead(session, 'a.js', 'rev1', { startLine: 1, endLine: 30 }).redundant, true)
})

test('文件被编辑(revision 变化)后首读照常放行', () => {
  const session = {}
  checkAndRecordWorkspaceRead(session, 'a.js', 'rev1')
  assert.equal(checkAndRecordWorkspaceRead(session, 'a.js', 'rev1').redundant, true)
  // 编辑后 revision 变 → 新版本首读放行
  assert.equal(checkAndRecordWorkspaceRead(session, 'a.js', 'rev2').redundant, false)
})

test('不同 session(codingSession 对象)互相隔离', () => {
  const a = {}
  const b = {}
  checkAndRecordWorkspaceRead(a, 'a.js', 'rev1')
  assert.equal(checkAndRecordWorkspaceRead(a, 'a.js', 'rev1').redundant, true)
  // b 是另一个 run,同文件同版本仍是首读
  assert.equal(checkAndRecordWorkspaceRead(b, 'a.js', 'rev1').redundant, false)
})

test('整文件读覆盖后,任何子范围重读都算冗余', () => {
  const session = {}
  checkAndRecordWorkspaceRead(session, 'a.js', 'rev1') // 整文件 [1, ∞)
  assert.equal(checkAndRecordWorkspaceRead(session, 'a.js', 'rev1', { startLine: 300, endLine: 350 }).redundant, true)
})

test('提示文案点名 path/revision/次数', () => {
  const notice = buildRedundantWorkspaceReadNotice('src/big.js', 'rev_abc', 3)
  assert.match(notice, /src\/big\.js/)
  assert.match(notice, /rev_abc/)
  assert.match(notice, /3 次/)
  assert.match(notice, /不要再重复读/)
})
