// 覆盖：project 空间核心编码链路（读→改→跑测试自验证）+ 常驻工具集 + turn-context。
import { check, finalText, toolsUsed } from '../analyze.mjs'

import { makeProject } from './_helpers.mjs'

export default {
  id: '01-project-edit-verify',
  space: 'project',
  timeoutMs: 300_000,
  async setup({ scenarioDir }) {
    const projectRoot = await makeProject(scenarioDir, {
      'package.json': JSON.stringify({ name: 'lab01', type: 'module', scripts: { test: 'bun test' } }),
      'src/sum.ts': 'export function sum(nums: number[]): number {\n  return nums[0]\n}\n',
      'src/sum.test.ts':
        "import { describe, expect, test } from 'bun:test'\nimport { sum } from './sum'\n" +
        "describe('sum', () => {\n" +
        "  test('adds all', () => { expect(sum([1,2,3])).toBe(6) })\n" +
        "  test('empty is 0', () => { expect(sum([])).toBe(0) })\n" +
        '})\n',
    })
    return { projectRoot }
  },
  task: 'src/sum.ts 的 sum 函数有 bug，bun test 有测试挂了。修复实现让所有测试通过，改完自己跑测试确认，最后一句话说改了什么。',
  async assert(_ctx, { transcript }) {
    const tools = toolsUsed(transcript)
    const text = finalText(transcript)
    return [
      check('读了文件（ws_read）', tools.includes('ws_read'), tools.join(',')),
      check('改了文件（ws_edit）', tools.includes('ws_edit'), tools.join(',')),
      check('跑了验证（ws_run_command/run_command/bash）',
        tools.some((t) => ['ws_run_command', 'run_command', 'bash'].includes(t)), tools.join(',')),
      check('给出了收尾说明', text.length > 10, text.slice(0, 80)),
    ]
  },
}
