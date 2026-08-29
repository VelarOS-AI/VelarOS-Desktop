import { ProjectCodeIndexLifecycle } from '@mods/project/main/code/indexing/ProjectCodeIndexLifecycle'
import { WorkspaceRootService } from '@mods/project/main/domain'
import { ProjectSurfaceService } from '@mods/project/main/project/Service'

import type { DesktopIntegrationDescriptor } from '@velaros/ipc'

import type { ConfigService } from '../main/config/Service'
import { DesktopSpaceSessions } from '../main/desktop/DesktopSpaceSessions'

/**
 * project **只读**域的 headless 装配（0005 规格 §1 P3a 与裁决 1；0002 §4「分域点亮」再走一域）。
 *
 * 用的是 Electron 组合根用的**同一批类**——`WorkspaceRootService`（会话↔根的状态与授权）、
 * `ProjectSurfaceService`（树 / 有界读 / 双搜索）、`DesktopSpaceSessions`（空间快照门面）。
 * 裁决 1 要的「树/文件/搜索与产品并排一致」（§3 P3a 退出判据）因此不是两份实现凑出来的
 * 巧合，而是同一段代码的必然：边界值、`.git` 与重型目录的过滤、gitignore 标注、路径逃逸
 * 判据全部只有一份，住在 `src/mods/project/main/project/` 里。
 *
 * ## 裁决 1 的边界：本波次**只读**
 * 通道表里只有 `project:list-directory` / `read-file` / `search-entries` / `search-content`
 * 四条读，加上会话↔根绑定的四条（overview / add / remove / set-active）。变更事务
 * （`transaction-controller` 的窄面，`list/get/subscribe/apply/rollback`）是 P3a **尾巴**的事，
 * 不在这里预埋——预埋一个没人调的写入面，等于让「只读」这条裁决在代码里不成立。
 *
 * `ProjectSurfaceService` 自身还带着 `runCommand` 与 `syncCodeGraph` 两个动词。它们**没有
 * 进通道表**：前者是执行面（不是读），后者要 `CodeIntelligenceService`（CodeGraph 二进制 +
 * MCP 会话，超出本波次替身集合）。通道表里没有的通道，路由按未点亮具名拒绝——所以这两个
 * 动词在 sidecar 上是**不可达**的，不是「可达但会出错」。
 *
 * ## 这一域向宿主要什么（逐项，无一例外）
 *
 * | 需求 | W2 已备？ | 本波次的解 |
 * | --- | --- | --- |
 * | 项目根的存在性与路径解析 | ✅ 裸 Node fs | 直接复用（`PathResolver` 只用 `node:fs`） |
 * | 会话工作区目录（隐藏 scratch 根） | ✅ `storagePathService` | 直接复用 |
 * | 浏览器搜索引擎（站点 URL 归一化） | ✅ `ConfigService` | 注入 `browserConfig.searchEngine`，与 Electron 侧 `createWorkspaceRuntime` 同一个值、同一份盘 |
 * | gitignore 标注 | ✅ 系统 `git` | 直接复用（`git check-ignore`；没有 git 或不是仓库时按空集合降级，与产品同解） |
 * | 代码索引生命周期 | ❌ | {@link createUnlitCodeIndexLifecycle}：无 `CodeIntelligenceService` 的真实例，见下 |
 * | 桌面集成目录（打开路径 / 访达 / 唤起应用） | ❌ | 恒空数组，见下「空间快照里的两处诚实缺席」 |
 * | 项目根变更广播 | ❌ | 不订阅：`project:roots-changed` 是推送通道，本波次不点亮推送 |
 *
 * 表外的一切——文件系统 watcher、CodeGraph、检索索引、快照/检查点、Git 工具面、项目发现、
 * 沙箱与协作协调器——**一个都没进来**。它们全部挂在 `createWorkspaceRuntime` 与
 * `DesktopSpaceService` 上，而本文件刻意没有复用那两个装配函数：它们各自捎带了本波次不该
 * 点亮的东西（`ElectronBrowserRuntime`、`typedIpc.renderer.broadcast`、`ProjectGitService`），
 * 把它们拆开会改到正在发版的 Electron 路径——那是判决线另一侧的事（与
 * `SidecarComposition` 头注里对 `assembleChatStores` 的处置同一条判据）。
 *
 * ## 空间快照里的两处诚实缺席
 * `DesktopSpaceOverview` 有四格，本宿主只有两格填得出内容：
 *
 *  - `projectRoots` / `activeProjectRoot`：真值，来自 `WorkspaceRootService`；
 *  - `providers`：**恒空数组**。它列的是「打开路径 / 在访达里显示 / 唤起外部应用」这类
 *    桌面集成，权威是 `SystemDomainService`，而这三件事都要一台有图形会话的机器。空数组
 *    读作「这台宿主没有集成」——与 Electron 侧「用户系统里一个可用编辑器都没有」时同解，
 *    不是「这一格没实现」。
 *  - `browserSiteContext`：**恒 null**，且不需要任何替身——browser 域没点亮，就没有任何
 *    代码路径能调到 `enterBrowserSiteContext`，`WorkspaceRootService` 自然答 null。
 *    这是缺席产生的正确值，不是被抹平的降级值。
 */

/** {@link SidecarProjectReadDomain} 的装配依赖。 */
interface SidecarProjectReadDependencies {
  readonly configService: ConfigService
}

/** 本域向通道路由交出的把手。 */
interface SidecarProjectReadDomain {
  /**
   * 树 / 有界读 / 双搜索。
   *
   * 每个动词进门先过 `assertAuthorizedProject`（会话必须已登记该项目根），因此**绑定面是
   * 读取面的前提**：没 `project:add-root` 过就来读，拿到的是 PERMISSION 具名拒绝而不是
   * 一棵别人的目录树。
   */
  readonly projectSurfaceService: ProjectSurfaceService
  /** 会话↔项目根的绑定读写；答的是产品的 `DesktopSpaceOverview`。 */
  readonly spaceSessions: DesktopSpaceSessions
  /**
   * 会话↔根状态的权威。
   *
   * 交出来（而不是让路由自己 new 一个）是为了堵掉「绑定面与读取面各持一份会话状态」这条路
   * ——那会让 `project:add-root` 登记的根在 `project:list-directory` 眼里不存在。
   */
  readonly workspaceRootService: WorkspaceRootService
}

/**
 * 桌面集成目录：恒空。
 *
 * 见文件头「空间快照里的两处诚实缺席」。写成一个具名函数而不是内联 `() => []`，是为了让
 * 这条产品姿态在调用点有个可以点名的去处——它可以被一行推翻（某天 sidecar 真的跑在有图形
 * 会话的机器上，就把 `SystemDomainService` 的目录接进来）。
 */
function listHeadlessDesktopIntegrations(): DesktopIntegrationDescriptor[] {
  return []
}

/**
 * 未点亮代码智能的索引生命周期。
 *
 * 这里**没有假件**：`ProjectCodeIndexLifecycle` 的 `codeIntelligenceService` 本来就是可选
 * 构造参数，缺省即整条 CodeGraph 支路不触发（状态查询答 unavailable、同步调度直接返回）。
 * 所以答案是「用真的那个类，少给一个可选依赖」，而不是「造一个同形替身」——后者会多出一份
 * 会与产品分头漂移的状态机。
 *
 * 它在本波次只为满足 `ProjectSurfaceService` 的构造：`project:sync-codegraph` 不在通道表里，
 * 唯一会碰到它的动词在 sidecar 上不可达。
 */
function createUnlitCodeIndexLifecycle(): ProjectCodeIndexLifecycle {
  return new ProjectCodeIndexLifecycle()
}

/** 装配 project 只读域。必须在配置域装好之后调用（`WorkspaceRootService` 读浏览器配置）。 */
function composeSidecarProjectRead(
  dependencies: SidecarProjectReadDependencies
): SidecarProjectReadDomain {
  const { configService } = dependencies

  const workspaceRootService = new WorkspaceRootService({
    getBrowserSearchEngine: () => configService.browserConfig.searchEngine,
  })

  return {
    projectSurfaceService: new ProjectSurfaceService(
      createUnlitCodeIndexLifecycle(),
      workspaceRootService
    ),
    spaceSessions: new DesktopSpaceSessions(workspaceRootService, listHeadlessDesktopIntegrations),
    workspaceRootService,
  }
}

export { composeSidecarProjectRead }
export type { SidecarProjectReadDomain }
