/**
 * 浏览器画中画观察窗的实时取帧契约 + 浏览器运行时会话的**寻址单源**。
 *
 * **寻址口径**：`browserScopeId || sessionId` == 浏览器运行时会话 id。整个浏览器 IPC 家族
 * （attach / navigate / screenshot / preview）共用这一条规则，所以规则本体只写在这里一份：
 * 它一旦分叉（比如将来 scope 加命名空间前缀），观察窗会静默盯着**另一张页面**取帧——画面
 * 是真的、只是不是你以为的那张，这种错误没有任何报错面能兜住。
 *
 * **为什么两段都要带**：一个聊天会话可以挂多张浏览器页面（每条 browser-site 线程一个 scope）。
 * `sessionId` 用来定位归属窗口（hook 聚焦、观察窗 owner），`browserScopeId` 用来定位页面本身。
 *
 * 前身是 Workspace Crew 编排子系统的 `{parentCrewSessionId, instanceId}`——crew 实例早已删除，
 * 那套寻址指向的东西在运行时根本不存在，取帧必然落空。
 */

/** 浏览器运行时会话的寻址二元组；`DesktopBrowserPageRuntimeRequest` 是同一形状。 */
export interface BrowserRuntimeSessionAddress {
  sessionId: string
  browserScopeId?: LooseOptional<string>
}

/** 画中画观察窗身份。 */
export interface AppBrowserPreviewWindowIdentity extends BrowserRuntimeSessionAddress {}

export interface ChatBrowserPreviewStreamRequest extends BrowserRuntimeSessionAddress {
  maxWidth?: number
  quality?: number
}

/** 寻址单源：把二元组解析成浏览器运行时唯一的会话 id。 */
export function resolveBrowserRuntimeSessionId(address: BrowserRuntimeSessionAddress): string {
  return address.browserScopeId?.trim() || address.sessionId
}

/**
 * 取帧失败的**终态判据**：命中即「再试也没用」，观察窗必须停下并给可读结论。
 *
 * 判据按 AppError code 分，而不是按文案：
 * - `UNAVAILABLE` —— 这台宿主/这个模式产不出帧（没装取帧端口，或浏览器自动化不是外部模式）。
 *   它由主进程按**事实**判定（读配置、查端口），不是观察窗等超时猜出来的。
 * - `PERMISSION` —— 被权限门挡下。
 *
 * 其余都是**等待态**，一直重试直到成功：
 * - `NOT_FOUND` —— 页面还没打开。观察窗常常先于 agent 打开页面就被开出来，而一次模型回合
 *   加上外部浏览器拉起远超任何「合理预算」，所以这里不设上限：给等待态设上限等于把正常的
 *   等待判成永久失败，而且此后再没有复活路径（复用窗口不会重挂 renderer）。
 * - `VALIDATION` —— **占用冲突**，不是能力缺失：该页面已被另一条预览流占用，或正在跑 GIF 录屏。
 *   两者都会自己解除。引擎里那条「driver 不支持实时同步」的 VALIDATION 在本链路不可达——
 *   非 CDP 页面根本没有外部会话，更早就以 NOT_FOUND 退出了。
 */
export function isTerminalBrowserPreviewFailure(code: string): boolean {
  return code === 'UNAVAILABLE' || code === 'PERMISSION'
}
