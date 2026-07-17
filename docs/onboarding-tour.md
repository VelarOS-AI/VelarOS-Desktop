# 新手引导（Onboarding Tour）

> 静态气泡引导 + AI 动态引导的展示基元。代码在 `src/renderer/src/features/onboarding/`。
> AI 动态引导的整体架构见 [ai-guide-control-plane.md](./ai-guide-control-plane.md)。

## 结构

```text
features/onboarding/
  model/
    tourAnchors.ts        # 锚点注册表（data-tour-id 单源）；步骤只准引用 TourAnchorId
    tourTypes.ts          # 声明式步骤类型（推进规则/位置强制/资格条件）
    tourController.ts     # zustand vanilla 状态机（跑到哪一步 + 完成落盘）
    tourProgressStore.ts  # localStorage velaros.onboarding.tour.v1（首次展示/完成/跳过 + 内容版本）
    workbenchTourContinuation.ts # 主窗口 → 独立 Workbench 窗口的引导接力请求
    bubbleGeometry.ts     # 聚光灯/选边/挖孔纯函数（静态 tour 与动态引导共用）
    dynamicGuideStore.ts  # AI 动态气泡状态（主进程 guide_op 推送驱动）
  tours/newUserTour.ts    # 新用户引导内容（唯一改动点：步骤/文案 key/资格条件/事件源）
  components/
    TourHost.tsx          # 挂 MainApp：自动开播门控/位置强制/event 订阅/重看请求消费
    TourOverlay.tsx       # 静态步骤遮罩浮字（i18n key 文案）
    WorkbenchTourContinuationHost.tsx # 独立 Workbench 内消费接力并继续教学
    DynamicGuideHost.tsx  # 订阅 Onboarding_GuideCommand，应答回投 Onboarding_GuideResult
    DynamicGuideOverlay.tsx # AI 浮字（最终字符串文案 + 选项/自由输入/继续/结束）
样式：styles/features/onboarding/TourOverlay.module.css（z-9500，两套 overlay 共用）
```

## 视觉语言「磨砂舞台」（无面板，2026-07-16 改版定稿）

- **舞台**：**纯磨砂玻璃**——夜幕/极光整体退役（用户裁决：背景颜色去掉只模糊处理），
  scrim = 极淡白纱 `rgb(255 255 255 / 30%)`（磨砂乳白感 + backdrop 失效兜底）+
  `backdrop-filter: blur(1.25rem)`，应用本身失焦成底。
- **目标**：`clip-path: path()` 挖圆角孔——孔内画面**不受 backdrop-filter 影响**（清晰
  锐利），且 clip 同时裁掉命中区（交互步骤孔内点击直达应用）。孔沿主题色细环；交互步骤
  外圈一道旋转流光弧（@property --tour-ring-angle + conic-gradient + mask exclude）。
  入场「光圈收拢」：孔先外扩 42px 出现，30ms 后收拢到实位（clip-path transition 插值）。
- **文字**：**墨色**（用户裁决反转，亮底磨砂上深色可读）无面板浮字，杂志化排版——超大
  幽灵步骤数字（5rem/墨 8%）垫在标题后、渐变墨色大标题（background-clip:text，居中
  英雄态 2.5rem）、左侧主题色竖规钉住文字柱、字距拉开的小徽标带发光品牌点；逐层
  「失焦→聚焦」入场（blur 0.375rem→0 stagger）。羽化白晕（radial-gradient ::before，
  非面板）保证模糊底上墨字清晰。
- **动作**：墨胶囊 CTA（白字，hover 流光扫过 + primary 辉光）、幽灵文字按钮、横排玻璃
  芯片选项（wrap）、下划线式输入行；进度点改细分段进度条。
- **backdrop 采样三坑（2026-07-16 实测，改磨砂时全部踩过）**：
  1. **vibrancy 半透明底对 backdrop-filter 隐形**：主窗 transparent+vibrancy，侧边栏
     半透明底在 OS 层与原生毛玻璃合成，web 合成器的采样缓冲里没有这块像素——scrim
     的模糊/反色对整个侧边栏完全跳过。修 = 舞台激活（`html[data-tour-stage]`，
     stageBackdropLock 计数打标）时把 `--shell-sidebar-bg` 覆写为不透明等价色。
  2. **backdrop-filter 图层不被上层 backdrop-filter 重新采样**：舞台激活时全局
     `* { backdrop-filter: none !important }` 中和（scrim 自己同表更高特异性重申保活）。
  3. **`rgb(var(--primary-rgb) / 45%)` 是无效色**：`--primary-rgb` 是逗号通道表
     （`51, 51, 102`），代入后新旧语法混用，整条声明静默丢弃（聚光环曾因此隐形）。
     本仓一律写 `rgba(var(--primary-rgb), 0.45)` 逗号形式。
- **边缘光**（stageGlow，2026-07-16 定稿）：**黑色、无流光**（产品裁决）——
  直角贴边墨色晕影（1px 描边 + 三层内发光 box-shadow 晕开）+ 透明度呼吸。
  流光彗星做过又撤（border-image conic 可行但有渲染瑕疵，用户裁决取消）；
  mask-composite 边框技术在此环境不可靠（渲染不出来），历史备考。
- **不接管窗体**（2026-07-16 裁决）：舞台只在当前窗口内铺开，不 maximize 也不进
  系统全屏（曾实现 `Tour_SetStageFullscreen` 全屏接管后整体撤除——IPC 通道/
  WindowManager handler/标志位已删干净，别再加回）。
- **桌面宠物「哈基米」**（`features/pet/PetWindowPage.tsx`，窗口 `WindowManager.openPetWindow`）：
  独立透明置顶小窗（路由 `/pet` 走 RootRuntime 短路分支 + StaticI18nProvider +
  RenderErrorBoundary 可见兜底）。形象 = **开源 oneko 雪碧图**（`features/pet/assets/
oneko.gif`，来源 adryd325/oneko.js，经用户批准引入；256×128 = 8×4 帧 32px），
  **原版配色不染色**（用户裁决）。
  帧引擎 200ms 一拍按状态机切帧：idle / 拖拽 alert / 瞌睡（先 tired 后 sleeping 双帧）/
  闲时 26s 挠痒 / VelarOS 干活时 scratchSelf。**操控 VelarOS 走 hooks 控制面**：探索芯片
  → navigate_page + guide_op show 主窗聚光讲解；自由输入 → send_task 建会话开跑 →
  wait_for_idle 盯到干完回报「搞定」+挠痒庆祝。**跨启动常驻**：userData/pet-window.json
  （PetWindowStateStore：enabled/位置/locale），Bootstrap 启动自动恢复；拖拽结束与关窗
  存位置；「收回」走 Pet_Dismiss（置 enabled=false）。入口：设置→系统→「召唤哈基米」
  （official 门控）+ hook op `pet_op open|close`。模型设置另有独立的「哈吉米实时语音」配置：
  启用并安全保存 OpenAI API Key 后，可从宠物气泡开启 WebRTC 实时对话；说话字幕同步出现在
  气泡中，页面跳转、聚焦教学和正式任务仍统一走 hooks 控制面。坑：透明窗 html/body/#root 三层透明；
  语泡不能 backdrop-filter；透明无边框窗 ready-to-show 不可靠须 loadURL 后 showInactive()。
- 聚光环、边缘呼吸光、CTA 与选中态统一使用引导层固定中性黑，不跟随应用主题偏好，
  也不再在入门开场修改用户的应用主题。
- 所有聚光框里的真实界面都可直接操作；scrim 的 clip-path path() 结构固定（同段数）
  才能被 transition 插值；`optionalWhen` 立即求值不能包挖孔样式。

## 静态引导（新用户当前版 v23，2026-07-17）

代码只保留当前版步骤定义，不维护历史步骤分支；版本号仅用于让旧展示记录失效。
当前版本首次真正开播时立即落盘，同一版本只自动展示一次；账户菜单里的手动重看不受限制。

- **推进规则**：`next`（按钮）/ `anchor-click`（点高亮元素才走）/ `event`（具名事件源，
  如 `chat-turn-started` 只认步骤开始后的真实发送；`chat-turn-completed` 通过
  `wait_for_idle` 等模型、工具、确认卡、队列全部结束）。所有带锚点的聚光孔都可直接操作，
  包括悬浮后出现的按钮、菜单、输入框、输出卡和链接。
- **决策驱动序列**：欢迎 → 收集角色、AI 使用经验、首选工作区，
  并多选感兴趣的进阶能力 → **官方成员专属 AirJelly 推荐**（`content:'plugin-offer'`，
  **不跳页直接列卡安装**；AirJelly 装完 `TourPluginOffer`
  自动写 chat 配置为 airjelly/lite——provider 脚本注册有延迟、normalizer 会静默回退，
  故写后验证 + 8×1.2s 重试；这里只做推荐，不提前跳进插件市场）→
  用户亲手点击左侧「对话」，主导航清空当前会话选择并打开右侧占位启动页 →
  **直接高亮右侧无会话占位页**，用户从
  **日常任务 / 项目开发 / 网页办公三选一**并走正式创建链路。引导不再依赖左侧会话栏；
  右侧入口意外缺失时在 600ms 内降级为可继续的居中说明，并选择安全的日常任务默认分支。
- **每个工作区的真机演示共用同一条闭环**：工作区本身仍是三选一；进入后，用户先从四张
  2×2“选择发送内容”卡片中选择示例任务（不再提供多 Agent 协同）→
  真实输入框「+」菜单教学（附件/快捷提示词/技能/插件/任务模式）→ 用户选择模型、运行档位、
  思考深度 → 亲手发送 → 聚光聊天输出区并保持可操作 → 完整回答后按实际内容可选讲
  文件/网页链接（仅系统/项目分支）→ 用户决定继续追问或继续引导；网页链接会在当前文件夹下新建
  一个直达目标网站的网页工作区并切换过去，首屏默认收起右侧聊天区；选择继续追问后会高亮完整聊天区域，
  用户可持续输入、发送并与 Agent 对话，准备好后再主动继续引导。
  「+」与模型配置都以菜单真实打开事件推进；跳过入口教学会连同其菜单讲解一起跳过，
  临时菜单未挂载时也不会退化成无锚点的居中说明页。
- **单工作区演示结束后**：再高亮顶部工作区切换器，开放真实下拉菜单，
  让用户亲手切换已有成员或从菜单底部创建新工作区；菜单打开时聚光孔会同步扩展，
  点击「操作好了」后自动收起。
- **项目分支**：从右侧占位页进入项目开发后选择已有目录；随后用户决定留在项目工作区，
  还是打开绑定同一目录的独立 Workbench。后者通过 `workbenchTourContinuation` 接力，继续教学
  文件树、编辑器、底部工具、右侧 AI，并在 Workbench 内完成同一套选题/配置/发送/等待闭环；
  演示结束后再通过跨窗口 continuation 回到主窗口的顶部切换器和公共尾段，不会漏掉可选功能。
- **网页分支**：先让用户从四张卡片选择自己填写网址、Hacker News、GitHub Trending
  或 MDN 教程。网址与任务严格分开：网址先进入左侧起始页输入框，由用户手动打开并自由浏览，
  用户觉得足够后主动点「下一步」，任务描述才会进入右侧真实输入框。预设描述会安全地展示
  截图理解、页面结构理解、鼠标、键盘、滚动与导航能力；不要求登录、提交、购买等敏感操作。
  发送后聚光完整浏览器自动化舞台，同时保留左侧网页与右侧对话/工具过程；
  完整演示后再认识受控网页区与顶部工具栏，并紧接着可选学习 **选取元素**，之后进入继续追问，最后讲解右上角
  网页区/辅助区/对话区显隐按钮。选取元素教学会让用户亲手进入选取模式、
  在网页中记录一个或多个元素/连续操作，再点一次按钮结束，并高亮输入框里的真实元素标签；
  若 Agent 没有打开页面或左侧仍是起始页，这段可直接跳过，也会说明可从下方再次让 Agent 打开，
  或使用顶部地址栏手动打开，不会进入无网页的等待步骤。
  跳步、返回或关闭引导都会主动结束选取模式，避免十字光标残留。浏览器退出只隐藏网页区，不切换工作区。全屏聊天会恢复
  普通工作区的单栏宽度与左右留白，浏览器侧栏聊天仍使用紧凑布局。
- **公共收尾**：顶部工作区切换后，先在聊天页连续讲完 Office 文档、Widget 作图与
  HTML Artifact 流式预览，再介绍侧边栏页面；随后按任务页 → 记忆 → Skills →
  VelarOS Control → 插件市场 → 模型 → 权限的顺序单向前进，避免在聊天与设置之间反复跳转。
  这些步骤仅按用户开场勾选结果保留；没有勾选就不插入。VelarOS Control 会引导用户打开
  Skill 市场并高亮真实卡片，
  开发实例启动时从当前源码重建本地 Skill 市场，避免未发布版本误读远端旧清单；
  Office/Widget 会依次高亮输入框「+」→「插件」→ 对应能力，HTML Artifact 会高亮
  「+」→ 真实开关，菜单项不存在时快速跳过而不退化成错误的居中定位。普通用户会真实进入
  插件页并高亮可用选项，之后依次完成模型配置详解（服务商/默认模型/辅助模型）和权限确认模式
  （锚 `data-settings-advanced-runtime`）。收尾先让用户点击左下角账户入口，
  再在同一条主引导内高亮真实「新手引导」菜单项。点击完成会召唤哈基米并主动显示问候气泡，
  说明可直接提问或让它按问题定制引导；关闭/跳过不会再额外创建第二层“重开入口”引导。
  资格：AirJelly 推荐步 `when` = `officialAccount` 且目录已下发 AirJelly；
  管理员不自动等同官方成员。内容版本为 23，旧展示记录自动失效并展示一次。
- **开放范围**：自动开播与账号菜单「重新观看」对官方、管理员和普通用户全部开放；
  账号差异只用于过滤插件内容。正常走到收尾时会在主引导最后两步展开左下角账户面板，
  并聚焦真实的「新手引导」菜单项；手动关闭或跳过则直接结束，不再关闭后又弹一次。
- **不可卡死设计**：锚点等待超时按步骤声明 skip/降级居中；event 源缺失跳步；
  位置强制在锚点等待期间周期性补触发。需要真实交互的步骤若定位失败并降级为居中说明，
  会额外显示「下一步」作为兜底；涉及运行时分支时同时写入安全默认分支，避免后续分支全部展开。

## 锚点约定

界面元素挂 `data-tour-id="<id>"`，id 必须在 `tourAnchors.ts` 注册表登记；优先复用已有稳定
属性（`data-chat-input-root`、`data-chat-space-dock`、`data-business-model-provider-config-card`）。
锚点漂移只改注册表一处。已 stamp：侧边栏 nav 项（`sidebar-nav-<pageId>`）、设置 tab
（`settings-tab-<tab>`）、插件卡（`plugin-card-<pluginId>`）。

## AI 动态引导（guide_op）

主进程 hook 控制面 `guide_op show/wait_result/hide`（见 [ai-guide-control-plane.md](./ai-guide-control-plane.md)
与 [headless-driving.md](./headless-driving.md)）→ `Onboarding_GuideCommand` 推到主窗口 →
`DynamicGuideHost` 落 store → 用户点选/输入/继续/关闭 → `Onboarding_GuideResult` 回投 →
`VelarHookGuideRelay` 唤醒挂起的 `wait_result` 调用方。文案是最终字符串（AI 生成），
不走 i18n；未知锚点降级居中卡片；应答即收起（编排器决定下一个气泡）。

## 已知边界

- 动态气泡是全屏拦截（无挖孔交互）：编排器要让用户亲手操作时应先 `bubble hide` 再
  `navigate`/等待，观察结果后再出下一个气泡。
- `config patch` 改配置后已开窗口的 renderer 不会自动感知 chat 配置变化（无推送通道）；
  引导链路里靠轮询（`chat-demo-sent` 事件源、`TourPluginOffer` 自动配置验证均此模式）。
- hooks 会话窗口解析（`getVelarHookTargetWindow`）必须排除工具窗（`/pet`、`/light`、
  `/file-history`）：宠物窗常驻置顶且可能先于主窗创建，曾把 screenshot/send/focus
  劫持到宠物窗（2026-07-16 修，`isAuxiliaryUtilityWindow`）。
- 真机验证依赖登录态；headless 驱动见 skill `.claude/skills/velaros-control/SKILL.md`。
