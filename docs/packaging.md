# 打包与分发

用 electron-builder 打包桌面版。配置见根目录 [`electron-builder.yml`](../electron-builder.yml)。

## 打包命令

```bash
# macOS（Apple 芯片，产出 dmg + zip）
bun run scripts:run package:mac

# Windows（x64，产出 NSIS Setup.exe 安装向导）
bun run scripts:run package:win

# Linux（x64，产出 AppImage）
bun run scripts:run package:linux
```

安装包和未打包应用在 `artifacts/desktop/`（已 gitignore）。

仓库内生成内容统一收在三类目录：

| 根目录       | 子目录                                                                                       | 内容                                 |
| ------------ | -------------------------------------------------------------------------------------------- | ------------------------------------ |
| `.velaros/`  | `data/`、`workspace/`                                                                        | 开发数据、类型检查与构建缓存         |
| `build/`     | `electron/`、`sidecar-host/`                                                                 | 可重建的应用编译中间产物             |
| `artifacts/` | `desktop/`、`plugins/`、`mods/`、`skills/`、`release-metadata/`、`candidates/`、`agent-lab/` | 安装包、市场归档、发布清单与评测归档 |

- `package:*` 会先跑 `release:1.0` 专用门禁（组件 API、工具 schema、全仓类型、workspace preflight、当前差异架构和 diff 空白检查），再执行 production build 与打包；完整仓库清理仍使用 `bun run check`。
- 正式包必须在目标系统原生构建：macOS arm64、Windows x64、Linux x64。命令会先校验宿主，禁止从 macOS 交叉生成 Windows/Linux 包，避免把宿主机原生模块和资源误装进目标包。
- Windows 产物不是免安装 executable；安装向导允许选择“仅为我 / 所有用户”和安装目录，并创建开始菜单与桌面快捷方式。
- 只想快速验证打包装配、跳过重新构建：`bun run scripts:run package:dir`（用现有 `build/electron/` 直接装配一个未压缩目录产物）。

> 首次打包会自动下载对应平台的 Electron 二进制并重编译原生模块（better-sqlite3 等），稍慢。

## 正式版 Mod 发布清单

Mod 只承载轻量、可组合、用户可自定义且受宿主贡献点约束的能力。需要外部软件、SDK、原生运行
库、独立运行环境、浏览器桥或更深系统集成的能力必须作为资源插件独立交付；同一能力不得同时以
Mod 和插件两种身份发布。

官方 Mod 的交付位置由
[`resources/mods/release-mods.json`](../resources/mods/release-mods.json) 唯一决定。System、Project、
Memory、Browser 是默认随包核心 Mod。
其余官方 Mod 默认发布到 `artifacts/mods/` 对应的远端 Mod 市场。

- `computeruse` 插件统一交付工具注册、系统权限声明和平台 runtime；Mods 清单中没有
  Computer Use 身份。
- 每个可配置 Mod 都必须显式写 `true` 或 `false`。新增身份但漏配、写入未知身份或非 boolean 值时，
  `check:release-mods` 与 `release:1.0` 会直接失败。
- `false` 表示该官方 Mod 不进入应用包，Mods 页从远端市场下载经过签名的同 id `.velarmod`。
- 清单必须随源码提交，禁止用临时环境变量覆盖。这样同一 source commit、版本和平台不会构建出
  Mod 集合不同却身份相同的候选产物。

## 关于签名（重要）

macOS 已接入 Developer ID 签名与 Apple notarization；Windows 暂无代码签名证书。

## 正式包安全与性能门禁

- main、preload、renderer 的 production bundle 全部压缩，renderer 永远不生成 source map；发布前和 ASAR 打包后都会再次扫描 `.map`、TypeScript 源文件和 `sourceMappingURL`。
- 正式包强制关闭并隐藏“调试能力”设置，所有业务 `BrowserWindow` 禁用 DevTools，同时移除远程调试和 Node inspect 命令行入口。
- Electron Fuses 关闭 `RunAsNode`、`NODE_OPTIONS` 和 Node CLI inspect，开启 ASAR 完整性校验并只允许从 `app.asar` 加载应用代码。
- `app.asar.unpacked` 只允许原生二进制和数据；JS loader 留在受完整性保护的 ASAR 内。签名后还会校验 Developer ID、hardened runtime、公证票据与 Fuse 状态。
- 资源插件与 Desktop 主程序分离，不进入安装包。按需安装产物进入当前系统用户的 VelarOS 组织级共享资源根；Desktop、Workbench 等产品解析同一份，不在各自 `userData` 重复安装。Chromium locale 只保留中英文，压缩等级使用 `normal`，避免 `maximum` 带来的高耗时低收益。

这些措施会显著提高篡改和直接阅读成本，但客户端代码无法做到绝对不可逆；真正的密钥和发布权限不能放进 Desktop。

### macOS

- 使用 `Developer ID Application: zhenglian zhang (BQLV66VD9C)` 签名，开启 hardened runtime，并通过 `resources/packaging/entitlements.mac*.plist` 给 Electron/V8 及 helper 配置必需权限。
- `mac.forceCodeSigning: true` 会在证书缺失或失效时直接终止构建，防止静默发布未签名产物。
- `mac.notarize: true` 已开启。公证凭据只从环境变量或 macOS 钥匙串读取，不提交到仓库。
- Touch ID / Passkey 的 WebAuthn 平台认证器使用 `BQLV66VD9C.com.velaros.desktop.webauthn` 钥匙串组。Developer ID 直分发包必须嵌入 Apple Developer 后台为显式 App ID `com.velaros.desktop` 生成的 Developer ID provisioning profile，否则 macOS `taskgated` 会在主进程执行前拒绝启动。

发布机本地保存 profile 和对应元数据，二者都已被 Git 忽略：

```bash
# Apple Developer 下载的二进制 profile
resources/packaging/VelarOS_Developer_ID.provisionprofile

# 本地发布环境变量；至少记录 Team ID、Bundle ID、WebAuthn group、profile 路径和 notary profile
.env.release.local
```

生成或更新 profile 后先解码确认它授权了正确的 application identifier 和 keychain group：

```bash
security cms -D -i resources/packaging/VelarOS_Developer_ID.provisionprofile | plutil -p -
```

发布门禁会在构建前验证本地 profile 的 App ID、钥匙串授权和 `ExpirationDate`，剩余有效期不足 30 天也会拒绝打包；签名后会再次验证 App 内的 `Contents/embedded.provisionprofile`，最后真实启动 Electron 主进程。不得通过移除 WebAuthn entitlement 绕过门禁。

本机推荐把公证凭据保存为 `notarytool` 钥匙串 profile（密码提示中输入 Apple 账户的 App 专用密码，不是 Apple 账户登录密码）：

```bash
xcrun notarytool store-credentials "velaros-notary" \
  --apple-id "你的 Apple 账户邮箱" \
  --team-id BQLV66VD9C

APPLE_KEYCHAIN_PROFILE=velaros-notary bun run scripts:run release:mac
```

完整候选发布使用同一个本机钥匙串 profile：

```bash
bun run release --channel canary
```

Desktop 只允许 `stable` 与 `canary` 两种安装通道。发布脚本会把通道编译进主进程：官网稳定版安装包只跟随 stable，预览版安装包只跟随 canary；客户端配置不能改写。直接运行单平台打包命令时默认生成 stable，预览版必须从带 `--channel canary` 的一键发布入口构建。

修复已发布的同版本 Desktop 坏包时必须额外显式传入 `--replace-existing`；普通发布不要使用：

```bash
bun run release --channel canary --replace-existing
```

`release` 会自动使用 `APPLE_KEYCHAIN_PROFILE`，未设置时默认检查 `velaros-notary`。它先在本机构建、公证并 staged 上传 macOS 资产，再分别触发 Desktop 与 Plugins 两条 GitHub 工作流；Apple 证书和公证凭据不进入 GitHub。如果本机 `gh auth token` 无权写目标私有 Release 仓库，可仅在当前终端设置 `VELAROS_RELEASE_REPO_TOKEN`。

一键入口会先完成候选资产布局与远端配置预检，再开始耗时的 macOS 签名/公证。公证仍必须发生在最终 DMG/ZIP 生成之前，确保安装包内是已经装订票据的应用。

#### 重试与公证产物复用（强制）

- macOS 候选产物以 `source commit + version + platform + fileName + sizeBytes + SHA-256` 作为唯一身份。字段全部一致时，无论产物还在本机、已经 staged，还是只完成了部分上传，都必须视为同一份文件并直接复用。
- 开始 `package:mac` 或 `bun run release` 前先检查 `artifacts/desktop/`，把其他版本的 DMG、ZIP、blockmap 和 `latest-mac*.yml` 移出候选收集目录。不要等签名、公证完成后才处理混版文件。
- 上传、DNS、目录整理、catalog/manifest、远端 Windows/Linux 工作流或 GitHub 计费失败，不会让已签名、公证的 macOS 文件失效。重试时只补传缺失资产、补写清单或重跑失败的远端工作流，不得再次提交 Apple 公证。
- 重试前依次核对本地 staged manifest、远端 staged manifest 与 Release 资产。只要身份字段一致，就保留当前 DMG/ZIP、blockmap、更新元数据和 staged manifest。
- 仅当源码提交或版本变化、文件缺失/损坏、SHA-256 不一致，或签名/公证验证明确失败时，才重新构建并公证。

如果失败发生在 macOS staged 完成之后，重跑相同 source commit 的发布入口会直接复用远端 staged 资产。若失败发生在 staged 上传完成之前，先从上传/清单阶段恢复并完成 staged，不能直接重跑一键入口触发新的 macOS 构建。

签名并公证成功的正式包可直接打开，不应要求用户执行 `xattr` 绕过 Gatekeeper。

### Windows

未签名，SmartScreen 会弹「Windows 已保护你的电脑」→「更多信息」→「仍要运行」。不需要证书也能装。

## Windows 正式签名（后续）

- **Windows**：买代码签名证书（OV/EV），配 `win.certificateFile` / `certificatePassword`（或用云签名）。

## 图标

图标从**单一 SVG 真源自动生成**，不手放静态文件：

- 源：`src/renderer/public/velaros-icon.svg`（与 `brandIcon.ts` 的 `VelarSailIconSvg` 同一帆标，也是运行时窗口/favicon 图标）。
- `bun run scripts:run build:icon`（脚本 `scripts/build/generateAppIcon.mjs`）用 `@napi-rs/canvas` 把它渲染成 `resources/packaging/icon.png`（1024²，已 gitignore）。
- electron-builder 以 `resources/packaging/icon.png` 为源，**自动生成 mac 的 `.icns` 与 win 的 `.ico`**。
- `package:mac/win/linux` 已在打包前自动调用 `build:icon`，无需手动。

改图标只改那个 SVG 即可，打包会自动带上。

## 打进包的原生模块（排错参考）

主进程被 vite bundle 进 `build/electron/main`，应用本体只从 `node_modules` external require
`better-sqlite3` 与 `@napi-rs/canvas`。`asarUnpack` 只解包需要 `dlopen` 的 `.node` 文件；
SQLite 每个平台只保留当前目标的预编译文件。LanceDB 由资源插件提供，tokenizer 直接收进 main bundle。

## 随包内置技能（`resources/skills/` 进 ASAR）

`resources/skills/**` 由 `electron-builder.yml` 的 `files:` 收进 **app.asar**，相对路径与仓库里完全一致。
运行时按 `app.getAppPath() + 'resources/skills'` 解析（`src/main/agent/skills/BundledSkillProvider.ts`）
——开发下 `getAppPath()` 是仓库根、打包后是 `…/Resources/app.asar`，**两种形态共用同一个表达式，没有分支**。

为什么进 ASAR 而不是 `extraResources`：

- 这些 markdown 会进模型的系统提示，属于**提示词注入面**；放进受 `enableEmbeddedAsarIntegrityValidation`
  完整性校验的归档里，比放在用户可随手改写的 `Contents/Resources/` 目录更合适；
- 技能不需要真实文件路径，只被 `node:fs` 读取；主进程的 fs 对 ASAR 内路径是透明的。

代价是随包技能**打包后不可编辑**（这正是想要的：内置技能可停用不可改）。用户想要自己的版本有两条路：
在 `storage/skills/` 放同 id 的文件（最高优先级），或从技能市场装一份同 id 的新版（次高）。
三来源优先级 = **用户文件 > mod/市场 > 随包内置**，判决全文在 `BundledSkillProvider` 的类注释。

> 门：`scripts/checks/toolDescriptionBudget.mjs` 第⑤步机械核对 `files:` 里那一行还在。
> 删掉它，开发版照常绿而打包版所有 `skill:<id>` 指针全部 404——这类「两种形态行为不同」的断链
> 只能由门抓，别指望测出来。

## 外置插件与 Mod 市场打包

资源插件用于大型原生依赖、外部可执行程序和独立运行环境。当前目录包含 `codegraph`、
`markitdown`、`computeruse`、`whisper`、`lancedb`、`claude-agent`、`codex-agent` 与 `chatgpt`；它们通过
`plugins:build [ids...]` 构建、`plugins:archive [ids...]` 归档，再由 Cloud 插件目录下载。
Whisper 的构建缓存位于 `build/cache/whisper/`，缓存和 runtime 都不进入 Desktop 安装包。

不随包的官方功能 Mod 使用独立发布目录：

```bash
bun run scripts:run mods:archive
```

命令读取 `resources/mods/release-mods.json`，为每个市场 Mod 生成经过 Ed25519 签名的
`.velarmod` 与 `mods-manifest.json`，输出到 `artifacts/mods/`。运行时 Mods 页下载后仍经过
SHA-256、签名、权限确认和统一安装器。

### 前端库「双份重复」瘦身

`main` 与 `renderer` 都由 vite 打包（`build/electron/main` + `build/electron/renderer`），纯前端库（mermaid/@phosphor-icons/cytoscape/date-fns/shiki/react-dom/katex/d3…）已 tree-shake 进 `build/electron/renderer`；但因它们在 `dependencies` 里，electron-builder 又把**整包原始版**塞进 asar 的 `node_modules`，运行时永不加载 = 死重量。已在 `electron-builder.yml` 的 `files` 里用 `!node_modules/<pkg>/**` 排除（约 −109M）。

判据：这些包不在 `build/electron/main` 的运行时 `require()/import()` 传递闭包内。**新增排除前务必核对闭包**，且**切勿排除动态加载的依赖**——如 `@lancedb/lancedb-<platform>`（运行时拼平台包名 require）、`pyright`（子进程 spawn），静态扫描看不到它们但必须保留。

**资源插件运行时怎么工作**：

- 插件面板列出上述资源插件；未安装的显示为 `missing`，可点安装。
- `AppResourcePluginService.listCatalog()` 固定枚举插件闭集，缺失时状态为 `missing` 或
  `fallback`，`installSource` 为 `not-installed`。
- 安装走 `AppResourcePluginInstaller`：使用当前 VelarOS 登录令牌从 Cloud 拉 `manifest.json` → 由 Cloud 鉴权并代理流式下载 tar.gz（带进度）→ sha256 校验 → 解压到用户数据目录 → resolver 即时点亮，**无需重启**。Desktop 不直接访问 GitHub 或其他插件产物上游。
- 资源缺失且未安装时，`*Resolver.resolve()` 返回 `null`，对应能力**优雅关闭、不崩**。

**本地插件产物验证：**

```bash
bun run scripts:run plugins:build             # 或在后面追加指定插件 id
bun run scripts:run plugins:archive           # 生成当前平台 tar.gz + manifest.json
```

`chatgpt` 是 ChatGPT 网页桥；它把校验过的 VelarOS-Extension Release zip 封装到
`build/electron/resources/chatgpt`：

```bash
VELAROS_CHATGPT_PLUGIN_ARTIFACT=/absolute/path/to/VelarOS-Extension-X.Y.Z.zip \
  node scripts/build/packageChatGptPlugin.mjs
```

未显式指定制品时，插件构建会下载并校验脚本中锁定版本与 SHA-256 的官方 Extension Release。
本地联调需要源码热更新时可设置
`VELAROS_CHATGPT_PLUGIN_SOURCE=/absolute/path/to/VelarOS-Extension`。

`claude-agent` 与 `codex-agent` 分别交付 Claude SDK/CLI 和 Codex SDK/CLI。安装并启用后，它们
通过同一开发引擎注册表注入 Claude 与 ChatGPT 工作区入口；未安装或停用时入口不存在。网页桥
不注册 Codex 开发引擎，三者没有重复身份或管理入口。

插件使用完全独立的发布通道。正式发布按每个 `plugin id + version` 查询公开 GitHub Release：单个插件版本已有完成 manifest 时只跳过该插件；其余变化插件继续构建；全部插件都一致时整条 Plugins 工作流不触发。缺失版本先在本机生成并 staged 上传 `darwin-arm64`，再由独立的 Windows/Linux plugin job 构建另外两个平台。Cloud 保存 tag + asset ID 并匿名读取公开资产；Desktop 固定通过 `/v1/plugins/*` 获取当前目录，不保存或推断上游地址。

**端到端验证**：资源插件验证清单、下载、校验与即时激活；Mod 市场验证远端清单、签名、
权限确认与免重启激活。

> 本地执行 `plugins:archive` 仍只生成当前机器的平台。一键发布会先把有变化的 darwin-arm64 插件 staged 上传；`Release Plugins` 工作流只处理这些插件 ID 的 win32-x64、linux-x64 产物，并从三个 staged 清单汇总部署。
