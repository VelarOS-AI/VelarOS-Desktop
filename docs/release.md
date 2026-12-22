# 打包与发布

安装包由 electron-builder 在目标系统原生构建；macOS 可从 Windows 手动触发 GitHub Actions，也可在受控 Mac 本机发布。候选签名、上传并汇总到 VelarOS-AI/VelarOS-Releases，Cloud 再切换 current。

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
- Windows 使用 NSIS 向导为当前用户安装。选择可写的安装目录后，Setup 创建 `data/` 子目录、开始菜单和桌面快捷方式。
- 只想快速验证打包装配、跳过重新构建：`bun run scripts:run package:dir`（用现有 `build/electron/` 直接装配一个未压缩目录产物）。

> 首次打包会自动下载对应平台的 Electron 二进制并重编译原生模块（better-sqlite3 等），稍慢。

### Windows 应用内更新

从 0.2.3 起，应用内更新下载 ZIP，校验后在独立目录解压；应用退出后，由程序目录外的 Node 进程替换 EXE、ASAR 和运行资源。替换失败恢复旧程序，安装目录中的 `data/`、卸载程序和用户额外放入的文件保留。发布 ZIP 为 `data/` 保留顶层位置。

`afterPack` 生成 `windows-update-manifest.json` 与独立更新进程。程序目录内存储数据从清单版本 2 开始支持。首次从清单版本 1 升级时使用新版 Setup 更换卸载程序，之后可继续使用应用内更新。打包结束后将 ZIP 的大小和 SHA-512 写入 `latest.yml`，发布目录同时记录其 SHA-256 和签名证明。Windows 原生验证应覆盖立即重启更新、退出时自动更新、回滚和数据保留。

0.2.1 等使用旧校验逻辑的版本需要先手动安装一次修复版，之后使用应用内文件替换更新。

### 关于签名（重要）

macOS 已接入 Developer ID 签名与 Apple notarization；Windows 暂无代码签名证书。

### 正式包安全与性能门禁

- main、preload、renderer 的 production bundle 全部压缩，renderer 永远不生成 source map；发布前和 ASAR 打包后都会再次扫描 `.map`、TypeScript 源文件和 `sourceMappingURL`。
- 应用内 Debug 默认关闭，用户可在正式包中明确开启并持久保存，用于查看运行诊断；所有业务 `BrowserWindow` 在正式包中禁用原生 DevTools，同时移除远程调试和 Node inspect 命令行入口。
- Electron Fuses 关闭 `RunAsNode`、`NODE_OPTIONS` 和 Node CLI inspect，开启 ASAR 完整性校验并只允许从 `app.asar` 加载应用代码。
- `app.asar.unpacked` 只允许原生二进制和数据；JS loader 留在受完整性保护的 ASAR 内。签名后还会校验 Developer ID、hardened runtime、公证票据与 Fuse 状态。
- Chromium locale 只保留中英文，压缩等级使用 `normal`，避免 `maximum` 带来的高耗时低收益。

这些措施用于产物完整性、调试入口收敛和包体控制，不以隐藏源码为安全边界；真正的密钥和发布权限不能放进 Desktop。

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

修改 `src/renderer/public/velaros-icon.svg` 后运行 `bun run scripts:run build:icon`，将 SVG 和同目录下的两份窗口图标一起提交。页面直接使用 SVG 作为 favicon。应用内的 `DesktopSailMark` 使用同一文件的 `#startup`、`#sidebar` 和 `#running` 视图，分别用于启动页、折叠侧栏和聊天运行提示。

- 正式版窗口使用 `velaros-icon.png`，开发版使用带 DEV 标记的 `velaros-icon-dev.png`，两者均为 512 × 512。
- 打包命令会自动调用 `build:icon` 生成 `resources/packaging/icon.png`（1024 × 1024，已由 Git 忽略）。electron-builder 据此生成 macOS 的 `.icns` 和 Windows 的 `.ico`。

### 打进包的原生模块（排错参考）

主进程由 Vite 构建到 `build/electron/main`；原生模块和需要原生 ESM 加载的 Platform 包通过运行时依赖闭包交付。Platform 外部包名单见 `scripts/build/mainExternalEsmPlatformPackages.json`，不能只按 SQLite 和 Canvas 两个包判断完整闭包。

`asarUnpack` 按 `electron-builder.yml` 解包 `.node`、标准 Node 二进制及终端 helper/DLL 等必须从磁盘执行或加载的文件。SQLite 每个平台只保留当前目标的预编译文件；默认 npm 环境与原生能力的独立资源目录另由构建脚本验证。

#### 依赖与包体

只在渲染进程使用或已经打进 bundle 的依赖放在 `devDependencies`；`dependencies` 只放主进程运行时从 `node_modules` 加载的依赖。electron-builder 按运行时依赖闭包装包，原生 ESM 包与子进程二进制须保留。具体排除项以 `electron-builder.yml` 为准，不按旧的包名列表直接删文件。

应用资源与随包 Node/npm 环境需要保留所分发第三方组件的许可证和必要归属信息；源码采用 Apache-2.0 不改变各依赖的许可证。

## 发布候选

### 当前发布策略

Desktop 的原生包只允许在对应平台的受控发布机上构建、签名、验证和上传：

- Apple Silicon Mac 只产生并上传 darwin-arm64。
- Windows x64 发布机只产生并上传 win32-x64。
- Linux x64 发布机只产生并上传 linux-x64。
- 每台发布机在上传自己的 immutable staged 回执后，使用同一 source commit 和同一 catalog
  attestation 身份在本地重新汇总当前已经就绪的平台。

macOS 另提供手动工作流 [Release macOS Desktop](../.github/workflows/release-mac.yml)，在 GitHub 的 `macos-15` Apple Silicon runner 上调用同一个发布入口。push 和 PR 不自动触发发布；本机入口也不会代为触发 Actions。

公开候选托管在 VelarOS-AI/VelarOS-Releases。Cloud 的 production current 切换是候选上传后的独立串行步骤。

### 从 Windows 触发 macOS 发布

先把待发布版本的代码、锁文件和中英文更新说明提交并推送。打开 [Actions → Release macOS Desktop](https://github.com/VelarOS-AI/VelarOS-Desktop/actions/workflows/release-mac.yml)，点击 **Run workflow**，选择分支和 `stable` / `canary`，默认执行完整打包发布。也可以在 Windows PowerShell 中运行：

```powershell
gh workflow run release-mac.yml --repo VelarOS-AI/VelarOS-Desktop --ref main -f channel=stable
gh run list --repo VelarOS-AI/VelarOS-Desktop --workflow release-mac.yml --limit 5
# 把输出中的运行 ID 填到下面，等待结果
gh run watch <运行ID> --repo VelarOS-AI/VelarOS-Desktop --exit-status
```

- `check_only=true`：检查固定提交、依赖快照、签名证书、provisioning profile、公证凭据及 catalog 配置，不构建或上传。
- `dry_run=true`：完整构建、签名、公证和验证，保留 Actions 安装包 artifact，不上传 Release。两个开关同时选择时以 `check_only` 为准。
- 两个开关都关闭：上传 DMG、ZIP、blockmap、更新元数据和 immutable staged 回执，汇总签名 catalog。不会修改 Cloud current。
- 只发布触发事件固定的 source commit；运行过程中分支前进不改变构建来源。各次 Mac 发布串行，运行中的发布不会被新触发取消。
- 重跑同一运行会复用同 commit 已上传的 staged 资产；签名产物及发布元数据另保留为 Actions artifact 14 天。若上传 staged 前失败，先下载保留的产物检查，再决定是否重新构建；不要反复公证相同字节。
- Actions 读取 `package.json` 中固定的 Bun 和 Node 版本。依赖先恢复 Platform 校验快照，再 `bun install --frozen-lockfile`；`package:mac` 的发布门禁与本机一致。

工作流使用 `release-candidates` environment，配置如下。凭据仅在所需步骤注入，签名钥匙串使用 runner 临时目录，结束或失败时清理。

| 位置 | 名称 | 用途 |
| --- | --- | --- |
| Repository secret | `ONCE_BUILD_TOKEN` | 读取尚需权限的依赖 Release；公开依赖后重新收敛权限 |
| Environment secrets | `CSC_LINK`、`CSC_KEY_PASSWORD` | Developer ID Application P12 的 base64 和导出密码 |
| Environment secret | `MAC_PROVISIONING_PROFILE_BASE64` | Apple Developer ID provisioning profile 的 base64 |
| Environment secrets | `APPLE_ID`、`APPLE_APP_SPECIFIC_PASSWORD`、`APPLE_TEAM_ID` | 公证，Team 必须为 `BQLV66VD9C` |
| Environment secret | `VELAROS_RELEASE_REPO_TOKEN` | 写入公开候选仓库 |
| Environment secret | `VELAROS_RELEASE_ATTESTATION_PRIVATE_KEY` | 现有 Ed25519 catalog 签名私钥 |
| Environment variables | `VELAROS_RELEASE_REPOSITORY` | `VelarOS-AI/VelarOS-Releases` |
| Environment variables | `VELAROS_RELEASE_ATTESTATION_KEY_ID`、`VELAROS_RELEASE_ATTESTATION_PUBLIC_KEYS` | 与本机发布一致的签名身份及受信公钥 |

证书/profile 到期时更新 environment secrets，再运行 `check_only=true`。profile 仍须满足 App ID、WebAuthn group 和至少 30 天有效期；缺少配置时直接报出对应变量名，不降级为未签名包。

### Actions 正式打包

[Release Desktop](../.github/workflows/release-desktop.yml) 默认并行构建 macOS arm64、Windows x64 和 Linux x64，也可选择 `platforms=windows` 仅发布 Windows x64。Mac 复用上述签名、公证工作流；Windows/Linux 在目标系统打包。所选平台全部成功上传 staged 资产后，独立 finalizer 强制要求这些平台齐全，统一签署 catalog 和完成回执。依赖、来源与资产完整性检查保留；发版验证范围遵循 [开发约定](development.md#发版执行策略)。

```powershell
gh workflow run release-desktop.yml --repo VelarOS-AI/VelarOS-Desktop --ref main -f channel=stable
gh workflow run release-desktop.yml --repo VelarOS-AI/VelarOS-Desktop --ref main -f channel=stable -f platforms=windows
gh run list --repo VelarOS-AI/VelarOS-Desktop --workflow release-desktop.yml --limit 5
```

`dry_run=true` 只构建和验证，产物保留在 Actions artifacts。正常发布使用源码清单中的版本，不自动加版本、不覆盖不同字节。Windows 沿用当前未配置 Authenticode 证书的发布策略；Mac 仍强制 Developer ID 签名及公证。

发布工作流不修改仓库可见性。源码公开前完成 [开源检查](./open-source.md)，公开之后也不因构建额度或发布失败自动恢复私有；维护者明确要求临时公开时，由发布操作者在发布验证后手动恢复并核对可见性。发布 environment 应限制可发布的分支和审批人；来自 fork 的贡献检查不能取得发布 secrets。

安装包以公开发行仓库中的不可变资产为准；Actions artifact 只是额外备份，存储额度耗尽不会阻断已验证产物的发布。若历史运行在备份或汇总阶段失败，先核对所选平台的构建与 staged 上传全部通过，再用原始 40 位提交恢复汇总；不要重建或覆盖同版本安装包：

```bash
gh workflow run release-desktop.yml --repo VelarOS-AI/VelarOS-Desktop --ref main -f channel=stable -f finalize_only=true -f source_commit=<original-40-character-commit>
```

仅恢复 Windows 时额外传入 `-f platforms=windows`。恢复流程仍要求所选平台齐全，并逐项校验源提交、文件大小及 SHA-256；缺少任一所选平台或来源不一致都会失败。单平台发布后，其他平台继续使用 Cloud 中原有的正式版本。

### 共同前置条件

1. 所有平台必须从同一个已提交、已 push 的 source commit 构建。发布入口会拒绝 dirty tree
   或与 upstream 不一致的提交；Actions 则校验 detached HEAD 等于手动触发事件的 SHA。
2. 发布机已安装 Bun、Node 和 gh，并且 gh auth token 对
   VelarOS-AI/VelarOS-Releases 有 Release 写权限。
3. 当前 Desktop 版本在 package.json 中唯一确定；脚本不会自动改版本或覆盖已有不同字节。
4. resources/release-notes/desktop.json 必须为当前版本提供一份中英文更新说明。
5. catalog 签名使用同一个 Ed25519 身份。私钥只保存在各受控发布机的凭据存储或 Actions environment secrets 中，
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

入口优先使用显式注入的 catalog 签名环境变量，否则从 Keychain 读取，并把值注入 publisher 子进程。它不会调用 Actions API 读取 variable 或 secret。Release API token 优先使用 `VELAROS_RELEASE_REPO_TOKEN`，否则来自 gh auth token。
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
