/**
 * 空间运行门的两条判决，机械锁住：
 *
 * 1. **入口按注册表算**（G2）：`listEnterableSpaces` 只读 descriptor 的 `availability` +
 *    `runtimeGate`，不认识任何具体的可选空间。调用点抄一份空间闭集正是上一版反复踩的病根。
 * 2. **门不许当数据可见性开关**（G1）：门关着时该空间的存量成员照常出现在列表投影里，
 *    `runtimeGate` 只盖在对应工作区成员上，不能污染同 folder 的标题或其他成员。
 */
import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { BrowserModId } from '@velaros-ai/browser/core/contracts'

import { AgentEnginesModId } from '@mods/agent-engines/identity'
import { ProjectModId } from '@mods/project/identity'
import { SystemModId } from '@mods/system/identity'
import { WorkspaceSpaceKind } from '@shared/capabilities/DesktopCapabilityScopes'
import {
  listEnterableSpaces,
  resolveClosedSpaceRuntimeGate,
  type SpaceRuntimeGateProbes,
} from '@shared/capabilities/DesktopSpaceRuntimeGates'

import type { ChatState } from '../../../../../../src/renderer/src/hooks/chat/runtime/models/chatTypes'
import { toSidebarFolderGroups } from '../../../../../../src/renderer/src/hooks/chat/runtime/hooks/useChat/chatSessionListItems.pure'
import {
  createFolder,
  createSession,
} from '../../../../../../src/renderer/src/hooks/chat/state/session/chatSessionFactories'

function createProbes(
  open: { system?: boolean; project?: boolean; browser?: boolean; engines?: boolean } = {}
): SpaceRuntimeGateProbes {
  return {
    isAgentModActive: (modId) =>
      (modId === SystemModId && open.system !== false) ||
      (modId === ProjectModId && open.project !== false) ||
      (modId === BrowserModId && open.browser !== false) ||
      (modId === AgentEnginesModId && !!open.engines),
    isAdvancedRuntimeFlagEnabled: () => false,
  }
}

function listEnterableIds(probes: SpaceRuntimeGateProbes): WorkspaceSpaceKind[] {
  return listEnterableSpaces(probes).map((descriptor) => descriptor.id)
}

/** 一条外部引擎对话：成员带执行体绑定并落在 engine 空间。 */
function createEngineFolderState(): ChatState {
  const member = createSession({
    id: 'engine-member',
    folderId: 'engine-folder',
    space: WorkspaceSpaceKind.Engine,
    projectRef: '/tmp/engine-root',
    title: 'Claude Code · engine-root',
    createdAt: 10,
  })
  const folder = {
    ...createFolder({ id: 'engine-folder', createdAt: 10 }),
    memberExecutionBindings: [
      {
        memberSessionId: member.id,
        kind: 'engine' as const,
        engineId: 'claude-code' as const,
        workspaceRoot: '/tmp/engine-root',
      },
    ],
    memberSessionIds: [member.id],
    activeMemberSessionId: member.id,
  }
  return {
    folders: [folder],
    sessions: [member],
    activeFolderId: folder.id,
  }
}

void describe('space runtime gate — product entries', () => {
  void test('lists shipped-on default spaces while opt-in gates are closed', () => {
    assert.deepEqual(listEnterableIds(createProbes()), [
      WorkspaceSpaceKind.System,
      WorkspaceSpaceKind.Project,
      WorkspaceSpaceKind.Browser,
    ])
  })

  void test('adds each gated space exactly when its own declared gate opens', () => {
    assert.deepEqual(listEnterableIds(createProbes({ engines: true })), [
      WorkspaceSpaceKind.System,
      WorkspaceSpaceKind.Project,
      WorkspaceSpaceKind.Browser,
      WorkspaceSpaceKind.Engine,
    ])
  })

  void test('removes each official workspace entry when its owning Mod closes', () => {
    assert.deepEqual(listEnterableIds(createProbes({ system: false })), [
      WorkspaceSpaceKind.Project,
      WorkspaceSpaceKind.Browser,
    ])
    assert.deepEqual(listEnterableIds(createProbes({ project: false })), [
      WorkspaceSpaceKind.System,
      WorkspaceSpaceKind.Browser,
    ])
    assert.deepEqual(listEnterableIds(createProbes({ browser: false })), [
      WorkspaceSpaceKind.System,
      WorkspaceSpaceKind.Project,
    ])
  })

  void test('the engine gate points to its user-visible Mod instead of the retired runtime toggle', () => {
    const probes = createProbes()
    // 引擎门的界面轴有值：补救文案直接引用 Mods 页，不再指向已删除的系统设置开关。
    assert.equal(
      resolveClosedSpaceRuntimeGate(WorkspaceSpaceKind.Engine, probes)?.settingsPath,
      'Mods → 开发引擎'
    )
    assert.equal(
      resolveClosedSpaceRuntimeGate(WorkspaceSpaceKind.Engine, createProbes({ engines: true })),
      null
    )
  })
})

void describe('space runtime gate — existing data stays visible', () => {
  void test('keeps a gated workspace in the list projection and stamps only its member row', () => {
    const state = createEngineFolderState()
    const groups = toSidebarFolderGroups(state.sessions, state.folders, (space) =>
      resolveClosedSpaceRuntimeGate(space, createProbes())
    )

    assert.deepEqual(
      groups.map((group) => group.folderId),
      ['engine-folder']
    )
    assert.deepEqual(
      groups[0].members.map((member) => member.memberSessionId),
      ['engine-member']
    )
    assert.equal(groups[0].members[0]?.runtimeGate?.space, WorkspaceSpaceKind.Engine)
    assert.equal(groups[0].members[0]?.runtimeGate?.reasonCode, 'mod-disabled')
  })

  void test('drops the member disabled state once the gate opens, without touching the rows', () => {
    const state = createEngineFolderState()
    const groups = toSidebarFolderGroups(state.sessions, state.folders, (space) =>
      resolveClosedSpaceRuntimeGate(space, createProbes({ engines: true }))
    )

    assert.equal(groups.length, 1)
    assert.equal(groups[0].members[0]?.runtimeGate, null)
  })

  void test('leaves a workspace member unstamped while its owner Mod is active', () => {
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
    const groups = toSidebarFolderGroups([member], [folder], (space) =>
      resolveClosedSpaceRuntimeGate(space, createProbes())
    )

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
    const groups = toSidebarFolderGroups([browserMember, systemMember], [folder], (space) =>
      resolveClosedSpaceRuntimeGate(space, createProbes({ browser: false }))
    )

    assert.equal(groups[0].members[0]?.runtimeGate?.reasonCode, 'mod-disabled')
    assert.equal(groups[0].members[1]?.runtimeGate, null)
  })
})
