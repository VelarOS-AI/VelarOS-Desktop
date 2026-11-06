import assert from 'node:assert/strict'
import { test } from 'node:test'

import {
  inferWorkspaceSpaceFromBindings,
  spaceRegistry,
} from '../../../../src/shared/capabilities/DesktopCapabilityScopeDescriptors'
import {
  isWorkspaceSpaceKind,
  resolveStoredWorkspaceSpaceKind,
} from '../../../../src/shared/capabilities/DesktopCapabilityScopes'

void test('工作区默认环境隔离任务指引和常用合同', () => {
  const daily = spaceRegistry.get('system')
  const project = spaceRegistry.get('project')
  const browser = spaceRegistry.get('browser')
  assert.deepEqual(daily.environment.modules, [])
  assert.deepEqual(daily.defaultSkills, [])
  assert.doesNotMatch(daily.environment.instructions, /commit\(|测试|源码|打包|velaros:browser/)
  assert.match(project.environment.instructions, /import \{commit, inspect, undo\}/)
  assert.match(project.environment.instructions, /原始 Buffer/)
  assert.match(project.environment.instructions, /反向 diff/)
  assert.match(project.environment.instructions, /rgPath/)
  assert.match(browser.environment.instructions, /inspect\(\{maxTextChars/)
  assert.match(browser.environment.instructions, /fill\(\{target,value\}\)/)
  assert.match(browser.environment.instructions, /旧 ref 作废/)
  assert.doesNotMatch(browser.environment.instructions, /commit\(|新增测试|打包入口/)
})

void test('Feature 工作区注册同步身份、快捷入口和环境，释放后不影响默认绑定', () => {
  const descriptor = {
    ...spaceRegistry.get('system'),
    id: 'feature:research',
    defaultForBinding: false,
    environment: { modules: [], instructions: '围绕研究任务收集并核实资料。' },
  }
  const initial = spaceRegistry.revision()
  let notifications = 0
  const unsubscribe = spaceRegistry.subscribe(() => {
    notifications += 1
  })
  const release = spaceRegistry.register(descriptor)
  try {
    assert.equal(isWorkspaceSpaceKind(descriptor.id), true)
    assert.equal(resolveStoredWorkspaceSpaceKind(descriptor.id), descriptor.id)
    assert.equal(
      spaceRegistry.get(descriptor.id).environment.instructions,
      descriptor.environment.instructions
    )
    assert.ok(spaceRegistry.list().some((item) => item.id === descriptor.id && item.showInLauncher))
    assert.equal(inferWorkspaceSpaceFromBindings({}), 'system')
    assert.equal(spaceRegistry.revision(), initial + 1)
    assert.throws(() => spaceRegistry.register(descriptor), /工作区已存在/)
  } finally {
    release()
    release()
    unsubscribe()
  }
  assert.equal(isWorkspaceSpaceKind(descriptor.id), false)
  assert.equal(notifications, 2)
  assert.equal(inferWorkspaceSpaceFromBindings({ workspaceRoot: '/project' }), 'project')
})
