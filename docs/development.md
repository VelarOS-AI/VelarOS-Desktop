# 开发

能力格式、Codex/Markdown 导入、宿主 SDK 与导入规则见 [Feature 能力系统](features.md)。

## 准备

开发工具链使用 Node 24.22.0 LTS 和 Bun 1.4.3；安装包携带同版本 Node，包管理版本由根清单的 `packageManager` 固定。

Desktop 通过固定 GitHub Release 归档消费 Platform 基础包、能力包和 UI，三者直接使用精确资产 URL。基础与能力包放在主进程运行依赖，UI 放在 devDependencies。正式消费清单、发布库归档清单和锁文件不保留 overrides 或 resolutions；普通 Bun 解析必须使用唯一基础实例，不能满足时回依赖所属仓修复，不增加本地覆盖。临时开发覆盖不得提交到正式清单或锁文件。仓内私有包仍使用 workspace:。锁文件记录完整依赖与 integrity，归档来源、版本、提交和校验值记录在 `resources/runtime-snapshot.json`；`build/runtime-packages` 只用于归档核验，不参与解析。先安装 GitHub CLI（`gh`），再准备快照和安装依赖：

```sh
node scripts/publishing/platformSnapshot.mjs
bun install --frozen-lockfile
```

Platform 与 UI 仓库及固定版本 Release 均已公开；归档可匿名读取，快照脚本使用 `gh` 下载并核对清单中的哈希。当前清单中的 UI 也由快照脚本下载，不是直接从 GitHub Packages 安装；仅在联调其他私有 registry 包时才需要通过环境注入 `NODE_AUTH_TOKEN`。`.npmrc` 只保留变量引用，不能填入真实令牌。

下载失败时先核对清单中的仓库、tag 和资产名，以及当前账号的读取权限；不要删除锁文件或改成不固定的最新版绕过。恢复已有归档后，可用 `node scripts/publishing/platformSnapshot.mjs --verify-only` 离线核对。

联调 `../VelarOS-Platform` 或 `../VelarOS-UI` 时，先由所属仓构建公开发行目录或生成固定归档。基础 `@velaros-ai/velaros` 与扩展 `@velaros-ai/capabilities` 必须精确同版；不能把旧统一包或兄弟仓源码路径当成新能力包。临时链接只对已生成公开 dist 的包目录执行 `bun link`，Desktop 再按实际联调范围链接对应包；临时 file/link 来源不进入正式清单。

Desktop 只经公开包入口导入。依赖有改动先在所属仓验证并重新构建；已链接的公开产物由开发监听链按所属包触发主进程重建。固定归档消费不读取兄弟仓源码。

PPTX 预览统一使用官方 `@file-viewer/*@3.3.7` 发行包。Chromium 回归通过真实发行入口核对图表缩放、放映重挂载和字体渲染。此前 3.3.1 使用的源码补丁已退役，记录见 [依赖补丁](../patches/README.md)。

固定快照的具体版本以清单为准，不在本文重复维护版本表。正式打包使用这份清单及锁文件，在隔离安装中验证接口与启动行为。

开发版使用项目固定的 Node 环境。发行版通过 Electron 启动器执行 Node，种子提供 npm 和 Platform 定义的三个基础包 execa、globby 和 diff，分别用于执行命令、查找文件和比较文本。Python 等本机工具优先复用，缺失时可在「设置 → 插件 → 工具」打开上游下载页。

## 日常命令

| 命令                                | 说明                                                                                                |
| ----------------------------------- | --------------------------------------------------------------------------------------------------- |
| `bun run dev`                       | 快速构建 main/preload，启动 renderer 的 Vite dev server 与 Electron；main 改动只重建，输入 `r` 重启 |
| `bun run scripts:run dev:auto`      | 同上，main/preload 改动后自动重启 Electron                                                          |
| `bun run scripts:run dev:sourcemap` | 带 main/preload sourcemap 启动                                                                      |
| `bun run scripts:run dev:smoke`     | 启动开发版并确认页面能加载                                                                          |
| `bun run typecheck`                 | 顺序检查四个类型分区（node、node-tests、web、web-tests），全量约 5 秒                               |
| `bun run test`                      | 五分钟内逐文件隔离跑全部日常回归，最多四路（--native 单独跑原生验收）                                                |
| `bun run check -- --scope source`   | 批次提交前集中检查源码；另选最小必要的受影响测试，CI 使用同一源码入口                                |
| `bun run scripts:help`              | 列出全部根命令与用途                                                                                |

开发版在 Electron 初始化期间预热渲染入口、应用运行时和聊天页。依赖扫描仍覆盖全部页面；扫描结果完整时立即交付已完成的预构建，避免首屏继续等待模块抓取。渲染进程热更新、调试映射和生产分包保持原有行为。

启动时的依赖内容校验每批并发读取最多 8 个文件，不逐文件同步读取或额外查询时间戳。缓存身份由路径和实际字节决定，相同内容重新构建不清空预构建缓存；同大小、同时间戳的字节变化仍会失效。启动日志分别记录启动器模块加载、主进程构建和依赖校验耗时。

开发版应用数据根是仓库的 `.velaros/data`；账号存储由 `VELAROS_SHARED_DATA_ROOT` 独立决定，默认与同机其他实例共享。隔离测试须同时设置 `VELAROS_DATA_ROOT`、`VELAROS_SHARED_DATA_ROOT` 和 `VELAR_HOOKS_PORT=0`，避免使用真实账号及占用中的 Hook 端口。再次 `bun run dev` 会先结束已有的开发版。
停止或替换开发实例时先向 Electron 主进程发送退出信号，保留 renderer 完成同步保存；主进程退出后回收残余子进程，超过 5 秒才强制结束进程组。

`@velaros-ai/engineering` 提供 CLI、检查引擎、宿主边界、质量调度、测试隔离与类型分区执行器。`packages/arch-guard-velaros` 通过 `workspace:*` 提供 Desktop 产品规则。独立运行 `check:architecture` 或 `bun run test` 会先构建该包；`check` 共用一次构建。

## 测试

测试放在 `tests/`，路径镜像被测代码（`tests/src/...`、`tests/scripts/...`）。单个文件：

```sh
bun test ./tests/src/path/to/example.test.ts
node --test tests/scripts/path/to/example.test.mjs
```

同进程按整目录跑会跨文件串 mock；`bun run test` 保留逐文件独立进程，最多四路执行。读源文件做正则断言的测试不进类型分区，改签名或删分支后要把相关测试逐个跑一遍。

日常按完整相关批次合并验证，只选最小必要的受影响文件，多个文件经 `bun run test -- <路径…>` 一次运行。主 agent 统一安排，子 agent 不各自整仓检查；保留已通过结果，失败只补实际修复或未覆盖项。不默认启动全量回归、压力测试、长时间 E2E、大型矩阵或反复生产构建。公开接口、持久化和进程边界需要实证时，选择最小真实单轮场景；等价的小删改不新增镜像测试。

Feature 的产品合同通过 `@velaros-ai/capabilities/features` 消费，底层 Skill 环境按公开能力入口接入。Desktop 接缝包括：`FeatureImport.test.ts` 的保真与路径边界、`FeatureService.test.ts` 的导入、安装代次、卸载与取消、`SkillEnvironmentOwner.test.ts` 的后台租约、`IpcLifecycle.test.ts` 的来源与参数检查，以及 `runtime.test.mjs` 的真实 Node 与宿主 SDK 交付。界面在隔离数据根下打开 `#/settings?tab=features`；会话手选与人员默认引用共同决定预载上下文，草稿、队列和发送请求只保存能力身份与安装代次。全部已安装能力均可发现和按需加载，主进程从实际安装清单装配完整贡献。

Skill 依赖安装直接使用 Platform 的 `createNpmSkillInstaller`，本地 `file:` 依赖的复制与发布后可读性由该安装器保证。`StandardNodeRuntime.test.ts` 使用应用自带的 Node 与 npm 验证实际安装、锁文件恢复和生命周期脚本授权。

## 门禁

四仓的快速入口是 `bun run check:fast`。Desktop 日常批次使用等价的 `bun run check -- --scope source`，配合上述必要相关测试。无 scope 的 `check` 仍是全量入口，只在确有完整检查需求时使用；以下是运行器的实际边界，不要求每批启动全量回归。

`bun run check` 通过 `runQualityChecks.mjs` 在 240 秒共享预算内运行全部源码门、一次日常回归、lint、格式和四个类型分区。架构包只构建一次；独立源码门最多两路、测试最多四个隔离进程，lint 与类型检查顺序执行。测试不再从源码门中重复启动。单独 `bun run test` 的预算为 280 秒；超时终止进程树、报告未完成项并失败。CI 将同一入口按 `--scope source` 与 `--scope tests` 分到两个并行 Ubuntu job；每个 job 限制五分钟，恢复校验过的快照并冻结安装后，各执行一次对应检查，避免双核机器同时争抢类型程序与测试资源。逐项耗时与诊断保存在 `.velaros/workspace/checks/{quality,tests}.json`。原生 Electron、ASAR、浏览器验收显式运行 `bun run test -- --native`。各门的判据见 `scripts/checks/README.md`，回归范围见 `tests/README.md`。

- 棘轮基线只准缩小：修掉存量后用对应的 `:update` 命令收紧，别用它把新违规抬进基线。
- arch-guard 的 code-style 规则按默认级别执行；检查和修复须保留值、短路求值与字段存在语义，不为统一拼写强制改写。按模块成批完成后统一验证。规则确实不适用的地方写 `// @arch-guard:suspend <规则> 理由：…`；它管其后三十来行内的同一规则，所以紧贴着放。
- 格式化由 Biome 执行。提交前运行 `bun run format`，源码门会检查 `biome.json` 覆盖的文件。

## 验证改动

- **类型与门禁**：集中运行 `bun run check -- --scope source`；仅复核一侧时使用既有类型分组与相关静态门，遵守原资源限制。已通过结果保留，不因小改动重复全套。
- **Lint 资源**：`bun run lint` 按类型分区逐个启动独立进程，每个进程最多 2GB、45 秒，结束即释放类型程序；应用源码和测试各以最多 100 个文件为一组，独立架构规则包以最多 150 个文件为一组，只加载该组及原分区的全局声明、导入图，逐文件顺序检查，JS 与声明文件最后统一检查，规则不缩减。分区超过资源上限时继续拆分。`lint:fix` 使用同一调度。
- **构建**：`node_modules/.bin/electron-vite build` 后 `node scripts/build/verifyElectronOutput.mjs`。
- **真实运行**：`bun run scripts:run dev:smoke`，或以 `--remote-debugging-port` 启动已构建的应用，经 CDP 在渲染进程里执行检查脚本、截图；不要接管用户屏幕。
- **构建产物能不能起来**：开发服务器不分块，只在打包产物里出的毛病（分块的执行顺序、懒加载）`dev:smoke` 看不到。构建后跑 `VELAROS_DATA_ROOT=<临时目录>/data VELAROS_SHARED_DATA_ROOT=<临时目录>/shared VELAR_HOOKS_PORT=0 node_modules/.bin/electron . --velaros-mac-launch-smoke-test`：界面渲染出内容才打印 `VELAROS_MAC_LAUNCH_SMOKE_OK` 并以 0 退出，界面空白以 1 退出。三个变量都要给：数据根隔离本机数据与单实例锁，共享根隔离各产品共用的登录态（不给就是拿真实账号启动），端口 0 避开正在运行的应用占着的 Hook 端口。开发版开着的时候到单独的 worktree 里构建，别和它抢 `build/electron`。
- **驱动运行中的应用**：`node scripts/tools/velar-hooks.mjs <命令>` 发任务、看状态、批准、截图，详见 [headless-driving.md](./headless-driving.md)。测试会话是真会话，测完删掉。
- **Electron Node 兼容性**：运行 `node --test --test-name-pattern="Electron Node mode" tests/scripts/conversation/script-process.test.mjs`。测试只对临时 Electron 副本开启 Node 模式和 `NODE_OPTIONS`，使用真实会话脚本执行链核对能力加载与子进程回收，再验证 npm 安装依赖时能调用 `node`。Windows 使用 .NET Framework 编译实际的轻量命令入口，macOS 使用对照启动脚本。

## 提交

常驻提示词的字符数检查是评审预算，不是运行时截断上限。预算字段旁说明适用场景与容量理由；必要合同、示例和错误恢复说明优先保留，确有需要时同步提高预算并验证任务行为，不为通过检查删减系统能力。Desktop 的标准 Node 集成场景预算为 5,100 字符，覆盖 Platform 的任务收尾与并行调用指导，以及项目优先使用事务、保留工具链例外和减少重复读取的说明；计数前归一化工作目录。此处仅为提示内容评审预算，不改变模型真实上下文窗口或运行时限制。

提交前逐项核对暂存集（`git status`、`git diff --cached --stat`），只暂存本次改动；不要用 stash。提交信息首行是 `type(scope): 简述`，正文说清为什么。推送由用户决定。

## 模型与辅助功能配置

已有配置文件无法解析或结构无效时，保留原件并明确报错，不自动重置；已选供应商不可用时保留该选择，由用户明确重选。

模型设置的密钥和服务地址在编辑期间只更新当前供应商草稿，失去焦点后提交对应字段；保存失败保留输入，旧回执不覆盖后续编辑。设置页只在点击校验按钮时验证连接，不在输入或失焦时自动校验，也不显示保存中提示。

AI 模型设置提供同级的 OpenAI-compatible Gateway（Chat Completions）和 Codex CLI（Responses）。Desktop 使用已选连接和协议。Platform 模型层根据供应商明确拒绝的协议或可选请求字段执行兼容回退，界面按实际回执记录用量。

Codex CLI 预设的推理、凭据校验和模型目录请求都使用 Desktop 的系统代理传输。

「AI 模型 → 辅助模型功能 → 辅助模型」默认开启并跟随每轮主模型，可从已配置的供应商目录选择独立模型。选择和开关保存在 `system.auxiliaryModel`，下一次提交读取新配置。选择「跟随主模型」清空 provider 和 model。关闭后仅保留规则交接，后台任务不会改变聊天的运行阶段。下一步建议由 `nextSuggestions` 单独控制，默认开启，关闭时仍可更新工作简报。开启后，后台复盘参考同一上下文最近六轮可见发言与交付结果，给出最多三条能直接发送的后续消息。新输入、附件或新回合会使旧建议失效。长期记忆 Feature 独立控制本地个人偏好、成员约定和项目规则的自动保存，详见 [记忆](memory.md)。自动约定经用户明确更正后可更新，撤回、过期或预留期间停止召回，用户手工编辑与删除优先。活动和只读会话共用会话目录中的复盘用量回执，按任务调用 `taskLedger()` 查看。

会话目录内的 `reviews.json` 持久化复盘卡片，按原输入关联回复，加载时核对账号和上下文。记忆写入后可按修订号撤销。待批准技能不持有模型或会话句柄，重启后仍可在原回合决定是否入库。批准或取消沿用原复盘请求更新用量回执。

主模型交付后静默复盘，合并工作简报、交付核验、下一步建议、自动记忆和技能沉淀。思考深度默认自动，手动提高时同步增加输出余量。因长度截断可额外重试三次，携带上一轮可见结果与精简要求。新消息不打断已交付回合的记忆和技能处理。关闭辅助模型后跳过复盘，已有记忆的召回和显式操作仍由记忆插件控制。工具调用协议可在同文件的 `system.advancedRuntime.toolProtocol` 配置为 `auto`、`tools` 或 `text`。

新会话建议最多四条，下一步建议按最近对话推测三个不同方向。用户开始编辑或已有排队消息时，丢弃迟到建议。结构化输出由 schema 校验，展示只负责修剪空白、排序和去重。

个人页通过反馈对话框提交问题。人员执行中使用的 `velaros:feedback` 由 Desktop 宿主提供，收集应用环境与最近主日志、本机脱敏后按当前会话确认策略上传，成功回执带反馈 id。

反馈 ZIP 在解压前核对全部条目的路径和限额：压缩包最多 60 MB、100 个条目，单文件展开最多 5 MB，总展开最多 25 MB。仅解压支持的文本并校验实际大小和 CRC；二进制直接排除，上传包由脱敏文本重新生成。生成包最多包含 99 个证据文件与一份报告，报告计入展开预算；父目录只体现在文件路径中，两侧使用相同的条目与展开预算。

宿主指令要求带内嵌 JavaScript、正则的大段 HTML 优先走 当前执行协议的 `blobs` 原文绑定，用 `velaros:program` 的 `blobs` 读取。JSON 传输编码完成后，原文直接写文件或传给 `widget.show`，避免再套模板或手工反转义。展示前检查最终内容的脚本语法、浏览器 `input pattern` 的 `v` 标志与正反例；交互验收在浏览器中另行完成。指令改善生成流程，不能替代每份产物的实际验证。


## 能力与插件构建

桌面控制由 Computer Use Feature 中的 Cua Driver 提供。`bun run scripts:run build:computer-use` 校验固定发行档的 SHA-256，提取当前平台的可执行文件和许可证。

`bun run scripts:run build:plugins` 为当前平台生成 Office、MarkItDown、浏览器和电脑控制的独立归档，输出至 `artifacts/plugins/`。`manifest-<platform>-<arch>.json` 记录每个归档的版本、文件名、字节数和 SHA-256。Lite 从当前发布目录按需安装，Pro 随安装介质交付相同归档。功能中心可独立更新已安装的 Feature。安装、权限和发布约定见[能力系统](features.md)。

## 发版执行策略

Desktop 发版默认直接运行构建、打包、签名、公证和上传，不自动重跑源码测试、快照回归、全量 check 或安装包启动/更新冒烟测试。测试入口保留，打包报错后针对错误处理，不循环执行已完成验证。依赖恢复、冻结安装、源提交身份、签名、公证及发布资产完整性检查仍是产物生成和发布协议的一部分，不伪造成功回执。临时公开源码仓库发版时，成功或失败收尾均恢复私有。

## Windows 安装与数据

Windows Setup 为当前用户安装，向导只需选择一个可写的安装目录。静默安装的 `/D=` 参数指定安装路径，须放在命令最后。Desktop 在该目录下创建 `data/`，存放聊天、成员、记忆、设置和已安装能力。旧版外置数据保留在原处，新版从安装目录读取。

卸载默认保留 `data/`，重新安装到同一目录即可继续使用。勾选删除数据或静默卸载传入 `/DELETE_DATA` 时，才清理带 Desktop 归属标记的数据目录。覆盖安装与应用内更新保留 `data/`。
