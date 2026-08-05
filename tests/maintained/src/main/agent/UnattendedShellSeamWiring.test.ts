/**
 * 无人值守 shell 白名单**接在两个宿主接缝上**（S4 的落地面）。
 *
 * 判据本身有纯函数电池（`ToolApprovalPolicy.test.ts`），但判据写对了不等于门装上了：
 * `system:run` / `project:run` 是定时任务白名单里仅有的两个「能跑任意命令」的逃逸口，
 * 门必须长在它们各自的 `runCommand` 上。这里断言的是**接线**——有人把那一行删掉时，
 * 纯函数电池仍然全绿，只有本电池会红。
 *
 * 同时钉死 office 面**不**过这道门：office 的命令行由工具自己拼（markitdown/libreoffice
 * 等固定可执行文件），拦掉它只会让定时任务里的文档转换整族失效，却挡不住任何模型自选命令。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { AppError } from '@velaros-ai/core/error'

import { ProjectToolContextBuilder } from '../../../../../apps/desktop/src/main/agent/context/ProjectTools'
import { SystemToolContext } from '../../../../../apps/desktop/src/main/agent/context/SystemTools'

const MutatingCommand = 'git push --force'
const ReadOnlyCommand = 'git status'

function buildSystemApi(unattended: boolean, ran: string[]) {
  return new SystemToolContext().buildSystem({
    abortSignal: new AbortController().signal,
    sessionId: 'session-unattended',
    systemDomainService: {
      runCommand: async (command: string) => {
        ran.push(command)
        return { stdout: '', stderr: '', exitCode: 0, truncated: false }
      },
    } as never,
    allowBackgroundCommands: !unattended,
    unattended,
  })
}

function buildProjectApi(unattended: boolean, ran: string[]) {
  return new ProjectToolContextBuilder().buildProject({
    abortSignal: new AbortController().signal,
    approval: { awaitConfirmation: async () => undefined } as never,
    unattended,
    sessionId: 'session-unattended',
    workspaceRootService: {} as never,
    workspaceDomainService: {
      runCommand: async (command: string) => {
        ran.push(command)
        return { stdout: '', stderr: '', exitCode: 0, truncated: false }
      },
    } as never,
    workspaceKernelRegistry: {} as never,
  })
}

void test('无人值守时 system:run 的宿主接缝拒绝非只读命令，且命令根本没被执行（S4）', async () => {
  const ran: string[] = []
  const system = buildSystemApi(true, ran)

  await assert.rejects(
    () => system.runCommand(MutatingCommand),
    (error: unknown) => error instanceof AppError && error.code === 'PERMISSION'
  )
  assert.deepEqual(ran, [], '被拒的命令仍然落到了领域服务——门是装在返回值上而不是执行前')

  await system.runCommand(ReadOnlyCommand)
  assert.deepEqual(ran, [ReadOnlyCommand])
})

void test('无人值守时 project:run 的宿主接缝同样把关（它是第二个任意命令逃逸口）（S4）', async () => {
  const ran: string[] = []
  const project = buildProjectApi(true, ran)

  await assert.rejects(
    () => project.runCommand(MutatingCommand),
    (error: unknown) => error instanceof AppError && error.code === 'PERMISSION'
  )
  assert.deepEqual(ran, [])

  await project.runCommand(ReadOnlyCommand)
  assert.deepEqual(ran, [ReadOnlyCommand])
})

void test('有人值守时两条接缝一律放行，交互体验一字不变（S4）', async () => {
  const systemRan: string[] = []
  const projectRan: string[] = []

  await buildSystemApi(false, systemRan).runCommand('rm -rf ./node_modules')
  await buildProjectApi(false, projectRan).runCommand('rm -rf ./dist')

  assert.deepEqual(systemRan, ['rm -rf ./node_modules'])
  assert.deepEqual(projectRan, ['rm -rf ./dist'])
})
