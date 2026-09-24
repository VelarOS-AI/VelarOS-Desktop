/**
 * 空间运行门的两条判决，机械锁住：
 *
 * 1. **入口按注册表算**：`EnterableWorkspaceSpaces` 只读 descriptor 的 `connected`，不认识任何
 *    具体空间。调用点抄一份空间闭集正是上一版反复踩的病根。
 * 2. **门不许当数据可见性开关**：门关着时该空间的存量成员照常出现在列表投影里，
 *    `runtimeGate` 只盖在对应工作区成员上，不能污染同 folder 的标题或其他成员。
 */
import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { WorkspaceSpaceKind } from '@shared/capabilities/DesktopCapabilityScopes'
import { EnterableWorkspaceSpaces } from '@shared/capabilities/DesktopSpaceRuntimeGates'

import { toSidebarFolderGroups } from '../../../../../../src/renderer/src/hooks/chat/runtime/hooks/useChat/chatSessionListItems.pure'
import {
  createFolder,
  createSession,
} from '../../../../../../src/renderer/src/hooks/chat/state/session/chatSessionFactories'

void describe('space runtime gate — product entries', () => {
  void test('keeps the Platform-run spaces and drops the browser entry until it is connected', () => {
    assert.deepEqual(EnterableWorkspaceSpaces, [
      WorkspaceSpaceKind.System,
      WorkspaceSpaceKind.Project,
    ])
  })
})

void describe('space runtime gate — existing data stays visible', () => {
  void test('leaves a workspace member unstamped when its space is connected', () => {
    const member = createSession({
      id: 'system-member',
      folderId: 'plain-folder',
      space: WorkspaceSpaceKind.System,
      createdAt: 10,
    })
    const folder = {
      ...createFolder({ id: 'plain-folder', createdAt: 10 }),
      memberSessionIds: [member.id],
      activeMemberSessionId: member.id,
    }
    const groups = toSidebarFolderGroups([member], [folder])

    assert.equal(groups[0].members[0]?.runtimeGate, null)
  })

  void test('does not disable a healthy sibling workspace in the same folder', () => {
    const browserMember = createSession({
      id: 'browser-member',
      folderId: 'mixed-folder',
      space: WorkspaceSpaceKind.Browser,
      createdAt: 10,
    })
    const systemMember = createSession({
      id: 'system-member',
      folderId: 'mixed-folder',
      space: WorkspaceSpaceKind.System,
      createdAt: 11,
    })
    const folder = {
      ...createFolder({ id: 'mixed-folder', createdAt: 10 }),
      memberSessionIds: [browserMember.id, systemMember.id],
      activeMemberSessionId: systemMember.id,
    }
    const groups = toSidebarFolderGroups([browserMember, systemMember], [folder])

    assert.equal(groups[0].members[0]?.runtimeGate?.reasonCode, 'not-connected')
    assert.equal(groups[0].members[1]?.runtimeGate, null)
  })
})
