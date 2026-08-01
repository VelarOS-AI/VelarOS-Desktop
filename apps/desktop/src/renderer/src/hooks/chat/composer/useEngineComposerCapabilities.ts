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
 *
 * ## 为什么状态是**派生**的，不是一格 `useState` 初值（第五轮 ⑤）
 * 上一版初值写死 `{ status: 'idle' }`，而把它改成 `loading` 的那句 `setState` 在 `useEffect` 里
 * （它跑在浏览器绘制之后）。于是启用门**开着**、打开一条 `claude` 引擎会话时，
 * 第一帧命中 `idle` 分支，摘要按钮副标题渲染「引擎已关闭」，下一帧才变成
 * 「正在读取引擎能力…」——`idle` 兼职表达了「不是引擎会话 / 门关着」与「挂载了但副作用还没跑」
 * 两件事，与第四轮判决 2（判别联合）是同构的病。
 *
 * 修法不是把初值改成 `loading`（那样 `engineId` 缺席时又要闪一帧「正在读取」，且切换引擎那一帧
 * 还会显示上一个引擎的已就绪状态），而是让**渲染值由 `engineId` 直接派生**：状态里存的是
 * 「哪个引擎问出来的什么」，`engineId` 对不上就是「这一格还没答案」。于是
 *  - `engineId` 缺席 ⇒ 恒 `idle`（这一格现在只表达它文档里写的那两种意思）；
 *  - 有 `engineId` 但还没有它的答案（首帧、换引擎那一帧）⇒ 恒 `loading`；
 * 两条都在**渲染期**成立，没有任何一帧要等副作用补救。「换引擎先清空」也因此从一条要靠副作用
 * 执行的纪律变成结构事实：另一个引擎的答案在类型上就取不出来。
 */
import { useEffect, useState } from 'react'
import { isPresent, Log } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'

import type {
  AgentEngineComposerCapabilities,
  AgentEngineId,
  AgentEngineModelCatalog,
} from '@velaros/ipc'

import { rendererIpc } from '@/ipc'

const log = Log.tag('EngineComposerCapabilities')

/**
 * 模型目录这一跳的三态。
 *
 * `resolved` 里的 `catalog.available` 才是「问到了没有」——「还在问」不许借用 `available: false`
 * 表达，那正是上一版把加载态画成失败态的根。
 *
 * `failed` 是第七轮 ② 补的第三态：**这一跳本地失败（门在两跳之间被关掉 / IPC 断 / 未注册的引擎
 * id）不是引擎的回答**。上一版在这里现造一个 `AgentEngineModelCatalog`，把 main 的成品单语
 * `AppError.message` 用 `sameAgentEngineText` 包成「多语」塞进 `reason`——那个原语的契约写明只收
 * 「引擎 / CLI 自己回报的一句话」，用它包 Velar 自己的中文既骗过了第五轮 ③ 刚立的类型门，
 * 也让 en-US 界面在模型菜单里渲染出一行中文。
 *
 * 现在这一态**不带正文**：引擎没说过话，就没有引擎的话可转述；界面那句由 renderer 自己的
 * i18n 键出（`chat.engineModelCatalogRequestFailed`），main 的原文进日志（开发面），不进界面。
 */
type EngineModelCatalogState =
  | { status: 'loading' }
  | { status: 'resolved'; catalog: AgentEngineModelCatalog }
  | { status: 'failed' }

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

/** 问出来的答案连同**它属于哪个引擎**；两格分不开，否则又要靠 effect 去清上一个引擎的残留。 */
interface ResolvedEngineCapabilities {
  engineId: AgentEngineId
  state: EngineComposerCapabilitiesState
}

/** 两个派生态是模块级常量：每帧新造一个对象会让下游 memo 全部失效。 */
const IdleCapabilitiesState: EngineComposerCapabilitiesState = { status: 'idle' }
const LoadingCapabilitiesState: EngineComposerCapabilitiesState = { status: 'loading' }

export function useEngineComposerCapabilities(
  engineId: Nullable<AgentEngineId>
): EngineComposerCapabilitiesState {
  const [resolved, setResolved] = useState<Nullable<ResolvedEngineCapabilities>>(null)

  useEffect(() => {
    if (!isPresent(engineId)) return
    let disposed = false
    void (async () => {
      const declaration =
        await rendererIpc.chat.agentEngine.readAgentEngineComposerCapabilities(engineId)
      if (disposed) return
      // 静态声明拿不到（引擎开关关着 / 未注册的 id）= 引擎会话本身没有输入区能力面。
      // 如实落 `unavailable`：**不许**与「还在问」同形，否则加载中会被画成失败。
      if (!declaration.ok) {
        setResolved({
          engineId,
          state: { status: 'unavailable', reason: AppError.getMessage(declaration.error) },
        })
        return
      }
      const capabilities = declaration.data
      setResolved({
        engineId,
        state: { status: 'ready', capabilities, catalog: { status: 'loading' } },
      })

      // 目录是慢的那一半：单独一跳，失败也只是少两格控件。
      const catalog = await rendererIpc.chat.agentEngine.listAgentEngineModels(engineId, false)
      if (disposed) return
      // 本地这一跳失败 ≠ 引擎回答「目录不可用」（后者带引擎自己写的多语 `reason`，照常走
      // `resolved`）。原文只进日志：它是 main 的成品单语 `AppError.message`，界面上那句由
      // renderer 的 i18n 键出（判据全文见 `EngineModelCatalogState`）。
      if (!catalog.ok)
        log.warn('引擎模型目录这一跳失败，输入区按本地失败态渲染', {
          engineId,
          reason: AppError.getMessage(catalog.error),
        })
      setResolved({
        engineId,
        state: {
          status: 'ready',
          capabilities,
          catalog: catalog.ok
            ? { status: 'resolved', catalog: catalog.data }
            : { status: 'failed' },
        },
      })
    })()
    return () => {
      disposed = true
    }
  }, [engineId])

  // 渲染期派生（判据见文件头「为什么状态是派生的」）：
  //  - 不是引擎会话 / 门关着 → `idle`，与 effect 跑没跑无关；
  //  - 有引擎但答案不属于它（首帧、换引擎那一帧）→ `loading`，不会漏出上一个引擎的声明与型号目录。
  //
  // 后一条同时是第三轮终验那条纪律的结构化：这个 hook 不按 sessionId 重挂、state 跨会话存活，
  // 从 codex 会话切到 claude-code 会话时若还能取出 codex 的答案，那段窗口里的自动发送
  // （排队草稿抽干 / 转交种子 autorun 都在挂载后同一批 effect 里跑，先于那次 await 回来的 IPC）
  // 会把 codex 的 model id 发给 Claude Code。现在它在类型上就取不出来。
  //
  // 刻意**不**在 `engineId` 缺席时把答案清掉：离开再回到**同一个**引擎时，上一次的答案说的仍是
  // 这个引擎的事实，直接显示它比闪一帧「正在读取」更真；副作用照样会重问一次并覆盖。
  if (!isPresent(engineId)) return IdleCapabilitiesState
  return resolved?.engineId === engineId ? resolved.state : LoadingCapabilitiesState
}
