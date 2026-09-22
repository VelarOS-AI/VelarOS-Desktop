// 用途：验证 Agent Lab 发布门允许兼容升级，同时拒绝本地依赖、旧协议与安装版本漂移。
import { expect, test } from 'bun:test'

import { assertPublishedAgentLabDependency } from '../../../../scripts/agent-lab/publishedDependency.mjs'

test('接受受支持的正式版本升级', () => {
  for (const [declaredRange, installedVersion] of [
    ['^0.1.4', '0.1.4'],
    ['^0.1.4', '0.1.5'],
    ['^0.1.5', '0.1.6'],
    ['^0.2.0', '0.2.1'],
    ['^1.0.0', '1.1.0'],
  ]) {
    expect(() => assertPublishedAgentLabDependency(declaredRange, installedVersion)).not.toThrow()
  }
})

test('拒绝本地包、非版本标签与旧协议范围', () => {
  for (const declaredRange of [
    undefined,
    'file:/tmp/candidate.tgz',
    'workspace:*',
    'link:../agent-lab',
    'latest',
    '*',
    '^0.1.3',
    '^0.1.4-canary.1',
    '^0.1.4oops',
  ]) {
    expect(() => assertPublishedAgentLabDependency(declaredRange, '0.1.4')).toThrow()
  }
})

test('拒绝实际安装版本与正式声明漂移', () => {
  for (const installedVersion of [undefined, 'broken', '0.1.3', '0.2.0', '0.1.4-canary.1']) {
    expect(() => assertPublishedAgentLabDependency('^0.1.4', installedVersion)).toThrow()
  }
})
