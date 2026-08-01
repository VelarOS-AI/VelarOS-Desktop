/**
 * 开跑体检的**单一判据**：一份 readiness 事实 → 一列可渲染的体检行 + 「能不能启动」。
 *
 * 放在这里而不是各组件里，是因为工具条（要不要显示启动键）和空态（要不要说明缺什么）必须
 * 用同一条判据。两处各判一次的那一版，必然出现「清单说都通过、按钮却不出现」的自相矛盾。
 *
 * `main` 只送布尔与 id，措辞全在这里映射成 i18n 键——单语文案不许从主进程流出来。
 *
 * ## 本轮判决：体检不许比运行门更严
 * 上一版这里自己判了一条「工程根必须有 package.json」，而主进程的开跑门
 * （`assertDevCommandRunnable`）对不认识的命令形态一律放行。于是工程写
 * `python3 -m http.server 5173` 时，舞台把启动键永久藏起来、改摆一句「这个工程现在跑不起来」，
 * 而同一条命令走 `game_run` 照常 spawn——两处判据分叉。现在 dev 命令那一档的判词整个由主进程
 * 的同一个函数产出（{@link GameStageDevCommandCheck}），这里只把它翻成一行字。
 */
import { isNotNull } from '@velaros-ai/core'

import type {
  GameStageDevCommandCheck,
  GameStageProjectManifestState,
  GameStageReadiness,
} from '@velaros/ipc'

import type { MessageKey } from '@/i18n'

/** `warn` 不拦启动：它是「可能要先做点什么」，不是「注定失败」。 */
type GameStageCheckState = 'pass' | 'fail' | 'warn'

export interface GameStageCheckRow {
  readonly id: string
  readonly labelKey: MessageKey
  readonly params?: Readonly<Record<string, string>>
  readonly state: GameStageCheckState
}

/**
 * @param activeSceneId 这次启动真正会开的那一幕（用户选的，或工程入口）。体检拿它而不是
 * `readiness.hasEntryScene`，是因为**运行门也拿它**：工程没声明 entryScene 但人在工具条里
 * 选了一幕时，`game_run` 是跑得起来的，此时把启动键藏掉就是又一次「比运行门更严」。
 */
export function resolveGameStageChecks(
  readiness: GameStageReadiness,
  activeSceneId: Nullable<string>
): readonly GameStageCheckRow[] {
  return [
    toProjectManifestRow(readiness.projectManifest),
    {
      id: 'entry-scene',
      labelKey: 'workspace.gameStageCheckEntryScene',
      state: isNotNull(activeSceneId) ? 'pass' : 'fail',
    },
    ...(isNotNull(readiness.devCommand) ? [toDevCommandRow(readiness.devCommand)] : []),
    // 依赖那一行只在「工程自己声明了包管理器脚本」时才有意义；走宿主内置静态服务时
    // main 送 null，整行不渲染（缺席不用占位表达，与调试抽屉同一套诚实标准）。
    ...(isNotNull(readiness.hasNodeModules)
      ? [
          {
            id: 'node-modules',
            labelKey: 'workspace.gameStageCheckNodeModules' as const,
            state: readiness.hasNodeModules ? ('pass' as const) : ('warn' as const),
          },
        ]
      : []),
    {
      id: 'runtime-host',
      labelKey: 'workspace.gameStageCheckRuntimeHost',
      state: readiness.hasRuntimeHost ? 'pass' : 'fail',
    },
  ]
}

/**
 * 清单那一行的三档判词。
 *
 * `unreadable` 与 `missing` 都拦启动，但**说的不是同一句话、给的不是同一个下一步**：
 * 前者是「清单在，读不出来，去修它」，后者才是「还没有工程，去建一份」。上一版把两者
 * 压成同一个布尔，于是少一个逗号的工程被舞台判成「还没有游戏工程」——事实错了，
 * 给出的下一步也做不成。
 */
function toProjectManifestRow(manifest: GameStageProjectManifestState): GameStageCheckRow {
  const id = 'project-manifest'
  switch (manifest) {
    case 'ready':
      return { id, labelKey: 'workspace.gameStageCheckProjectManifest', state: 'pass' }
    case 'unreadable':
      return { id, labelKey: 'workspace.gameStageCheckProjectManifestBroken', state: 'fail' }
    case 'missing':
      return { id, labelKey: 'workspace.gameStageCheckProjectManifest', state: 'fail' }
  }
}

/** 六档判词逐一对应一行字；放行档一律不判红（体检不是权限门）。 */
function toDevCommandRow(check: GameStageDevCommandCheck): GameStageCheckRow {
  const id = 'dev-command'
  switch (check.kind) {
    case 'builtin-host':
      // 最常见的一档：工程只出清单，宿主自己起一份自带运行时的 loopback 静态服务。
      // 没有命令可跑，也就没有「命令跑不起来」这回事——永远放行。
      return { id, labelKey: 'workspace.gameStageCheckDevBuiltinHost', state: 'pass' }
    case 'not-package-script':
      return { id, labelKey: 'workspace.gameStageCheckDevCommandFree', state: 'pass' }
    case 'script-present':
      return {
        id,
        labelKey: 'workspace.gameStageCheckDevScript',
        params: { script: check.script },
        state: 'pass',
      }
    case 'scripts-unknown':
      return {
        id,
        labelKey: 'workspace.gameStageCheckDevScriptUnknown',
        params: { script: check.script },
        state: 'warn',
      }
    case 'package-manifest-missing':
      return {
        id,
        labelKey: 'workspace.gameStageCheckPackageManifestMissing',
        params: { script: check.script },
        state: 'fail',
      }
    case 'script-missing':
      return {
        id,
        labelKey: 'workspace.gameStageCheckDevScriptMissing',
        params: { script: check.script, available: check.available.join('、') },
        state: 'fail',
      }
  }
}

export function canStartGameStage(rows: readonly GameStageCheckRow[]): boolean {
  return rows.every((row) => row.state !== 'fail')
}
