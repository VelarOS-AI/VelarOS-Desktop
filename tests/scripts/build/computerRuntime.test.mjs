// 验证 Cua 原生工具握手、发布边界和失败回滚，不发送键鼠输入。
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import {
  packageComputerUseResources,
  publishComputerRuntime,
} from '../../../scripts/build/packageComputerUseResources.mjs'

test('official Cua MCP server exposes native tools in an isolated process', {
  skip: process.env.VELAROS_COMPUTER_TEST_DRIVER !== '1',
}, async () => {
  const directory = await packageComputerUseResources(join(import.meta.dirname, '../../..'))
  const binary = process.platform === 'win32' ? 'cua-driver.exe' : 'cua-driver'
  assert.deepEqual((await readdir(directory)).sort(), ['LICENSE', binary])
  const client = new Client({ name: 'velaros-test', version: '1' })
  const transport = new StdioClientTransport({
    command: join(directory, binary),
    args: ['mcp', '--direct'],
    env: {
      DO_NOT_TRACK: '1',
      CUA_DRIVER_RS_NO_OVERLAY: '1',
      CUA_DRIVER_RS_TELEMETRY_ENABLED: 'false',
    },
  })
  try {
    await client.connect(transport)
    const { tools } = await client.listTools()
    for (const name of [
      'list_windows',
      'get_window_state',
      'get_desktop_state',
      'click',
      'type_text',
      'press_key',
      'hotkey',
      'set_value',
      'scroll',
      'drag',
      'move_cursor',
    ])
      assert.ok(
        tools.some((tool) => tool.name === name),
        name
      )
    const report = await client.callTool({
      name: 'list_windows',
      arguments: { on_screen_only: true },
    })
    assert.ok(Array.isArray(report.structuredContent.windows))
  } finally {
    await client.close()
  }
})

test('a failed runtime publication restores the previous resource package', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'velaros-computer-publish-'))
  const output = join(directory, 'computeruse-fixture')
  try {
    await mkdir(output)
    await writeFile(join(output, 'receipt'), 'previous')
    await assert.rejects(
      publishComputerRuntime(join(directory, '.prepare-missing'), output, directory)
    )
    assert.equal(await readFile(join(output, 'receipt'), 'utf8'), 'previous')
    const staging = await mkdtemp(join(directory, '.prepare-'))
    await writeFile(join(staging, 'receipt'), 'next')
    await publishComputerRuntime(staging, output, directory)
    assert.equal(await readFile(join(output, 'receipt'), 'utf8'), 'next')
    assert.deepEqual(await readdir(directory), ['computeruse-fixture'])
    await assert.rejects(
      publishComputerRuntime(join(directory, '..', '.prepare-outside'), output, directory),
      /inside/
    )
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})
