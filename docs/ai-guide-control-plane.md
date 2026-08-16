# AI 引导与应用控制面（App Control Plane）

> 状态：设计中（2026-07-15）。本文档是「hooks 升格为正式 AI 操控能力 + AI 驱动新手引导」的架构单源。
> 决策背景：hooks 原本只做测试驱动，产品决策将其升格为正式能力——AI 通过 hooks 拥有
> 「人操作软件的所有能力」，新手引导从死流程变成 AI 驱动的活引导。内测门控：official/administrator。

## 分层

```text
┌─────────────────────────────────────────────────────────┐
│ 消费方                                                    │
│  A. 内置引导编排器（in-app AI，固定起手后接管新手引导）        │
│  B. 外部 agent（Claude Code 等，经 velar-hooks skill）      │
│  C. 测试驱动（agent-lab / 自驱测试，既有用法不变）            │
├─────────────────────────────────────────────────────────┤
│ App Control Plane = VelarHookCommandGateway（主进程）      │
│  既有 op：send_task / start_workbench_session(改判见下) /  │
│   abort / guidance / input / focus / capture / status /    │
│   transcript                                               │
│   / debug / confirmation / runtime / wait / list /         │
│   compact / handoff / create_scheduled_task / plugin_op    │
│  新增 op 家族（本设计）：                                    │
│   ui_navigate       跳转页面/设置 tab（主窗口）              │
│   ui_guide          显示/收起引导气泡，含选项+自由输入         │
│   ui_guide_wait     长轮询用户对气泡的应答（选择/输入/跳过）    │
│   config_op         读/改配置（域白名单 + 审计事件）           │
│   app_state         应用状态快照（当前页面/目录/服务商/账号态） │
├─────────────────────────────────────────────────────────┤
│ 传输（已有，不变）                                          │
│  HTTP 127.0.0.1:48741 + Bearer token（0600 endpoint 文件） │
│  登录门控 CloudSessionAccess lease；登出全断连               │
│  渲染层参与：窗口先行聚焦 + bridge-ready 握手 + Chat_Hook* IPC │
├─────────────────────────────────────────────────────────┤
│ 展示基元（渲染层）                                          │
│  features/onboarding：锚点注册表(data-tour-id) + spotlight  │
│  遮罩 + 气泡（静态 tour 与 AI 动态引导共用同一套组件）          │
└─────────────────────────────────────────────────────────┘
```

## 新手引导两段式

1. **固定起手（静态步骤，不依赖模型）**：欢迎 → 选择角色、经验、工作区和感兴趣能力 →
   按实际账号与已安装能力进入演示。起手必须静态：此时用户可能还没有可用模型。
2. **AI 接管（动态引导）**：模型可用后编排器上线，始终使用用户当前配置的服务商；
   AI 用 `ui_guide` 出选项气泡（3-4 个兴趣点 + 自由输入框），按用户应答用 `ui_navigate` 带逛、
   `ui_guide` 讲解锚点、必要时 `send_task` 开演示会话发提示词展示真实运行效果。
   用户随时可跳过/退出；每步都有可见的窗口聚焦（窗口先行原则沿用）。

## 门控与安全

- 引导自动开播与重看入口：`featureAccess.experimentalFeatures`（official/administrator）。
- 新 op 家族同门控：gateway 侧按账号快照判定，普通账号返回 `FEATURE_GATED`。
- `config_op` 只开白名单域（首批：模型服务商选择/默认模型），写操作记 `command.*` 审计事件。
- 信任边界不变：本机 tmpdir 0600 token 文件 = 本机同用户进程可控，与现状一致。

## 外部 agent skill

`velaros-control` skill：endpoint 发现（tmpdir/velaros-hooks-endpoint.json）→ op 参考 →
常用配方（发现会话→发任务→wait→读 transcript；引导气泡序列）→ 安全规则（破坏性操作先 confirm）。
扔给任意 agent 即可操控 VelarOS。

分发入口：技能已并入 mod 规范（见
[mod-registry-settings-organization.md](./mod-registry-settings-organization.md) §13），
设置页的技能市场面板已退役——随 mod pack 分发的技能在 Mods 页按 pack 启停，本地则直接把
`.md` 放进技能目录。把源文件交给 Codex、Claude Code、Cursor 等外部 Agent 即可。
市场源文件是 `skills-market/velaros-control.md`；仓库内 Claude 开发副本仍位于
`.claude/skills/velaros-control/SKILL.md`。

## 新 op 契约（已实现）

| kind            | op/参数                                                                                                                                       | 返回                                                                                                | 说明                                                                                                                              |
| --------------- | --------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| `navigate_page` | `page`（`chat/tasks/archive/profile/token-usage/settings`）+ `settingsTab?`/`settingsFocus?`                                                  | `{navigated, route}`                                                                                | 主窗口 hash 导航（`WindowManager.focusMainWindowAtPagePath`，settings 走 `buildMainSettingsWindowRoute` 深链）                    |
| `config_op`     | `op: get\|patch`，`key: chat\|system`，`patch?`                                                                                               | `{key, patched, config}`                                                                            | 顶层浅合并 read-merge-write；写入走 ConfigService normalizer 兜底。**已知边界**：已开窗口不会自动感知 chat 配置变化（无推送通道） |
| `guide_op`      | `op: show`（bubble：anchorId/title/body/options≤6/allowInput/showNext/placement）；`wait_result`（bubbleId?/timeoutMs clamp 1s-300s）；`hide` | show→`{bubbleId}`；wait→`{resolved, result:{kind: option\|input\|next\|dismiss, optionId?, text?}}` | 单活跃气泡语义（新 show 顶掉旧的）；应答即收起；未知锚点降级居中                                                                  |

链路：gateway 校验（`VelarHookCommandGateway.validateCommand`）→ Composition 适配器（门控
`controlPlaneAccess` = official/administrator）→ `Onboarding_GuideCommand` 推送 /
`Onboarding_GuideResult` 回投 → `VelarHookGuideRelay`（单 waiter + 结果缓存）。
CLI 动词：`navigate` / `config get|patch` / `bubble show|wait|hide` / `schedule-create`。

## start_workbench_session 改判（2026-07 Workbench 独立 IDE 化）

desktop 已摘除 /workbench 工作台页（宪章「Workbench 独立 IDE 化」裁决），hook 的
workbench 任务链路改判为 **主窗口 chat project 会话通路**（B 退役旧窗口先行 + C 改判合并）：

- `start_workbench_session { projectRoot, message }` 不再打开 standalone Workbench 窗口，
  而是等价 `send_task + workspaceRoot=projectRoot`：在主窗口创建/复用 project 空间的
  chat 会话并投递任务，返回 `{ accepted, sessionId, surface: 'chat', windowFocused }`。
- **可见链路铁律保全**：主窗前置聚焦 + bridge-ready 握手 + `Chat_HookFocusSession`
  会话选中（窗口路由器统一发出），任务永不后台隐形。
- surface 解析（`ChatService.resolveHookSessionSurface`）恒返回 `chat`。folder 上的
  `surfaceScope` 分区轴已整条删除（全仓无写入方），随它一起去的还有 `list_sessions` 的
  `surface` / `projectRoot` 查询参数与 `surface: 'workbench'` 取值——它们永远匹配不到
  任何会话。`list_sessions` 现在无过滤参数，folder 的工作区根从成员 manifest 上读。
- 跨 app 唤起独立 Workbench 是终局形态，挂账至 `../VelarOS-Workbench` 与 Kernel
  具备共同会话权威后实施。

## 实施阶段

- S1 ✅ 静态 tour + experimentalFeatures 门控（features/onboarding，见 [onboarding-tour.md](./onboarding-tour.md)）
- S2 ✅ 控制面新 op 家族（navigate_page/config_op/guide_op）+ CLI 动词 + schedule-create CLI 补齐
- S3 ✅ 动态引导气泡（DynamicGuideHost/Overlay + dynamicGuideStore + 应答中继）
- S4 ⏳ 编排器：新 agent surface `guide` + 精确工具白名单（映射控制面 op）+ 辅助模型任务
  id `guideOrchestrator` + `SoloExecutionService.run`（配方 = scheduled-task 模式，事件总线
  驱动气泡不进聊天 transcript）；起手静态段收尾后触发接管
- S5 ✅ skill 打包（`.claude/skills/velaros-control/SKILL.md` + 技能市场版
  `skills-market/velaros-control.md`）+ 文档收口

## S4 编排器落地配方（给下一步实现）

1. `AgentSurfaceId` union + `AgentSurfaceProfiles` 加 `guide`（最小上下文收集、禁子 agent、
   禁记忆自治）；落点是 `apps/desktop/src/main/agent/DesktopAgentRuntimePolicy.ts` 的
   `DesktopSurfaceProfiles`（`docs/agent-surface-profiles.md` 已降级为设计史，只解释由来）。
2. `AuxiliaryModelTaskId` 加 `guideOrchestrator`（默认 chat-config，跟随当前配置服务商；
   这是「先静态起手、确认模型可用后再 AI 接管」的根本原因）。
3. 新建 guide 工具族（main 侧 native tools，直调 gateway 适配器，不走 HTTP）：
   `guide_show_bubble` / `guide_wait_result` / `guide_navigate` / `guide_demo_send`（包装
   send_task）/ `guide_read_state`（list_sessions+plugin list+config get 汇总）。
4. 触发：静态 tour 收尾步（官方账号）出「让 AI 带你逛？」选项 → TourHost 经
   `rendererIpc.hooks.invokeVelarHookCommand` 或专用 IPC 启动编排器运行。

## 哈基米实时语音

哈基米是动态引导和日常控制的语音角色。它属于可选的 `velaros.pet` Mod；Mod 未激活时设置、凭据签发、WebRTC 信令与宠物 Hook 都不可用。Realtime 配置落在该 Mod 的设置分片，独立于普通聊天服务商：
长期 OpenAI API Key 只进入主进程安全存储，主进程向 OpenAI 签发短期 client secret，宠物
renderer 再用短期凭据建立 WebRTC 会话。远端语音由 `gpt-realtime-2.1` 生成，字幕事件同步写入
哈基米气泡；需要操作时通过 `open_velaros_page`、`start_velaros_task`、
`create_velaros_scheduled_task` 进入既有 hooks 控制面。动态聚光引导已移除，静态 onboarding
保留。正式任务继续由用户当前配置的服务商执行，不由 Realtime 模型
替换聊天 provider。
