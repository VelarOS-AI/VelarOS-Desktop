import assert from 'node:assert/strict'
import { mkdtemp, mkdir, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

import type { ToolContext } from '../../../../../apps/desktop/src/main/tools/ToolTypes'

import { DesktopGameToolContext } from '../../../../../apps/desktop/src/main/agent/context/GameTools'
import { prepareDesktopGameArtifactRoot } from '../../../../../apps/desktop/src/main/storage/game/GameProjectStore'

type GameBuildArgs = Parameters<DesktopGameToolContext['buildGame']>[0]

async function createGameProject(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'velaros-game-tools-'))
  await mkdir(join(root, 'scenes'), { recursive: true })
  await mkdir(join(root, 'assets'), { recursive: true })
  await writeFile(
    join(root, 'package.json'),
    JSON.stringify({
      private: true,
      scripts: {
        dev: 'fixture-dev-server',
        'dev:refreshed': 'fixture-refreshed-dev-server',
      },
    }),
  )
  await writeFile(
    join(root, 'game.project.json'),
    JSON.stringify({
      name: 'host-test',
      entryScene: 'scene:main',
      scenes: ['scenes/main.scene.json'],
      assets: 'assets/assets.json',
      dev: {
        server: {
          command: 'bun run dev',
          port: 5173,
        },
      },
    }),
  )
  await writeFile(
    join(root, 'scenes/main.scene.json'),
    JSON.stringify({
      id: 'main',
      entities: [
        {
          id: 'player',
          components: {
            transform: { position: { x: 10, y: 20 } },
          },
        },
      ],
    }),
  )
  await writeFile(
    join(root, 'assets/assets.json'),
    JSON.stringify({ assets: [] }),
  )
  return root
}

function buildArgs(
  root: string,
  overrides: Partial<GameBuildArgs> = {},
): GameBuildArgs {
  return {
    abortSignal: new AbortController().signal,
    approval: {
      awaitConfirmation: async () => {
        throw new Error('unexpected approval')
      },
    } as unknown as GameBuildArgs['approval'],
    sessionId: 'game-host-test',
    system: {
      canStartBackgroundCommands: () => false,
    } as GameBuildArgs['system'],
    project: {
      getRootPath: () => root,
      runCommand: async () => {
        throw new Error('unexpected command')
      },
    } as unknown as ToolContext['project'],
    ...overrides,
  }
}

void test('exposes semantic editing but denies runtime when BrowserRuntime is absent', async () => {
  const root = await createGameProject()
  try {
    const context = new DesktopGameToolContext()
    const game = context.buildGame(buildArgs(root))

    assert.equal(game.isProjectAvailable(), true)
    assert.equal(game.editor.isAvailable(), true)
    assert.equal(game.runtime.isAvailable(), false)

    const result = await game.editor.edit({
      target: 'scene:main',
      operations: [
        {
          action: 'set_component',
          entityId: 'player',
          component: 'transform',
          values: { position: { x: 42 } },
        },
      ],
    })
    assert.deepEqual(result.changedFiles, ['scenes/main.scene.json'])

    const scene = JSON.parse(
      await readFile(join(root, 'scenes/main.scene.json'), 'utf8'),
    ) as {
      entities: Array<{
        components: { transform: { position: { x: number; y: number } } }
      }>
    }
    assert.deepEqual(
      scene.entities[0]?.components.transform.position,
      { x: 42, y: 20 },
    )
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

void test('game session disposal separates live UI notification from renderer teardown', async () => {
  const liveContext = new DesktopGameToolContext()
  const liveSnapshots: string[] = []
  liveContext.subscribeStage((snapshot) => liveSnapshots.push(snapshot.sessionId))
  // 舞台会先挂载、能力后装配；这种半装配会话也必须属于 disposeAll 的清理集合。
  await liveContext.attachStage('attached-before-capability', 1001)
  await liveContext.disposeAll()
  assert.deepEqual(liveSnapshots, ['attached-before-capability'])

  const teardownContext = new DesktopGameToolContext()
  const teardownSnapshots: string[] = []
  teardownContext.subscribeStage((snapshot) => teardownSnapshots.push(snapshot.sessionId))
  await teardownContext.attachStage('renderer-is-closing', 1002)
  await teardownContext.disposeAll({ notifyStageListeners: false })
  assert.deepEqual(teardownSnapshots, [])
})

void test('rejects a project manifest symlink that could escape the project root', async () => {
  const root = await mkdtemp(join(tmpdir(), 'velaros-game-symlink-'))
  const outside = join(root, '..', `outside-game-${Date.now()}.json`)
  try {
    await writeFile(outside, JSON.stringify({ name: 'outside' }))
    await symlink(outside, join(root, 'game.project.json'))

    const game = new DesktopGameToolContext().buildGame(buildArgs(root))
    assert.equal(game.isProjectAvailable(), false)
    assert.equal(game.editor.isAvailable(), false)
    assert.equal(game.runtime.isAvailable(), false)
  } finally {
    await rm(root, { recursive: true, force: true })
    await rm(outside, { force: true })
  }
})

void test('rejects scene documents reached through a symlink', async () => {
  const root = await createGameProject()
  const outside = join(root, '..', `outside-scene-${Date.now()}.json`)
  try {
    await writeFile(outside, JSON.stringify({ id: 'outside', entities: [] }))
    await rm(join(root, 'scenes/main.scene.json'))
    await symlink(outside, join(root, 'scenes/main.scene.json'))

    const game = new DesktopGameToolContext().buildGame(buildArgs(root))
    assert.equal(game.editor.isAvailable(), true)
    await assert.rejects(
      game.editor.edit({
        target: 'scene:main',
        operations: [],
      }),
      /不得经过符号链接/u,
    )
  } finally {
    await rm(root, { recursive: true, force: true })
    await rm(outside, { force: true })
  }
})

void test('rejects a game artifact directory reached through a symlink', async () => {
  const root = await createGameProject()
  const outside = await mkdtemp(join(tmpdir(), 'velaros-game-artifacts-outside-'))
  try {
    await symlink(outside, join(root, '.velaros'))
    await assert.rejects(
      prepareDesktopGameArtifactRoot(
        root,
        join(root, '.velaros', 'game-runtime'),
      ),
      /不得经过符号链接/u,
    )
  } finally {
    await rm(root, { recursive: true, force: true })
    await rm(outside, { recursive: true, force: true })
  }
})

void test('refreshes runtime availability and rejects credential-bearing dev URLs', async () => {
  const root = await createGameProject()
  const commandCalls: string[] = []
  let startupUrl = 'http://localhost:5173/?token=do-not-leak'
  try {
    const workspace = {
      getRootPath: () => root,
      runCommand: async (
        command: string,
        options: { background?: boolean },
      ) => {
        commandCalls.push(command)
        if (options.background) {
          return {
            command,
            cwd: root,
            exitCode: null,
            signal: null,
            stdout: `Local: ${startupUrl}`,
            stderr: '',
            durationMs: 1,
            timedOut: false,
            aborted: false,
            truncated: false,
            success: true,
            backgroundProcess: {
              taskId: 'game-test',
              sessionId: 'game-host-test',
              pid: 12345,
              logPath: null,
              ports: [5173],
              reason: null,
              terminateCommand: 'kill 12345',
              forceTerminateCommand: 'kill -9 12345',
              fallbackTerminateCommand: null,
              requested: true,
              autoStarted: false,
            },
            verification: {
              kind: 'unknown',
              status: 'unknown',
              issues: [],
            },
          }
        }
        return {
          command,
          cwd: root,
          exitCode: 0,
          signal: null,
          stdout: '',
          stderr: '',
          durationMs: 1,
          timedOut: false,
          aborted: false,
          truncated: false,
          success: true,
          verification: {
            kind: 'unknown',
            status: 'unknown',
            issues: [],
          },
        }
      },
    } as unknown as ToolContext['project']
    const browserRuntime = {} as NonNullable<GameBuildArgs['browserRuntime']>
    const context = new DesktopGameToolContext()
    const runnable = context.buildGame(
      buildArgs(root, {
        browserRuntime,
        system: {
          canStartBackgroundCommands: () => true,
        } as GameBuildArgs['system'],
        project: workspace,
      }),
    )

    assert.equal(runnable.runtime.isAvailable(), true)
    await assert.rejects(
      runnable.runtime.run({}),
      /不得把凭据放进查询参数/u,
    )
    startupUrl = 'http://localhost:5173/#token=do-not-leak'
    await assert.rejects(
      runnable.runtime.run({}),
      /不得携带片段/u,
    )
    assert.deepEqual(commandCalls, [
      'bun run dev',
      'kill 12345',
      'bun run dev',
      'kill 12345',
    ])

    const editorOnly = context.buildGame(
      buildArgs(root, {
        project: workspace,
      }),
    )
    assert.equal(editorOnly.runtime.isAvailable(), false)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

void test('stops a managed game process through the latest project port', async () => {
  const root = await createGameProject()
  const projectPath = join(root, 'game.project.json')
  const project = JSON.parse(await readFile(projectPath, 'utf8')) as {
    dev: { server: { readyText?: string } }
  }
  project.dev.server.readyText = 'game fixture ready'
  await writeFile(projectPath, JSON.stringify(project))

  const workspaceFor = (calls: string[]) => ({
    getRootPath: () => root,
    runCommand: async (
      command: string,
      options: { background?: boolean },
    ) => {
      calls.push(command)
      return {
        command,
        cwd: root,
        exitCode: options.background ? null : 0,
        signal: null,
        stdout: options.background ? 'game fixture ready' : '',
        stderr: '',
        durationMs: 1,
        timedOut: false,
        aborted: false,
        truncated: false,
        success: true,
        ...(options.background
          ? {
              backgroundProcess: {
                taskId: 'game-workspace-refresh-test',
                sessionId: 'game-host-test',
                pid: 34567,
                logPath: null,
                ports: [5173],
                reason: null,
                terminateCommand: 'kill 34567',
                forceTerminateCommand: 'kill -9 34567',
                fallbackTerminateCommand: null,
                requested: true,
                autoStarted: false,
              },
            }
          : {}),
        verification: {
          kind: 'unknown',
          status: 'unknown',
          issues: [],
        },
      }
    },
  }) as unknown as ToolContext['project']
  const browserRuntime = {
    presentPage: async () => ({}),
    openPage: async () => undefined,
    showPage: async () => ({}),
    closeSession: async () => undefined,
    evaluateScript: async () => ({
      ok: true,
      result: { ready: true, error: null },
    }),
  } as unknown as NonNullable<GameBuildArgs['browserRuntime']>
  const initialCalls: string[] = []
  const refreshedCalls: string[] = []

  try {
    const context = new DesktopGameToolContext()
    await context.attachStage('game-host-test', 1001)
    const running = context.buildGame(buildArgs(root, {
      browserRuntime,
      system: {
        canStartBackgroundCommands: () => true,
      } as GameBuildArgs['system'],
      project: workspaceFor(initialCalls),
    }))
    await running.runtime.run({})

    const refreshed = context.buildGame(buildArgs(root, {
      browserRuntime,
      system: {
        canStartBackgroundCommands: () => true,
      } as GameBuildArgs['system'],
      project: workspaceFor(refreshedCalls),
    }))
    await refreshed.runtime.stop()

    assert.deepEqual(initialCalls, ['bun run dev'])
    assert.deepEqual(refreshedCalls, ['kill 34567'])
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

void test('revokes a running game runtime when BrowserRuntime disappears', async () => {
  const root = await createGameProject()
  const projectPath = join(root, 'game.project.json')
  const project = JSON.parse(await readFile(projectPath, 'utf8')) as {
    dev: { server: { command?: string; readyText?: string } }
  }
  project.dev.server.readyText = 'game fixture ready'
  await writeFile(projectPath, JSON.stringify(project))
  let resolveStopped: (() => void) | undefined
  const stopped = new Promise<void>((resolve) => {
    resolveStopped = resolve
  })
  let closeCalls = 0
  let openedUrl = ''
  const commandCalls: string[] = []
  try {
    const workspace = {
      getRootPath: () => root,
      runCommand: async (
        command: string,
        options: { background?: boolean },
      ) => {
        commandCalls.push(command)
        if (!options.background) resolveStopped?.()
        return {
          command,
          cwd: root,
          exitCode: options.background ? null : 0,
          signal: null,
          stdout: options.background ? 'game fixture ready' : '',
          stderr: '',
          durationMs: 1,
          timedOut: false,
          aborted: false,
          truncated: false,
          success: true,
          ...(options.background
            ? {
                backgroundProcess: {
                  taskId: 'game-running-test',
                  sessionId: 'game-host-test',
                  pid: 23456,
                  logPath: null,
                  ports: [5173],
                  reason: null,
                  terminateCommand: 'kill 23456',
                  forceTerminateCommand: 'kill -9 23456',
                  fallbackTerminateCommand: null,
                  requested: true,
                  autoStarted: false,
                },
              }
            : {}),
          verification: {
            kind: 'unknown',
            status: 'unknown',
            issues: [],
          },
        }
      },
    } as unknown as ToolContext['project']
    const browserRuntime = {
      presentPage: async () => ({}),
      openPage: async (
        _sessionId: string,
        context: { url: string },
      ) => {
        openedUrl = context.url
      },
      showPage: async () => ({}),
      closeSession: async () => {
        closeCalls += 1
      },
      evaluateScript: async () => ({
        ok: true,
        result: { ready: true, error: null },
      }),
    } as unknown as NonNullable<GameBuildArgs['browserRuntime']>
    const context = new DesktopGameToolContext()
    await context.attachStage('game-host-test', 1001)
    const running = context.buildGame(buildArgs(root, {
      browserRuntime,
      system: {
        canStartBackgroundCommands: () => true,
      } as GameBuildArgs['system'],
      project: workspace,
    }))

    await running.runtime.run({})
    assert.equal(running.runtime.isRunning(), true)
    assert.equal(
      new URL(openedUrl).origin,
      'http://127.0.0.1:5173',
    )

    project.dev.server = {
      ...project.dev.server,
      command: 'bun run dev:refreshed',
    }
    await writeFile(projectPath, JSON.stringify(project))
    const refreshed = context.buildGame(buildArgs(root, {
      browserRuntime,
      system: {
        canStartBackgroundCommands: () => true,
      } as GameBuildArgs['system'],
      project: workspace,
    }))
    const rerun = await refreshed.runtime.run({})
    assert.equal(rerun.restarted, true)
    assert.deepEqual(commandCalls.slice(0, 3), [
      'bun run dev',
      'kill 23456',
      'bun run dev:refreshed',
    ])

    const revoked = context.buildGame(buildArgs(root, { project: workspace }))
    assert.equal(revoked.runtime.isAvailable(), false)
    await stopped
    assert.equal(closeCalls, 1)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

void test('isolates rebuilt runtime pages by capability generation', async () => {
  const firstRoot = await createGameProject()
  const secondRoot = await createGameProject()
  let releaseFirstStop: (() => void) | undefined
  const firstStopGate = new Promise<void>((resolve) => {
    releaseFirstStop = resolve
  })
  const openedSessionIds: string[] = []
  const closedSessionIds: string[] = []

  const enableReadyText = async (root: string): Promise<void> => {
    const projectPath = join(root, 'game.project.json')
    const project = JSON.parse(await readFile(projectPath, 'utf8')) as {
      dev: { server: { readyText?: string } }
    }
    project.dev.server.readyText = 'game fixture ready'
    await writeFile(projectPath, JSON.stringify(project))
  }
  const workspaceFor = (
    root: string,
    pid: number,
    stopGate?: Promise<void>
  ): ToolContext['project'] =>
    ({
      getRootPath: () => root,
      runCommand: async (command: string, options: { background?: boolean }) => {
        if (!options.background) await stopGate
        return {
          command,
          cwd: root,
          exitCode: options.background ? null : 0,
          signal: null,
          stdout: options.background ? 'game fixture ready' : '',
          stderr: '',
          durationMs: 1,
          timedOut: false,
          aborted: false,
          truncated: false,
          success: true,
          ...(options.background
            ? {
                backgroundProcess: {
                  taskId: `game-generation-${pid}`,
                  sessionId: 'game-host-test',
                  pid,
                  logPath: null,
                  ports: [5173],
                  reason: null,
                  terminateCommand: `kill ${pid}`,
                  forceTerminateCommand: `kill -9 ${pid}`,
                  fallbackTerminateCommand: null,
                  requested: true,
                  autoStarted: false,
                },
              }
            : {}),
          verification: {
            kind: 'unknown',
            status: 'unknown',
            issues: [],
          },
        }
      },
    }) as unknown as ToolContext['project']
  const browserRuntime = {
    presentPage: async () => ({}),
    openPage: async (sessionId: string) => {
      openedSessionIds.push(sessionId)
    },
    showPage: async () => ({}),
    closeSession: async (sessionId: string) => {
      closedSessionIds.push(sessionId)
    },
    evaluateScript: async () => ({
      ok: true,
      result: { ready: true, error: null },
    }),
  } as unknown as NonNullable<GameBuildArgs['browserRuntime']>
  const system = {
    canStartBackgroundCommands: () => true,
  } as GameBuildArgs['system']

  try {
    await Promise.all([enableReadyText(firstRoot), enableReadyText(secondRoot)])
    const context = new DesktopGameToolContext()
    await context.attachStage('game-host-test', 1001)
    const first = context.buildGame(
      buildArgs(firstRoot, {
        browserRuntime,
        system,
        project: workspaceFor(firstRoot, 41001, firstStopGate),
      })
    )
    await first.runtime.run({})

    const second = context.buildGame(
      buildArgs(secondRoot, {
        browserRuntime,
        system,
        project: workspaceFor(secondRoot, 41002),
      })
    )
    await second.runtime.run({})
    releaseFirstStop?.()

    for (let attempt = 0; attempt < 20 && closedSessionIds.length === 0; attempt += 1) {
      await new Promise<void>((resolve) => setTimeout(resolve, 0))
    }
    assert.equal(openedSessionIds.length, 2)
    assert.notEqual(openedSessionIds[0], openedSessionIds[1])
    assert.equal(closedSessionIds[0], openedSessionIds[0])
    assert.notEqual(closedSessionIds[0], openedSessionIds[1])
    await context.disposeAll()
  } finally {
    releaseFirstStop?.()
    await Promise.all([
      rm(firstRoot, { recursive: true, force: true }),
      rm(secondRoot, { recursive: true, force: true }),
    ])
  }
})
