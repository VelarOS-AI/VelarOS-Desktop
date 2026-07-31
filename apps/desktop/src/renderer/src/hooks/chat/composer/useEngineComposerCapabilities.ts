/**
 * 外部引擎会话的输入区能力视图模型：静态声明 + 运行态模型目录。
 *
 * ## 判决：输入区**查表渲染**，不写 `engineId === 'codex' ? … : …`
 * 每接一个引擎都回头改 `composer` 是本轮反复栽的形态（「抄一份闭集，它不跟着注册表长」）。
 * 所以引擎在 `main` 侧自报能力声明（`EngineDescriptor.composer`），这里只把它搬成视图模型。
 * 加一个新控件位的顺序是：`main` 的控件闭集加一位 → 需要它的引擎声明它 → 这里自动出现。
 *
 * ## 为什么两次请求
 * 静态声明同步可得（纯数据），模型目录要真去问引擎（可能起进程、可能未登录）。合成一次请求
 * 就等于让每次打开输入区都赌一次 CLI 启动。目录取不到时 `available === false`，
 * 模型与推理档两格整格不渲染——**不回落到本地型号表**，那会显示引擎其实没有的型号。
 *
 * ## 为什么状态是判别联合，不是 `X | null`（第四轮 ⑥）
 * 上一版两跳共用一个 `{ capabilities, catalog: Nullable<…> }`：第一跳回来时 `catalog` 是 `null`，
 * 第二跳才带目录。而 `claude` 的目录探测会**起一次 CLI 进程**（SDK 没有「不起会话只查目录」的入口），
 * 那几秒里 `catalog === null` 与「问过了、问不到」完全同形——渲染层因此把**加载中**画成了
 * 「`Claude Code` / 模型目录不可用」，几秒后自己变成正常型号。
 *
 * 「还没问到」和「问不到」是两件事，所以用两个取值表达；渲染层对 `status` 走穷尽 `switch`
 * （`const unknown: never = …` 收尾），把「加载态被渲染成失败态」变成**编译期不可能**。
 */
import { useEffect, useState } from 'react'
import { isPresent } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'

import type {
  AgentEngineComposerCapabilities,
  AgentEngineId,
  AgentEngineModelCatalog,
} from '@velaros/ipc'

import { rendererIpc } from '@/ipc'

/**
 * 模型目录这一跳的两态。
 *
 * `resolved` 里的 `catalog.available` 才是「问到了没有」——「还在问」不许借用 `available: false`
 * 表达，那正是上一版把加载态画成失败态的根。
 */
type EngineModelCatalogState =
  | { status: 'loading' }
  | { status: 'resolved'; catalog: AgentEngineModelCatalog }

/** 声明已到达的状态（`resolveEngineComposerSelection` 只接受这一格：没声明就没有取值域可钳制）。 */
export interface EngineComposerCapabilitiesReadyState {
  status: 'ready'
  capabilities: AgentEngineComposerCapabilities
  catalog: EngineModelCatalogState
}

/**
 * 引擎输入区能力的四态。
 *
 *  - `idle`：**没在问**。不是引擎会话，或引擎启用门关着（门关着时这一跳必抛，刻意不发）。
 *  - `loading`：声明这一跳在飞。
 *  - `unavailable`：声明问不到（未注册的引擎 id / 门在这一跳之间被关掉）。
 *  - `ready`：声明已到，目录另有自己的两态。
 */
export type EngineComposerCapabilitiesState =
  | { status: 'idle' }
  | { status: 'loading' }
  | { status: 'unavailable'; reason: Nullable<string> }
  | EngineComposerCapabilitiesReadyState

export function useEngineComposerCapabilities(
  engineId: Nullable<AgentEngineId>
): EngineComposerCapabilitiesState {
  const [state, setState] = useState<EngineComposerCapabilitiesState>({ status: 'idle' })

  useEffect(() => {
    // **换引擎先清空**，不留上一个引擎的声明与型号目录。
    //
    // 判据（第三轮终验）：这个 hook 不按 sessionId 重挂，state 跨会话存活。上一版只在
    // `engineId` 缺席时清，于是从 codex 会话切到 claude-code 会话的那一提交里，输入区渲染的还是
    // codex 的控件与七个 codex 型号；更危险的是这段窗口里的自动发送（排队草稿抽干 / 转交种子
    // autorun 都在挂载后同一批 effect 里同步跑，先于那次 await 回来的 IPC），会把 codex 的
    // model id 发给 Claude Code。清空后首帧由引擎档的能力位撑住（Velar 控件仍是关的），
    // 覆盖项则整格缺席 → 引擎用自己的缺省，不会串台。
    if (!isPresent(engineId)) {
      setState({ status: 'idle' })
      return
    }
    setState({ status: 'loading' })
    let disposed = false
    void (async () => {
      const declaration =
        await rendererIpc.chat.agentEngine.readAgentEngineComposerCapabilities(engineId)
      if (disposed) return
      // 静态声明拿不到（引擎开关关着 / 未注册的 id）= 引擎会话本身没有输入区能力面。
      // 如实落 `unavailable`：**不许**与「还在问」同形，否则加载中会被画成失败。
      if (!declaration.ok) {
        setState({ status: 'unavailable', reason: AppError.getMessage(declaration.error) })
        return
      }
      const capabilities = declaration.data
      setState({ status: 'ready', capabilities, catalog: { status: 'loading' } })

      // 目录是慢的那一半：单独一跳，失败也只是少两格控件。
      const catalog = await rendererIpc.chat.agentEngine.listAgentEngineModels(engineId, false)
      if (disposed) return
      setState({
        status: 'ready',
        capabilities,
        catalog: catalog.ok
          ? { status: 'resolved', catalog: catalog.data }
          : {
              status: 'resolved',
              catalog: {
                engineId,
                available: false,
                reason: AppError.getMessage(catalog.error),
                models: [],
              },
            },
      })
    })()
    return () => {
      disposed = true
    }
  }, [engineId])

  return state
}
