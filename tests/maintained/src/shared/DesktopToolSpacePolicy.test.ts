// 用途：钉住「空间 × 工具类别」这张表的三条判决——客居可用不默认、web 不再被浏览器空间禁掉、
// 「能不能用」与「看不看得见」永远同一个答案。三条都是纯数据判定，坏了不会有别的门报警。
import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { WorkspaceSpaceKind } from '../../../../apps/desktop/src/shared/capabilities/DesktopCapabilityScopes'
import {
  BrowserBundleMemberIds,
  canUseToolCategoryInSpace,
  getDefaultToolCategoriesForSpace,
  isToolCategoryHiddenByWorkspaceIsolation,
} from '../../../../apps/desktop/src/shared/capabilities/DesktopToolSpacePolicy'

const inProject = { activeSpace: WorkspaceSpaceKind.Project, hasProjectWorkspace: true }
const inProjectWithoutRoot = { activeSpace: WorkspaceSpaceKind.Project, hasProjectWorkspace: false }
const inSystem = { activeSpace: WorkspaceSpaceKind.System, hasProjectWorkspace: false }
const inBrowser = { activeSpace: WorkspaceSpaceKind.Browser, hasProjectWorkspace: false }
const inGame = { activeSpace: WorkspaceSpaceKind.Game, hasProjectWorkspace: true }

void describe('浏览器类别在绑根空间的客居档', () => {
  void test('项目空间可用但不默认（模型按名换入，不进每轮 schema）', () => {
    const defaults = getDefaultToolCategoriesForSpace(WorkspaceSpaceKind.Project)

    for (const categoryId of BrowserBundleMemberIds) {
      assert.equal(
        canUseToolCategoryInSpace(categoryId, inProject).allowed,
        true,
        `${categoryId} 应在项目空间可用`
      )
      assert.equal(
        defaults.includes(categoryId),
        false,
        `${categoryId} 不该进项目空间默认档`
      )
    }
  })

  void test('游戏空间同样绑根，因此同样客居', () => {
    for (const categoryId of BrowserBundleMemberIds) {
      assert.equal(canUseToolCategoryInSpace(categoryId, inGame).allowed, true)
    }
  })

  void test('系统空间不绑根，浏览器类别仍然整族缺席', () => {
    for (const categoryId of BrowserBundleMemberIds) {
      const decision = canUseToolCategoryInSpace(categoryId, inSystem)
      assert.equal(decision.allowed, false)
      assert.equal(decision.reason, 'space-mismatch')
    }
  })

  void test('浏览器空间仍然是家：可用且默认', () => {
    const defaults = getDefaultToolCategoriesForSpace(WorkspaceSpaceKind.Browser)

    for (const categoryId of BrowserBundleMemberIds) {
      assert.equal(canUseToolCategoryInSpace(categoryId, inBrowser).allowed, true)
      assert.equal(defaults.includes(categoryId), true)
    }
  })

  void test('「能不能用」与「看不看得见」对同一前提给同一答案', () => {
    for (const state of [inProject, inProjectWithoutRoot, inSystem, inBrowser, inGame]) {
      for (const categoryId of BrowserBundleMemberIds) {
        assert.equal(
          isToolCategoryHiddenByWorkspaceIsolation(categoryId, state),
          !canUseToolCategoryInSpace(categoryId, state).allowed,
          `${categoryId} 在 ${state.activeSpace} 的两个判定分叉了`
        )
      }
    }
  })
})

void describe('web 检索的空间档', () => {
  void test('浏览器空间不再禁用 web：检索是浏览任务的自然前置', () => {
    assert.equal(canUseToolCategoryInSpace('web', inBrowser).allowed, true)
  })

  void test('仍是 on-demand：只有系统空间默认带它', () => {
    assert.equal(getDefaultToolCategoriesForSpace(WorkspaceSpaceKind.System).includes('web'), true)
    assert.equal(getDefaultToolCategoriesForSpace(WorkspaceSpaceKind.Browser).includes('web'), false)
    assert.equal(getDefaultToolCategoriesForSpace(WorkspaceSpaceKind.Project).includes('web'), false)
  })
})

void describe('Remote Host 的全 Agent 共享档', () => {
  void test('所有产品空间都允许调用，但没有一个空间把远程工具默认常驻', () => {
    for (const state of [inProject, inSystem, inBrowser, inGame]) {
      assert.equal(canUseToolCategoryInSpace('remote-host', state).allowed, true)
      assert.equal(
        getDefaultToolCategoriesForSpace(state.activeSpace).includes('remote-host'),
        false
      )
    }
  })
})
