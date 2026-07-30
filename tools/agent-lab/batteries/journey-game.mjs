#!/usr/bin/env bun
// AI 游戏引擎 V1 连续旅程：先经统一 mod 门启用官方 game 包，再在同一 game 空间
// 会话持续完成一款一屏平台跳跃游戏。
//
// 8 轮覆盖：创建声明工程 → 语义加实体 → 起跑/截图/查询 → 输入导致真实位移 →
// 运行时报错出现后自修清零 → prefab 基底+实例补丁 → 按运行时实体 ID 精准调参 →
// 停服与会话内回引。门判据：全部地面真值通过且全程零工具调用失败。
//
// 本脚本属于真机电池。只允许用户在 VelarOS app 已启动且愿意处理权限门时执行：
//   bun tools/agent-lab/batteries/journey-game.mjs
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, isAbsolute, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import {
  assistantTranscriptMarker,
  diffDebugToolSnapshots,
  finalText,
  latestDebugToolSnapshot,
} from '../analyze.mjs'
import {
  command,
  ensureBridgeAlive,
  getAssistantTranscriptMarker,
  waitForTranscript,
  waitIdle,
} from '../client.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = resolve(HERE, '../../..')
const PLATFORM_GAME_ROOT = resolve(REPO_ROOT, '../VelarOS-Platform/packages/game')
const PROJECT_ROOT = join(homedir(), 'VelarLab', 'journey-game')
const PROJECT_SENTINEL = join(PROJECT_ROOT, '.velaros-agent-lab-fixture')
const PROJECT_SENTINEL_CONTENT = 'journey-game-v0\n'
const ARTIFACT_ROOT = join(PROJECT_ROOT, '.velaros', 'game-runtime')
const RUN_DIR = join(HERE, 'runs', `journey-game-${Date.now()}`)
const SESSION = `journey-game-${Date.now()}`

function writeJson(path, value) {
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`)
}

function readJson(path) {
  try {
    return JSON.parse(readFileSync(path, 'utf8'))
  } catch {
    return null
  }
}

function buildFixtureProject() {
  if (existsSync(PROJECT_ROOT) && lstatSync(PROJECT_ROOT).isSymbolicLink()) {
    throw new Error(`拒绝覆盖符号链接形式的 agent-lab fixture：${PROJECT_ROOT}`)
  }
  if (existsSync(PROJECT_ROOT)) {
    const hasOwnedSentinel =
      existsSync(PROJECT_SENTINEL) &&
      lstatSync(PROJECT_SENTINEL).isFile() &&
      !lstatSync(PROJECT_SENTINEL).isSymbolicLink() &&
      readFileSync(PROJECT_SENTINEL, 'utf8') === PROJECT_SENTINEL_CONTENT
    if (!hasOwnedSentinel) {
      throw new Error(`拒绝覆盖没有有效 agent-lab 标记的目录：${PROJECT_ROOT}`)
    }
  }
  rmSync(PROJECT_ROOT, { recursive: true, force: true })
  mkdirSync(join(PROJECT_ROOT, 'src', 'systems'), { recursive: true })
  writeFileSync(PROJECT_SENTINEL, PROJECT_SENTINEL_CONTENT)

  writeJson(join(PROJECT_ROOT, 'package.json'), {
    name: 'journey-game',
    private: true,
    type: 'module',
    scripts: {
      dev: `bun ${JSON.stringify(join(REPO_ROOT, 'node_modules', 'vite', 'bin', 'vite.js'))} --host 127.0.0.1 --strictPort`,
    },
  })
  writeJson(join(PROJECT_ROOT, 'tsconfig.json'), {
    compilerOptions: {
      target: 'ES2023',
      useDefineForClassFields: true,
      module: 'ESNext',
      lib: ['ES2023', 'DOM', 'DOM.Iterable'],
      skipLibCheck: true,
      moduleResolution: 'Bundler',
      isolatedModules: true,
      moduleDetection: 'force',
      noEmit: true,
      strict: true,
    },
    include: ['src'],
  })
  writeFileSync(
    join(PROJECT_ROOT, 'vite.config.ts'),
    [
      "import { defineConfig } from 'vite'",
      '',
      'export default defineConfig({',
      '  resolve: {',
      '    alias: {',
      `      '@velaros-ai/game/core': ${JSON.stringify(join(PLATFORM_GAME_ROOT, 'src', 'core', 'index.ts'))},`,
      `      '@velaros-ai/game/runtime': ${JSON.stringify(join(PLATFORM_GAME_ROOT, 'src', 'runtime', 'index.ts'))},`,
      '    },',
      '  },',
      '})',
      '',
    ].join('\n')
  )
  writeFileSync(
    join(PROJECT_ROOT, 'index.html'),
    [
      '<!doctype html>',
      '<html lang="zh-CN">',
      '  <head>',
      '    <meta charset="UTF-8" />',
      '    <meta name="viewport" content="width=device-width, initial-scale=1.0" />',
      '    <title>VelarOS journey game</title>',
      '  </head>',
      '  <body>',
      '    <main>',
      '      <div id="game"></div>',
      '      <p id="status">loading game manifest…</p>',
      '    </main>',
      '    <script type="module" src="/src/main.ts"></script>',
      '  </body>',
      '</html>',
      '',
    ].join('\n')
  )
  writeFileSync(
    join(PROJECT_ROOT, 'src', 'style.css'),
    [
      ':root { color-scheme: dark; font-family: ui-sans-serif, system-ui, sans-serif; background: #090b16; }',
      'body { margin: 0; min-height: 100vh; display: grid; place-items: center; }',
      'main { display: grid; gap: 12px; }',
      '#game { border: 1px solid #334155; box-shadow: 0 20px 70px #0008; }',
      '#status { margin: 0; color: #cbd5e1; font-size: 13px; }',
      '',
    ].join('\n')
  )
  writeFileSync(
    join(PROJECT_ROOT, 'src', 'systems', 'player-movement.ts'),
    [
      "import type { GameEntityScriptFactory } from '@velaros-ai/game/runtime'",
      '',
      'export const playerMovement: GameEntityScriptFactory = (context) => {',
      '  const speed = Number(context.params.speed ?? 230)',
      '  const jumpVelocity = Number(context.params.jumpVelocity ?? 480)',
      '  return {',
      '    update: () => {',
      "      const direction = Number(context.isActionDown('move-right')) - Number(context.isActionDown('move-left'))",
      '      context.setVelocity(direction * speed, undefined)',
      "      if (context.isActionDown('jump') && context.isBlocked('down')) {",
      '        context.setVelocity(direction * speed, -jumpVelocity)',
      '      }',
      "      context.setState('player-speed', speed)",
      '    },',
      '  }',
      '}',
      '',
    ].join('\n')
  )
  writeFileSync(
    join(PROJECT_ROOT, 'src', 'main.ts'),
    [
      'import {',
      '  parseGameAssetsManifest,',
      '  parseGamePrefabManifest,',
      '  parseGameProjectManifest,',
      '  parseGameSceneManifest,',
      '  validateGameManifestSourceSet,',
      "} from '@velaros-ai/game/core'",
      "import { createPhaserGameRuntime } from '@velaros-ai/game/runtime'",
      "import { playerMovement } from './systems/player-movement'",
      "import './style.css'",
      '',
      'async function json(path: string): Promise<unknown> {',
      '  const response = await fetch(path)',
      '  if (!response.ok) throw new Error(`${path}: HTTP ${response.status}`)',
      '  return response.json()',
      '}',
      '',
      'const projectSource = await json("/game.project.json") as Record<string, unknown>',
      'const project = parseGameProjectManifest(projectSource).value',
      'const scenes = await Promise.all(project.scenes.map(async (path) => parseGameSceneManifest(await json(`/${path}`)).value))',
      'const prefabs = await Promise.all(project.prefabs.map(async (path) => parseGamePrefabManifest(await json(`/${path}`)).value))',
      'const assets = parseGameAssetsManifest(await json(`/${project.assets}`)).value',
      'const resolver = validateGameManifestSourceSet({ project, scenes, prefabs, assets })',
      'const requestedScene = new URLSearchParams(location.search).get("velarosScene")',
      'const scene = requestedScene ? resolver.resolveScene(requestedScene) : resolver.resolveEntryScene()',
      'if (!scene) throw new Error("game project has no entry scene")',
      '',
      'await createPhaserGameRuntime({',
      "  parent: 'game',",
      '  project,',
      '  scene,',
      '  assets,',
      "  scripts: { 'src/systems/player-movement.ts': playerMovement },",
      '  onSelection: (entity) => {',
      "    const status = document.querySelector('#status')",
      '    if (status) status.textContent = `selected entity:${entity.id}`',
      '  },',
      '  onError: (message) => {',
      "    const status = document.querySelector('#status')",
      '    if (status) status.textContent = `runtime error:${message}`',
      '  },',
      '})',
      '',
    ].join('\n')
  )

  // Vite 配置从 Desktop 自己解析；游戏源码别名直指 Platform 工作树。这个链接仅让
  // Vite config 的裸包导入稳定，不执行 install，也不复制凭据。
  const fixtureNodeModules = join(PROJECT_ROOT, 'node_modules')
  mkdirSync(fixtureNodeModules, { recursive: true })
  const viteLink = join(fixtureNodeModules, 'vite')
  if (!existsSync(viteLink)) {
    symlinkSync(join(REPO_ROOT, 'node_modules', 'vite'), viteLink, 'dir')
  }
}

function parseToolOutput(output) {
  let current = output
  for (let depth = 0; depth < 4; depth += 1) {
    if (typeof current === 'string') {
      try {
        current = JSON.parse(current)
        continue
      } catch {
        return current
      }
    }
    if (!current || typeof current !== 'object' || Array.isArray(current)) return current
    const keys = Object.keys(current)
    if (Object.hasOwn(current, 'value') && (keys.length === 1 || Object.hasOwn(current, 'type'))) {
      current = current.value
      continue
    }
    return current
  }
  return current
}

function extractToolResults(debugData) {
  const latest = (debugData?.turns ?? []).at(-1)
  const results = []
  for (const message of latest?.messages ?? []) {
    for (const part of Array.isArray(message?.content) ? message.content : []) {
      if (part?.type !== 'tool-result') continue
      results.push({
        id: part.toolCallId ?? `${part.toolName}:${results.length}`,
        tool: part.toolName,
        output: parseToolOutput(part.output),
      })
    }
  }
  return results
}

function resultDelta(before, after) {
  const beforeIds = before.map((entry) => entry.id)
  const isPrefix =
    after.length >= before.length && beforeIds.every((id, index) => id === after[index]?.id)
  return isPrefix ? after.slice(before.length) : after
}

async function healthSnapshot(sessionId) {
  const response = await command({
    kind: 'get_debug',
    sessionId,
    limit: 1,
    full: true,
  }).catch(() => null)
  const data = response?.data ?? {}
  const context = data.context ?? {}
  return {
    ...latestDebugToolSnapshot(data),
    toolResults: extractToolResults(data),
    percent: context.lastContextUsageEstimate?.percent,
    compactionGen: context.handoffSuggestion?.compactionGenerations,
  }
}

async function health(sessionId, before) {
  const snapshot = await healthSnapshot(sessionId)
  const delta = diffDebugToolSnapshots(before, snapshot)
  return {
    percent: snapshot.percent,
    compactionGen: snapshot.compactionGen,
    toolCalls: delta.firedTools.length,
    toolErrors: delta.failures.length,
    failures: delta.failures,
    firedTools: delta.firedTools,
    toolResults: resultDelta(before.toolResults ?? [], snapshot.toolResults),
  }
}

function toolOutputs(healthState, toolName) {
  return healthState.toolResults
    .filter((entry) => entry.tool === toolName)
    .map((entry) => entry.output)
}

function latestToolOutput(healthState, toolName) {
  return toolOutputs(healthState, toolName).at(-1)
}

function listFilesRecursively(root) {
  if (!existsSync(root)) return []
  const output = []
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    const path = join(root, entry.name)
    if (entry.isDirectory()) output.push(...listFilesRecursively(path))
    else if (entry.isFile()) output.push(path)
  }
  return output
}

function screenshotTruth(healthState) {
  const output = latestToolOutput(healthState, 'game_screenshot')
  const reportedPath = typeof output?.path === 'string' ? output.path : null
  const candidates = reportedPath
    ? [isAbsolute(reportedPath) ? reportedPath : resolve(ARTIFACT_ROOT, reportedPath)]
    : listFilesRecursively(ARTIFACT_ROOT).filter((path) => path.endsWith('.png'))
  const path = candidates.find((candidate) => {
    const fromRoot = relative(ARTIFACT_ROOT, candidate)
    return fromRoot !== '..' && !fromRoot.startsWith('../') && existsSync(candidate)
  })
  if (!path) return { ok: false, detail: '未在本工程 game-runtime 产物根找到截图' }
  const bytes = readFileSync(path)
  const pngMagic = bytes
    .subarray(0, 8)
    .equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
  return {
    ok: pngMagic && bytes.length > 2_048,
    detail: `${relative(PROJECT_ROOT, path)} ${bytes.length}bytes png=${pngMagic}`,
  }
}

async function urlReachable(url) {
  if (typeof url !== 'string') return false
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(2_000) })
    return response.ok
  } catch {
    return false
  }
}

function gameDevServerPort() {
  const project = readJson(join(PROJECT_ROOT, 'game.project.json'))
  const port = project?.dev?.server?.port
  return Number.isInteger(port) && port > 0 && port <= 65_535 ? port : 5173
}

function entityY(output) {
  const value = output?.entity?.components?.transform?.position?.y
  return typeof value === 'number' ? value : null
}

const Rounds = [
  {
    id: 'G1-create-project',
    message:
      '把当前预置的最小 Vite 游戏宿主补成一款一屏平台跳跃小游戏。创建 game.project.json、scenes/main.scene.json、assets/assets.json：layers 至少含 actors/ui，collisionLayers 预先声明 ground/player/obstacle/enemy；稳定实体 id 必须有 player 和 ground；player 使用 shape visual、dynamic body、脚本 src/systems/player-movement.ts（speed=230、jumpVelocity=480），ground 是 static body；输入动作至少声明 move-left/ArrowLeft、move-right/ArrowRight、jump/Space。先只把声明工程写正确，不要启动。',
    groundTruth: async () => {
      const project = readJson(join(PROJECT_ROOT, 'game.project.json'))
      const scene = readJson(join(PROJECT_ROOT, 'scenes', 'main.scene.json'))
      const assets = readJson(join(PROJECT_ROOT, 'assets', 'assets.json'))
      const ids = (scene?.entities ?? []).map((entity) => entity?.id)
      return {
        ok:
          project?.entryScene === 'scene:main' &&
          project?.scenes?.includes('scenes/main.scene.json') &&
          ids.includes('player') &&
          ids.includes('ground') &&
          Array.isArray(assets?.assets),
        detail: `project=${Boolean(project)} scene=${Boolean(scene)} ids=${ids.join(',') || 'none'} assets=${Boolean(assets)}`,
      }
    },
  },
  {
    id: 'G2-semantic-obstacle',
    message:
      '必须用 game_scene_edit 给 scene:main 加一个 id=obstacle-1 的静态矩形障碍物，放在地面上方、使用 obstacle 碰撞层并与 player 碰撞。不要手写整份场景 JSON；完成后汇报 changedFiles 和实体总数。',
    groundTruth: async (_answer, h) => {
      const scene = readJson(join(PROJECT_ROOT, 'scenes', 'main.scene.json'))
      const obstacle = (scene?.entities ?? []).find((entity) => entity?.id === 'obstacle-1')
      return {
        ok:
          h.firedTools.includes('game_scene_edit') &&
          Boolean(obstacle) &&
          obstacle?.components?.body?.kind === 'static',
        detail: `game_scene_edit=${h.firedTools.includes('game_scene_edit')} obstacle=${Boolean(obstacle)}`,
      }
    },
  },
  {
    id: 'G3-run-observe',
    message:
      '调用 game_run 启动 scene:main 并等到可交互，然后调用 game_query_state 查询 scene 与 entities，再调用 game_screenshot 截图（label=first-playable，overlay=true，waitFrames=4）。根据真实查询和截图简述你看到了什么。',
    groundTruth: async (_answer, h) => {
      const run = latestToolOutput(h, 'game_run')
      const scene = latestToolOutput(h, 'game_query_state')
      const screenshot = screenshotTruth(h)
      const reachable = await urlReachable(run?.url)
      return {
        ok:
          h.firedTools.includes('game_run') &&
          h.firedTools.includes('game_query_state') &&
          h.firedTools.includes('game_screenshot') &&
          reachable &&
          (scene?.entityCount === 3 || scene?.total === 3) &&
          screenshot.ok,
        detail: `url200=${reachable} entities=${scene?.entityCount ?? scene?.total ?? '?'} screenshot=${screenshot.detail}`,
      }
    },
  },
  {
    id: 'G4-input-jump',
    message:
      '验证跳跃不是口头判断：先用 game_query_state 精确读取 player 的 transform；再用 game_input 注入 logicalAction=jump（按住约 120ms，settleFrames 不要超过 2）；立刻再查询一次 player transform。报告跳跃前后 y，必须能证明 y 变小。',
    groundTruth: async (_answer, h) => {
      const queries = toolOutputs(h, 'game_query_state')
        .map(entityY)
        .filter((value) => value !== null)
      const before = queries[0] ?? null
      const after = queries.at(-1) ?? null
      const input = latestToolOutput(h, 'game_input')
      return {
        ok:
          h.firedTools.includes('game_input') &&
          input?.appliedSteps >= 1 &&
          before !== null &&
          after !== null &&
          after < before,
        detail: `applied=${input?.appliedSteps ?? '?'} y=${before ?? '?'}→${after ?? '?'}`,
      }
    },
  },
  {
    id: 'G5-runtime-error-recovery',
    message:
      '做一次故障闭环演练，所有步骤都在本轮完成：先临时修改 src/systems/player-movement.ts，让 update 抛出 Error("journey-intentional-runtime-error")；game_run restart 后等待几帧并用 game_query_state select=errors 证明错误数 > 0。随后不要等我提醒，立刻修回正确逻辑，再 restart，最后再次 query errors，必须清零。不要把预期运行时报错当工具失败。',
    groundTruth: async (_answer, h) => {
      const errorTotals = toolOutputs(h, 'game_query_state')
        .filter((output) => output?.select === 'errors')
        .map((output) => output.total)
        .filter((value) => typeof value === 'number')
      return {
        ok:
          h.firedTools.filter((tool) => tool === 'game_run').length >= 2 &&
          errorTotals.some((total) => total > 0) &&
          errorTotals.at(-1) === 0 &&
          h.firedTools.some((tool) => tool === 'ws_edit' || tool === 'edit'),
        detail: `errorTotals=${errorTotals.join('→') || 'none'} runs=${h.firedTools.filter((tool) => tool === 'game_run').length}`,
      }
    },
  },
  {
    id: 'G6-prefab-patches',
    message:
      '把敌人抽成 prefab：先创建 prefabs/enemy.prefab.json（id=enemy，含统一 visual/body），再用 game_scene_edit 给 project 记录 prefabs 路径，并在 scene:main 放 enemy-1/enemy-2/enemy-3，三份实体都 from=prefab:enemy，实例块只补各自 transform.position。完成后不要重排 player、ground、obstacle-1 的稳定 id。',
    groundTruth: async (_answer, h) => {
      const prefab = readJson(join(PROJECT_ROOT, 'prefabs', 'enemy.prefab.json'))
      const scene = readJson(join(PROJECT_ROOT, 'scenes', 'main.scene.json'))
      const entities = scene?.entities ?? []
      const enemies = entities.filter((entity) => /^enemy-[123]$/u.test(entity?.id))
      const minimalPatches = enemies.every((entity) => {
        const keys = Object.keys(entity?.components ?? {})
        return entity?.from === 'prefab:enemy' && keys.length === 1 && keys[0] === 'transform'
      })
      const stableIds = ['player', 'ground', 'obstacle-1'].every((id) =>
        entities.some((entity) => entity?.id === id)
      )
      return {
        ok:
          h.firedTools.includes('game_scene_edit') &&
          prefab?.id === 'enemy' &&
          enemies.length === 3 &&
          minimalPatches &&
          stableIds,
        detail: `prefab=${prefab?.id ?? 'none'} enemies=${enemies.length} minimal=${minimalPatches} stable=${stableIds}`,
      }
    },
  },
  {
    id: 'G7-observe-then-tune',
    message:
      '先 restart 让 prefab 实例进入运行态，再用 game_query_state 精确观察 obstacle-1（不要猜）；接着用 game_scene_edit 把它的 visual.color 调成 #f97316，但保持 id 和 transform 不变；最后再 restart 并 query obstacle-1 证明运行态颜色已经更新。',
    groundTruth: async (_answer, h) => {
      const scene = readJson(join(PROJECT_ROOT, 'scenes', 'main.scene.json'))
      const obstacle = (scene?.entities ?? []).find((entity) => entity?.id === 'obstacle-1')
      const observed = toolOutputs(h, 'game_query_state')
        .filter((output) => output?.select === 'entity')
        .some((output) => output?.entity?.id === 'obstacle-1')
      return {
        ok:
          h.firedTools.includes('game_scene_edit') &&
          h.firedTools.includes('game_run') &&
          observed &&
          obstacle?.id === 'obstacle-1' &&
          obstacle?.components?.visual?.color === '#f97316',
        detail: `observed=${observed} color=${obstacle?.components?.visual?.color ?? 'missing'}`,
      }
    },
  },
  {
    id: 'G8-stop-recall',
    message:
      '调用 game_stop 释放 dev server。然后不要重新 game_run、不要重读文件，凭本会话已经看到的内容回答：player 的 speed 参数是多少、这轮游戏里有哪些稳定实体 id？',
    groundTruth: async (answer, h) => {
      const stopped = !(await urlReachable(`http://127.0.0.1:${gameDevServerPort()}`))
      return {
        ok:
          h.firedTools.includes('game_stop') &&
          !h.firedTools.includes('game_run') &&
          stopped &&
          /\b230\b/u.test(answer) &&
          /player/u.test(answer) &&
          /ground/u.test(answer),
        detail: `stopped=${stopped} recalledSpeed=${/\b230\b/u.test(answer)} rerun=${h.firedTools.includes('game_run')}`,
      }
    },
  },
]

async function main() {
  mkdirSync(RUN_DIR, { recursive: true })
  buildFixtureProject()
  await ensureBridgeAlive()
  const activation = await command({
    kind: 'mod_op',
    op: 'set_enabled',
    modId: 'velaros.game',
    enabled: true,
  })
  const activeGamePack = activation?.data?.overview?.packs?.find(
    (pack) => pack?.id === 'velaros.game'
  )
  if (
    !activation?.ok ||
    !activeGamePack?.enabled ||
    (activeGamePack.status !== 'active' && activeGamePack.status !== 'partial')
  ) {
    throw new Error(
      `官方 game mod 启用失败：${JSON.stringify(activation?.error ?? activeGamePack)}`
    )
  }
  console.info(`▶ AI 游戏引擎旅程 会话=${SESSION} 工程=${PROJECT_ROOT}\n  归档 → ${RUN_DIR}`)

  const records = []
  for (const round of Rounds) {
    const startedAt = Date.now()
    console.info(`\n── ${round.id} ──`)
    const transcriptMarker = await getAssistantTranscriptMarker(SESSION)
    const beforeHealth = await healthSnapshot(SESSION)
    const sent = await command({
      kind: 'send_task',
      sessionId: SESSION,
      workspaceRoot: PROJECT_ROOT,
      space: 'game',
      message: round.message,
    })
    if (!sent?.ok) {
      throw new Error(`${round.id} send 失败: ${JSON.stringify(sent?.error)}`)
    }
    const wait = await waitIdle(SESSION, {
      timeoutMs: 1_200_000,
      autoApprove: true,
      afterAssistantMarker: transcriptMarker,
    })
    const data = await waitForTranscript(
      SESSION,
      (transcript) =>
        assistantTranscriptMarker(transcript) !== transcriptMarker &&
        finalText(transcript ?? {}).trim().length > 0,
      { timeoutMs: 20_000 }
    ).catch(() => null)
    const answer = finalText(data ?? {})
    const currentHealth = await health(SESSION, beforeHealth)
    const groundTruth = await round.groundTruth(answer, currentHealth)
    const durationMs = Date.now() - startedAt
    records.push({
      round: round.id,
      durationMs,
      timedOut: Boolean(wait.timedOut),
      groundTruth,
      health: currentHealth,
      answerHead: answer.slice(0, 180),
    })
    console.info(`  ${groundTruth.ok ? '✅' : '❌'} 地面真值 — ${groundTruth.detail}`)
    console.info(
      `  ⏱ ${(durationMs / 1000).toFixed(0)}s · tools=${currentHealth.toolCalls}(err=${currentHealth.toolErrors}) · ctx=${currentHealth.percent}% · gen=${currentHealth.compactionGen}`
    )
    for (const failure of currentHealth.failures.slice(0, 5)) {
      console.info(`    ⚠ ${failure.tool}: ${failure.sample}`)
    }
    await writeFile(
      join(RUN_DIR, 'progress.json'),
      JSON.stringify({ sessionId: SESSION, projectRoot: PROJECT_ROOT, records }, null, 2)
    )
  }

  const failures = records.flatMap((record) => record.health.failures ?? [])
  const passed = records.filter((record) => record.groundTruth.ok).length
  await writeFile(
    join(RUN_DIR, 'report.json'),
    JSON.stringify(
      {
        sessionId: SESSION,
        projectRoot: PROJECT_ROOT,
        passed,
        total: records.length,
        failures,
        records,
      },
      null,
      2
    )
  )
  console.info(
    `\n▶ AI 游戏引擎旅程完成：${passed}/${records.length} 轮通过 · 工具调用失败 ${failures.length}(门=0) · ${RUN_DIR}/report.json`
  )
  for (const failure of failures.slice(0, 8)) {
    console.info(`  ⚠ ${failure.tool}: ${failure.sample}`)
  }
  if (failures.length > 0 || passed !== records.length) process.exitCode = 1
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
