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
- **动作**：跟随当前主题色的胶囊 CTA（白字不变，hover 流光扫过 + primary 辉光）、幽灵文字按钮、横排玻璃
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
- **边缘光**（stageGlow）：黑色底环稳定界定引导舞台（1px 描边 + 三层内发光
  box-shadow 晕开），上方叠加一段跟随当前主题色的柔和流光，沿窗口圆角边缘约 6.4 秒巡回一圈。
  流光使用与聚光环一致的 conic-gradient + mask 边框路径，底环继续做轻微透明度呼吸；
  `prefers-reduced-motion` 下关闭巡回流光，只保留静态边缘提示。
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
  （PetWindowStateStore：enabled/位置/locale），主窗口确认账号登录就绪后才恢复，登录页绝不创建宠物窗；拖拽结束与关窗
  存位置；「收回」走 Pet_Dismiss（置 enabled=false）。入口：设置→系统→「召唤哈基米」
  （official 门控）+ hook op `pet_op open|close`。模型设置另有独立的「哈基米实时语音」配置：
  启用并安全保存 OpenAI API Key 后，可从宠物气泡开启 WebRTC 实时对话；说话字幕同步出现在
  气泡中，页面跳转、聚焦教学和正式任务仍统一走 hooks 控制面。坑：透明窗 html/body/#root 三层透明；
  语泡不能 backdrop-filter；透明无边框窗 ready-to-show 不可靠须 loadURL 后 showInactive()。
- 聚光环、边缘呼吸光和文字仍使用引导层固定中性黑；CTA、安装按钮、选项卡的交互描边与选中态
  跟随当前应用主题色，按钮文字样式不变。
- 所有聚光框里的真实界面都可直接操作；scrim 的 clip-path path() 结构固定（同段数）
  才能被 transition 插值；`optionalWhen` 立即求值不能包挖孔样式。

## 静态引导（新用户当前版 v39，2026-07-18）

代码只保留当前版步骤定义，不维护历史步骤分支；版本号仅用于让旧展示记录失效。
当前版本首次真正开播时立即落盘，同一版本只自动展示一次；账户菜单里的手动重看不受限制。
首页优先读取当前 Cloud 账户的显示名并先向用户问好；正文先表达欢迎，再说明接下来会按偏好
完成基础设置、体验工作区、会话管理与关键能力，不再在欢迎段堆叠产品定义。未登录、本地模式
或显示名为空时使用通用欢迎语。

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
  项目分支会同时高亮「新建项目」和「打开已有项目」，两条真实绑定链路都会在完成后自动推进；新建项目的命名弹窗在引导遮罩上方保持可操作。
  这个来源决策会跟到项目选题和 Workbench 接力：新项目显示目标、骨架、README 与开发链路卡，不再推荐读取尚不存在的代码；已有项目保留结构、入口、启动与风险卡。
  「+」与模型配置都以菜单真实打开事件推进；「跳过此步」统一按阶段推进：跳过入口教学会
  连同其菜单讲解一起跳过，跳过发送或等待回答会越过回答、链接和追问等依赖步骤，直接进入
  下一阶段。若阶段入口因资格或偏好未出现在实跑序列中，会落到其后的第一个有效步骤，避免断链。
- **日常任务的可视化演示**：开场勾选 Widget 或 HTML Artifact 后，四张日常任务卡会在原任务后追加
  对应的展示指令，并在写入草稿时自动开启该会话能力；未勾选时保持普通文本任务。Widget 与
  HTML Artifact 共用结果展示通道，因此在开场偏好里作为二选一选项；选择哪一项，就只在日常任务
  已经打开的「+」菜单里补充哪一项的说明。
- **演示提示词的稳定性工程**（2026-07-17，弱模型也要稳定出好效果）：两条展示指令
  （`systemTopicWidgetPromptEnhancement` / `systemTopicHtmlArtifactPromptEnhancement`）按
  三要素改写——①点名"先读取技能页并遵守规范"（技能里有单回复完成/品牌变量/禁包裹等铁律）；
  ②视觉规范摘要冗余进提示词（卡片布局/主题变量取色/克制配色/轻交互），模型跳过技能也有底线；
  ③一次性完成纪律（"不要只发骨架/只返回源码/半成品"，针对弱模型骨架即收笔的实测失效模式）。
  清单话题底稿加内容锚点（4 项可代劳+3 项亲自，各配一句说明）——内容结构固定，产出质量不再
  依赖模型即兴发挥。真机验收（airjelly/deepseek，历史上最不稳的组合）：Artifact 版=品牌色勾选
  卡+分类计数+完成划线；Widget 版=8018 字符纯净片段（无包裹、样式脚本齐全、勾选联动进度盘）。
  改任一话题/展示指令后，要用「底稿+增强」拼合后的完整文本对 airjelly 真机回归一次。
- **单工作区演示结束后**：先进入侧边栏页面导航枢纽。此时点击「工作台」「任务」或「设置」，
  引导会跟随真实路由进入对应的独立教学板块；每个板块结束后返回同一导航枢纽，用户可以继续
  选择其他页面，也可以点击「页面看完，继续会话栏」进入公共主线。点击「对话」等同于直接进入
  会话栏教学，不会因为切页而丢失引导状态。
  - **工作台板块**：先介绍项目管理首页，再分别聚焦添加本地项目的入口和项目列表。说明添加项目
    只绑定目录、不搬移文件；点击项目卡会打开包含文件树、编辑器、终端、运行、Git、CodeGraph
    和项目 AI 的独立 Workbench；移除卡片不会删除磁盘文件。
  - **任务板块**：依次介绍定时任务区、创建按钮、计划列表的查看/暂停/编辑/立即运行/运行历史，
    以及与定时计划分离的后台任务区，覆盖「创建 → 查看 → 管理」完整路径。
  - **设置板块**：先介绍设置顶部的领域标签，再在同一页面内部依次切换模型、权限，以及用户开场
    选择的记忆、Skills、VelarOS Control；插件市场固定为设置板块最后一个功能页。模型、权限、
    Skills 和插件不再作为页面导航之后彼此独立的公共步骤。
- **页面板块完成后**：先聚焦下方完整会话栏，介绍会话组、组内成员与工作区的关系，再让用户点击文件夹按钮
  创建真实演示会话组，认识组内成员的创建与切换；之后通过文件夹右侧「+」添加日常任务、项目开发
  或网页办公。随后亲手点击该演示组的归档按钮并在真实确认框完成归档，再由左下角账户面板进入
  「归档」管理页，查看聊天/Workbench 分区、搜索、恢复和永久删除能力；最后亲手恢复演示组并自动
  返回会话页，形成「创建 → 归档 → 管理 → 恢复」闭环。任一交互步骤跳过时会直接越过整段归档链路，
  进入会话搜索，不在缺失的弹窗或页面锚点上等待。归档闭环完成后才介绍按标题或聊天内容搜索会话。
  用户点击搜索按钮会直接把引导接力到真实搜索面板，面板打开后把焦点交给搜索输入框，可立即键入查询；
  离开该步骤时会主动收起搜索面板，再进入 Dock 教学，避免弹层残留或锚点断开。
  最后高亮顶部工作区 Dock，明确它
  与侧边栏操作的是同一个会话组：侧边栏适合整理多个组，Dock 适合在当前组内快速切换和添加。
  Dock 菜单打开时聚光孔会同步扩展，点击「操作好了」后自动收起。
- **项目分支**：从右侧占位页进入项目开发后，用户可新建空项目或打开已有目录；随后决定留在项目工作区，
  还是打开绑定同一目录的独立 Workbench。后者通过 `workbenchTourContinuation` 接力，继续教学
  已有项目会先高亮真实 CodeGraph 选择弹窗，让用户自己选择构建或跳过；新项目因为没有代码内容，不显示这个提示，以后仍可从右上角主动构建。
  之后继续教学文件树、编辑器、底部工具、右侧 AI，并在 Workbench 内完成对应的选题/配置/发送/等待闭环；
  演示结束后先落盘跨窗口 continuation，再自动关闭这次由引导打开的独立 Workbench 窗口；主窗口随后
  从侧边栏页面、会话组到顶部 Dock 继续公共尾段，
  不会漏掉会话教学或可选功能。
- **网页分支**：先让用户从四张卡片选择自己填写网址、Hacker News、GitHub Trending
  或 MDN 教程。网址与任务严格分开：网址先进入左侧起始页输入框，由用户在框内按回车打开；
  有效提交会发出具名事件并自动推进，不再要求右侧二次确认。打开后立即按顺序讲解顶部工具栏、
  受控网页区与可选的 **选取元素**，然后任务描述才进入右侧真实输入框。预设描述会安全地展示
  截图理解、页面结构理解、鼠标、键盘、滚动与导航能力；不要求登录、提交、购买等敏感操作。
  发送后聚光完整浏览器自动化舞台，同时保留左侧网页与右侧对话/工具过程；
  完整演示后进入继续追问，最后讲解右上角
  网页区/辅助区/对话区显隐按钮。选取元素教学会让用户亲手进入选取模式、
  在网页中记录一个或多个元素/连续操作，再点一次按钮结束，并高亮输入框里的真实元素标签；
  若 Agent 没有打开页面或左侧仍是起始页，这段可直接跳过，也会说明可从下方再次让 Agent 打开，
  或使用顶部地址栏手动打开，不会进入无网页的等待步骤。
  跳步、返回或关闭引导都会主动结束选取模式，避免十字光标残留。浏览器退出只隐藏网页区，不切换工作区。全屏聊天会恢复
  普通工作区的单栏宽度与左右留白，浏览器侧栏聊天仍使用紧凑布局。
- **日常输入框内顺手讲解**：Office 文档、Widget 作图与 HTML Artifact 流式预览不再放到工作区演示后的
  公共收尾，也不会进入项目或浏览器工作区讲解。日常任务第一次打开输入框「+」菜单时，按用户开场勾选结果
  就地插入对应说明；Office 进入「插件」，Widget 与 HTML Artifact 则进入和「插件」并列的「渲染」子菜单，
  两种结果形态在该子菜单中并列。
  Widget 与 HTML Artifact 不会同时出现；说明结束后直接接回模型与发送步骤，不要求用户再次打开「+」。
  菜单项不存在时快速跳过，不退化成错误的居中定位。
- **公共收尾**：页面教学板块完成后，会话组创建与组内工作区 → 归档管理闭环 → 会话搜索 →
  等效的顶部 Dock 连贯讲完，随后直接进入账户入口与收尾。记忆、Skills 和 VelarOS Control
  仅在用户开场勾选且主动进入设置板块时插入；任务页基础教学则由用户点击任务入口触发，不再作为
  Dock 之后的孤立可选步骤。VelarOS Control 会引导用户打开
  Skill 市场并高亮真实卡片，
  开发实例启动时从当前源码重建本地 Skill 市场，避免未发布版本误读远端旧清单；
  模型配置详解（服务商/默认模型/辅助模型）和权限确认模式（锚 `data-settings-advanced-runtime`）完成后，
  普通用户会真实进入插件页并高亮可用选项。收尾先让用户点击左下角账户入口，
  再在同一条主引导内高亮真实「新手引导」菜单项。点击该菜单项会替换当前收尾运行态并立即
  从第一步重新开始，不会因“已有引导正在运行”的门控卡住；点击「认识哈基米」会召唤哈基米并主动显示问候气泡，
  随后的最后一步明确说明可通过右键菜单「退出哈基米」，也能从设置→系统再次召唤；关闭/跳过不会再额外创建第二层“重开入口”引导。
  资格：AirJelly 推荐步 `when` = `officialAccount` 且目录已下发 AirJelly；
  管理员不自动等同官方成员。内容版本为 38，旧展示记录自动失效并展示一次。
- **开放范围**：自动开播与账号菜单「重新观看」对官方、管理员和普通用户全部开放；
  账号差异只用于过滤插件内容。正常走到收尾时会连续展开左下角账户面板并聚焦真实的
  「新手引导」菜单项，随后召唤哈基米并讲解退出方式；手动关闭或跳过则直接结束，不再关闭后又弹一次。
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
