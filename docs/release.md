# 打包与发布

安装包由 electron-builder 在目标系统原生构建；发布候选由受控发布机本机签名、上传并汇总到 VelarOS-AI/VelarOS-Releases，Cloud 再切换 current。

## 打包

用 electron-builder 打包桌面版。配置见根目录 [`electron-builder.yml`](../electron-builder.yml)。

### 打包命令

```bash
# macOS（Apple 芯片，产出 dmg + zip）
bun run scripts:run package:mac

# Windows（x64，产出 NSIS 安装向导与 ZIP 更新包）
bun run scripts:run package:win

# Linux（x64，产出 AppImage）
bun run scripts:run package:linux
```

安装包和未打包应用在 `artifacts/desktop/`（已 gitignore）。

仓库内生成内容统一收在三类目录：

| 根目录       | 子目录                                         | 内容                         |
| ------------ | ---------------------------------------------- | ---------------------------- |
| `.velaros/`  | `data/`、`workspace/`                          | 开发数据、类型检查与构建缓存 |
| `build/`     | `electron/`                                    | 可重建的应用编译中间产物     |
| `artifacts/` | `desktop/`、`release-metadata/`、`candidates/` | 安装包与发布清单             |

- `package:*` 会先跑 `check:release` 门禁（对话运行时用例、全部类型分区、完整架构检查和 diff 空白检查），再执行 production build 与打包；日常改动仍用 `bun run check`。
- 正式包必须在目标系统原生构建：macOS arm64、Windows x64、Linux x64。命令会先校验宿主，禁止从 macOS 交叉生成 Windows/Linux 包，避免把宿主机原生模块和资源误装进目标包。
- Windows 首次安装使用 NSIS 向导，可选择“仅为我 / 所有用户”和安装目录，并创建开始菜单与桌面快捷方式。
- 只想快速验证打包装配、跳过重新构建：`bun run scripts:run package:dir`（用现有 `build/electron/` 直接装配一个未压缩目录产物）。

> 首次打包会自动下载对应平台的 Electron 二进制并重编译原生模块（better-sqlite3 等），稍慢。

### Windows 应用内更新

从 0.2.3 起，应用内更新下载 ZIP，校验后在独立目录解压；应用退出后，由程序目录外的 Node 进程替换 EXE、ASAR 和运行资源。替换失败恢复旧程序，会话数据、设置、卸载程序和用户额外放入的文件保留。

`afterPack` 生成 `windows-update-manifest.json` 与独立更新进程。打包结束后将 ZIP 的大小和 SHA-512 写入 `latest.yml`，发布目录同时记录其 SHA-256 和签名证明。Windows 原生验证应覆盖立即重启更新、退出时自动更新、回滚和数据保留。

0.2.1 等使用旧校验逻辑的版本需要先手动安装一次修复版，之后使用应用内文件替换更新。

### 关于签名（重要）

macOS 已接入 Developer ID 签名与 Apple notarization；Windows 暂无代码签名证书。

### 正式包安全与性能门禁

- main、preload、renderer 的 production bundle 全部压缩，renderer 永远不生成 source map；发布前和 ASAR 打包后都会再次扫描 `.map`、TypeScript 源文件和 `sourceMappingURL`。
- 正式包强制关闭并隐藏“调试能力”设置，所有业务 `BrowserWindow` 禁用 DevTools，同时移除远程调试和 Node inspect 命令行入口。
- Electron Fuses 关闭 `RunAsNode`、`NODE_OPTIONS` 和 Node CLI inspect，开启 ASAR 完整性校验并只允许从 `app.asar` 加载应用代码。
- `app.asar.unpacked` 只允许原生二进制和数据；JS loader 留在受完整性保护的 ASAR 内。签名后还会校验 Developer ID、hardened runtime、公证票据与 Fuse 状态。
- Chromium locale 只保留中英文，压缩等级使用 `normal`，避免 `maximum` 带来的高耗时低收益。

这些措施会显著提高篡改和直接阅读成本，但客户端代码无法做到绝对不可逆；真正的密钥和发布权限不能放进 Desktop。

#### macOS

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

APPLE_KEYCHAIN_PROFILE=velaros-notary bun run scripts:run package:mac
```

完整候选发布使用同一个本机钥匙串 profile：

```bash
APPLE_KEYCHAIN_PROFILE=velaros-notary bun run release --channel stable
```

Desktop 只允许 `stable` 与 `canary` 两种安装通道。发布脚本会把通道编译进主进程：官网稳定版安装包只跟随 stable，预览版安装包只跟随 canary；客户端配置不能改写。直接运行单平台打包命令时默认生成 stable，预览版必须从带 `--channel canary` 的一键发布入口构建。

修复已发布的同版本 Desktop 坏包时必须额外显式传入 `--replace-existing`；普通发布不要使用：

```bash
bun run release --channel canary --replace-existing
```

`release` 会自动使用 `APPLE_KEYCHAIN_PROFILE`，未设置时默认检查 `velaros-notary`。它只在当前 Apple Silicon Mac 本机构建、公证、staged 上传 `darwin-arm64`，再用 Keychain 内的 catalog attestation 私钥在本地汇总候选；不会触发 GitHub Actions。静态 Release API 上传只使用当前 `gh auth token`。

一键入口会先完成候选资产布局与远端配置预检，再开始耗时的 macOS 签名/公证。公证仍必须发生在最终 DMG/ZIP 生成之前，确保安装包内是已经装订票据的应用。

##### 重试与公证产物复用（强制）

- macOS 候选产物以 `source commit + version + platform + fileName + sizeBytes + SHA-256` 作为唯一身份。字段全部一致时，无论产物还在本机、已经 staged，还是只完成了部分上传，都必须视为同一份文件并直接复用。
- 开始 `package:mac` 或 `bun run release` 前先检查 `artifacts/desktop/`，把其他版本的 DMG、ZIP、blockmap 和 `latest-mac*.yml` 移出候选收集目录。不要等签名、公证完成后才处理混版文件。
- 上传、DNS、目录整理或 catalog/manifest 失败，不会让已签名、公证的 macOS 文件失效。重试时只补传缺失资产或补写清单，不得再次提交 Apple 公证。
- 重试前依次核对本地 staged manifest、远端 staged manifest 与 Release 资产。只要身份字段一致，就保留当前 DMG/ZIP、blockmap、更新元数据和 staged manifest。
- 仅当源码提交或版本变化、文件缺失/损坏、SHA-256 不一致，或签名/公证验证明确失败时，才重新构建并公证。

如果失败发生在 macOS staged 完成之后，重跑相同 source commit 的发布入口会直接复用远端 staged 资产。Windows 与 Linux 必须由各自受控发布机从同一 source commit 独立 staged，并在本地刷新 catalog，不能从 Mac 交叉构建。

签名并公证成功的正式包可直接打开，不应要求用户执行 `xattr` 绕过 Gatekeeper。

#### Windows

未签名，SmartScreen 会弹「Windows 已保护你的电脑」→「更多信息」→「仍要运行」。不需要证书也能装。

### Windows 正式签名（后续）

- **Windows**：买代码签名证书（OV/EV），配 `win.certificateFile` / `certificatePassword`（或用云签名）。

### 图标

图标从**单一 SVG 真源自动生成**，不手放静态文件：

- 源：`src/renderer/public/velaros-icon.svg`（帆标，也是运行时窗口/favicon 图标）。
- `bun run scripts:run build:icon`（脚本 `scripts/build/generateAppIcon.mjs`）用 `@napi-rs/canvas` 把它渲染成 `resources/packaging/icon.png`（1024²，已 gitignore）。
- electron-builder 以 `resources/packaging/icon.png` 为源，**自动生成 mac 的 `.icns` 与 win 的 `.ico`**。
- `package:mac/win/linux` 已在打包前自动调用 `build:icon`，无需手动。

改图标只改那个 SVG 即可，打包会自动带上。

### 打进包的原生模块（排错参考）

主进程被 vite bundle 进 `build/electron/main`，应用本体只从 `node_modules` external require
`better-sqlite3` 与 `@napi-rs/canvas`。`asarUnpack` 只解包需要 `dlopen` 的 `.node` 文件；
SQLite 每个平台只保留当前目标的预编译文件，tokenizer 直接收进 main bundle。

#### 前端库「双份重复」瘦身

`main` 与 `renderer` 都由 vite 打包（`build/electron/main` + `build/electron/renderer`），纯前端库（mermaid/@phosphor-icons/cytoscape/date-fns/shiki/react-dom/katex/d3…）已 tree-shake 进 `build/electron/renderer`；但因它们在 `dependencies` 里，electron-builder 又把**整包原始版**塞进 asar 的 `node_modules`，运行时永不加载 = 死重量。已在 `electron-builder.yml` 的 `files` 里用 `!node_modules/<pkg>/**` 排除（约 −109M）。

判据：这些包不在 `build/electron/main` 的运行时 `require()/import()` 传递闭包内。**新增排除前务必核对闭包**，且**切勿排除动态加载的依赖**——运行时拼平台包名 require 的包、以子进程 spawn 的可执行包，静态扫描看不到它们但必须保留。

## 发布候选

### 当前发布策略

Desktop 的原生包只允许在对应平台的受控发布机上构建、签名、验证和上传：

- Apple Silicon Mac 只产生并上传 darwin-arm64。
- Windows x64 发布机只产生并上传 win32-x64。
- Linux x64 发布机只产生并上传 linux-x64。
- 每台发布机在上传自己的 immutable staged 回执后，使用同一 source commit 和同一 catalog
  attestation 身份在本地重新汇总当前已经就绪的平台。

仓库里没有 GitHub Actions 工作流；构建、检查、上传和 catalog 汇总统一从受控本机执行。

公开候选仍托管在 VelarOS-AI/VelarOS-Releases。GitHub 只承担静态 Release API 与下载，
不承担任何构建任务。Cloud 的 production current 切换是候选上传后的独立串行步骤。

### 共同前置条件

1. 所有平台必须从同一个已提交、已 push 的 source commit 构建。发布入口会拒绝 dirty tree
   或与 upstream 不一致的提交。
2. 发布机已安装 Bun、Node 和 gh，并且 gh auth token 对
   VelarOS-AI/VelarOS-Releases 有 Release 写权限。
3. 当前 Desktop 版本在 package.json 中唯一确定；脚本不会自动改版本或覆盖已有不同字节。
4. resources/release-notes/desktop.json 必须为当前版本提供一份中英文更新说明。
5. catalog 签名使用同一个 Ed25519 身份。私钥只保存在各受控发布机的凭据存储中，
   不提交、不打印，也不通过命令行参数传递。
6. 目标仓库必须保持 Public；发布器在任何写操作前都会再次验证。
7. Platform 使用 `resources/runtime-snapshot.json` 固定的本机快照，先运行 `node scripts/publishing/platformSnapshot.mjs` 恢复归档，再冻结安装。发布门验证归档 SHA-256、SHA-512、包名、版本与锁文件；UI 使用固定发布版本。装好后确认应用包里带着 ScriptAct 隔离执行器的资源（`scripts/build/mainExternalEsmPlatformPackages.json`
   登记的包以原生 ESM 形式随包分发）。标准业务执行还需要当前平台的固定 Node 二进制依赖，解包到 `app.asar.unpacked`；发布门校验存在与执行权限，Electron 的 `RunAsNode` 保持关闭。

同版本若已出现不同 SHA-256，默认立即失败。只有修复线上坏包且经过明确授权时才允许
--replace-existing。

### macOS 本地发布

发布 Mac 需要：

- Developer ID Application 证书和与 Team ID 匹配的 provisioning profile；
- notarytool Keychain profile，默认名称 velaros-notary；
- Keychain account mac-local-release 下的三个 generic-password 条目：
  - com.velaros.release.attestation.key-id
  - com.velaros.release.attestation.private-key
  - com.velaros.release.attestation.public-key

入口只从 Keychain 读取 catalog 密钥，并只把值注入本地 publisher 子进程。它不会读取
GitHub Actions variable 或 secret。Release API token 默认来自 gh auth token。
若发布机需要指定非默认 Keychain 搜索路径，可仅在本次命令设置
VELAROS_RELEASE_KEYCHAIN_PATH；脚本不会固化用户目录。

预检：

    APPLE_KEYCHAIN_PROFILE=velaros-notary VELAROS_RELEASE_KEYCHAIN_PATH="$HOME/Library/Keychains/login.keychain-db" bun run release --channel stable --check-only

正式构建、签名、公证、staged 上传和本地 catalog 汇总：

    APPLE_KEYCHAIN_PROFILE=velaros-notary VELAROS_RELEASE_KEYCHAIN_PATH="$HOME/Library/Keychains/login.keychain-db" bun run release --channel stable

构建验证但不上传：

    APPLE_KEYCHAIN_PROFILE=velaros-notary VELAROS_RELEASE_KEYCHAIN_PATH="$HOME/Library/Keychains/login.keychain-db" bun run release --channel stable --dry-run

macOS 正式入口依次执行：

1. check:release、bundle budget、release security 和正式图标生成；
2. electron-builder Developer ID 签名、hardened runtime、应用公证和启动烟测；
3. DMG Developer ID 签名、公证、stapler、hdiutil、codesign 与 Gatekeeper 校验；
4. 解包 updater ZIP，并再次验证内含应用的签名、公证票据和 Gatekeeper；
5. 重算并比对 DMG/ZIP blockmap 与 latest-mac.yml；
6. 生成绑定最终 SHA-256 的 mac-release-attestations.json；
7. 上传五个 darwin-arm64 资产和 staged 回执；
8. 从全部同 source commit staged 回执重建候选，使用本地 Ed25519 私钥签署 catalog，
   最后上传 candidate 完成回执。

最终本地汇总写入 artifacts/release-metadata/candidate-catalog.json。

### Windows 本地发布

Windows 发布机必须 checkout 与 macOS staged 回执相同的 source commit，并保持 clean/upstream
一致。签名或验证 attestation 必须由 Windows 上的真实校验步骤生成；不得手写状态。

在 PowerShell 中，先由本地凭据存储装载 catalog attestation 环境，再运行维护命令：

    $releaseCommit = git rev-parse HEAD
    $env:VELAROS_RELEASE_REPOSITORY = "VelarOS-AI/VelarOS-Releases"
    $env:VELAROS_RELEASE_REPO_TOKEN = gh auth token
    bun install --frozen-lockfile
    bun run scripts:run package:win
    node scripts/publishing/publishReleaseCandidates.mjs --installers-dir artifacts/desktop --channel stable --stage-platform win32-x64 --source-commit $releaseCommit --source-repository VelarOS-AI/VelarOS-Desktop
    node scripts/publishing/publishReleaseCandidates.mjs --finalize-staged --catalog artifacts/release-metadata/candidate-catalog.json --channel stable --source-commit $releaseCommit --source-repository VelarOS-AI/VelarOS-Desktop

Windows 发布机不得调用 macOS package 命令；macOS 发布机也不得交叉构建 Windows 安装器。
Linux 使用相同 staged/finalize 合同，把 package:win 与 win32-x64 分别替换为 package:linux
与 linux-x64。

### staged、catalog 与不可变规则

- Desktop tag 为 desktop-v<version>。
- staged-*.json 只证明一个平台的资产已绑定 source commit、SHA-256、大小和签名状态。
- catalog-desktop-v<version>-<channel>.json 是 Cloud 可信目录，必须带 Ed25519 attestation。
- candidate-desktop-v<version>-<channel>.json 是最后上传的完成回执。
- 后续平台使用相同 source commit staged 后，本地 finalizer 会保留既有平台并增量刷新
  catalog 与完成回执；已经上传的平台二进制保持不变。
- 只有 source commit、版本、文件名、大小与 SHA-256 全部相同的 staged 资产才可复用。
- 当前通道未凑齐全部平台不构成通道冲突；真正存在另一个 channel 的完成回执才拒绝续传。
- 中断后先检查远端 staged 回执。只有文件缺失、损坏、身份变化或签名/公证明确定失败，
  才重新构建该平台。

软件资产保留如下：

| 文件                                   | artifactRole    | format     |
| -------------------------------------- | --------------- | ---------- |
| macOS DMG、Windows EXE、Linux AppImage | installer       | 对应扩展名 |
| macOS / Windows ZIP                    | update-package  | zip        |
| latest YML                             | update-metadata | yml        |
| blockmap                               | update-metadata | blockmap   |

### catalog 签名边界

macOS attestation 文件由 finalizer 在实际验证成功后生成，格式为 schemaVersion=1，
每项同时记录最终 SHA-256 和 signatureStatus。DMG 与 ZIP 为 notarized，两个 blockmap
和 latest-mac 元数据为 verified。publisher 只接受哈希完全匹配且格式允许的状态。

Cloud catalog 签名内容是递归键排序后的 canonical JSON
{schemaVersion, releaseNotes, artifacts}。catalog 私钥必须是 Ed25519 PKCS8 DER base64，
key id 与私钥必须成对提供。Cloud 只信任部署侧已配置的对应公钥。

### Cloud production

候选上传完成后，Agent 再在 Cloud 仓库运行维护的 release:software:production 命令，
精确同步目标 product、version、tag 并切换 current。该步骤不得与多个产品并发执行。
Desktop 本地发布脚本只生成和上传候选，不直接切换官网 current。

Cloud 持久化 GitHub tag 与 asset ID，并使用独立只读凭据实时获取下载响应；发布机的
Release 写 token 和 catalog 私钥不会下发给 Cloud、Website 或客户端。
