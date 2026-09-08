import { AppError } from '@velaros-ai/core/error'

import { dataRootLock } from '../main/storage/core/DataRootLock'
import { dataRootSchemaGuard } from '../main/storage/core/DataRootSchemaGuard'

import { attachHeadlessPushSink, detachHeadlessPushSink } from './adapters/HeadlessTypedIpc'
import { SidecarChannelRouter } from './SidecarChannelRouter'
import { composeSidecarDomains } from './SidecarComposition'
import { readSidecarEnvironment } from './SidecarEnvironment'
import { createSidecarShutdown } from './SidecarShutdown'
import { SidecarTransport } from './transport'

/**
 * headless sidecar-host 进程入口。
 *
 * 与 Electron 侧 `bootstrap/Bootstrap.ts` **同一条启动次序**，只是每一步的失败出口换了：
 *
 * ```text
 * 环境校验(本进程独有) → 数据根锁 → 数据根 schema 代际门 → 分域组合 → transport 起听 → 代际落定
 * ```
 *
 * 失败出口全部是 stderr + 非零退出（0002 规格 §2 的 dialog 一行）：sidecar 没有窗口也没有
 * 用户在看，壳经 `watchServices()` 的 `failed` 态渲染错误页。因此这里一个字都不能只写进
 * 日志管线——进程死了以后没人去翻它。
 *
 * 单实例锁（`SingleInstanceGuard`）不在这条链上：那把锁拦的是「同一个 app 被双开」，
 * 属于 Electron 应用语义；sidecar 的进程唯一性由语言宿主的服务监督负责，而「谁能写这个
 * 数据根」由数据根锁负责——后者本来就是为跨进程共存设计的（见 DataRootLock 头注）。
 */

/** 数据根被别的活进程占用时的退出码，与其它 boot 失败区分开，便于壳侧分档提示。 */
const DataRootLockedExitCode = 2
/** 其余 boot 失败的退出码。 */
const BootFailureExitCode = 1

/** 唯一的用户可见输出通道：进程死后日志管线不可读，诊断必须落在 stderr。 */
function reportToStandardError(message: string): void {
  process.stderr.write(`${message}\n`)
}

/** 启动 sidecar-host；返回完整收束端口供信号钩子使用。 */
async function startSidecarHost(): Promise<{ shutdown(): Promise<void> }> {
  const environment = readSidecarEnvironment(process.env)

  // 数据根锁：任何进程共享同一数据根都会打碎磁盘状态（sqlite 单连接、folders.json 整快照
  // last-write-wins、迁移器首开同步跑均无并发保护）。必须在触碰任何数据之前拿到。
  const lockAcquisition = dataRootLock.acquire()
  if (!lockAcquisition.acquired) {
    const { heldBy } = lockAcquisition
    reportToStandardError(
      ('unknown' in heldBy
        ? `数据根 ${environment.dataRoot} 正由另一进程初始化或持有，持锁者信息暂不可用。`
        : `数据根 ${environment.dataRoot} 正被 pid ${heldBy.pid}（版本 ${heldBy.version}，自 ${heldBy.startedAt}）占用。`) +
        '同一数据根同一时刻只允许一个写者；' +
        '请先退出占用它的进程（通常是 VelarOS Desktop 本体）。'
    )
    process.exit(DataRootLockedExitCode)
  }
  process.once('exit', () => dataRootLock.release())

  // 数据根 schema 代际门：根代际高于本进程（或标记损坏）→ 拒写并退出，
  // 防旧版本进程打碎更新版本写下的数据格式。
  const schemaAssessment = dataRootSchemaGuard.evaluate()
  if (schemaAssessment.blocked) {
    reportToStandardError(
      `数据根 ${environment.dataRoot} 的格式代际不兼容（原因 ${schemaAssessment.reason}，` +
        `根代际 ${String(schemaAssessment.rootGeneration)}，本进程支持 ${schemaAssessment.supportedGeneration}，` +
        `写入方版本 ${schemaAssessment.writerVersion}）。sidecar-host 拒绝接管以免打碎新格式数据。`
    )
    process.exit(BootFailureExitCode)
  }

  const domains = composeSidecarDomains()
  const router = new SidecarChannelRouter(domains)
  const transport = new SidecarTransport({
    environment,
    router,
  })
  await transport.listen()

  // 流事件出口后装：组合期（`ChatStreamBridge` 由协调器按次 new）早于 transport 起听，
  // 而流桥经 headless typed-ipc 发帧（0002 §2 的 typed-ipc 替身）。装在起听之后，
  // 是为了让「能推送」与「有人能收」这两件事同时成立。
  attachHeadlessPushSink((frame) => transport.push(frame))

  // 迁移已在组合期（ConfigStore 首读）跑完：落定数据根代际标记。
  dataRootSchemaGuard.commit()
  return { shutdown: createSidecarShutdown({ transport, domains: router, detachPushSink: detachHeadlessPushSink }) }
}

/** 绑定 SIGTERM / SIGINT：准入关闭、执行与存储收束、断开连接后才释放锁。 */
function bindConvergence(host: { shutdown(): Promise<void> }): void {
  let converging = false
  const converge = (signal: NodeJS.Signals): void => {
    if (converging) return
    converging = true
    let exitCode = 0
    void host
      .shutdown()
      .catch((error: unknown) => {
        exitCode = BootFailureExitCode
        reportToStandardError(`sidecar-host 收敛时出错（${signal}）：${AppError.getMessage(error)}`)
      })
      .finally(() => {
        dataRootLock.release()
        process.exit(exitCode)
      })
  }

  process.on('SIGTERM', () => converge('SIGTERM'))
  process.on('SIGINT', () => converge('SIGINT'))
}

startSidecarHost().then(bindConvergence, (error: unknown) => {
  reportToStandardError(`sidecar-host 启动失败：${AppError.getMessage(error)}`)
  dataRootLock.release()
  process.exit(BootFailureExitCode)
})

export { BootFailureExitCode, DataRootLockedExitCode, startSidecarHost }
