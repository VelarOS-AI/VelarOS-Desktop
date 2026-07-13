# 打包与分发

用 electron-builder 打包桌面版。配置见根目录 [`electron-builder.yml`](../electron-builder.yml)。

## 打包命令

```bash
# macOS（Apple 芯片，产出 dmg + zip）
bun run scripts:run package:mac

# Windows（x64，产出 nsis 安装包）
bun run scripts:run package:win

# Linux（x64，产出 AppImage）
bun run scripts:run package:linux
```

产物在 `release/`（已 gitignore）。

- `package:*` 会先跑 `bun run build`（含 `bun run check`）再打包。
- 正式包必须在目标系统原生构建：macOS arm64、Windows x64、Linux x64。命令会先校验宿主，禁止从 macOS 交叉生成 Windows/Linux 包，避免把宿主机原生模块和资源误装进目标包。
- 只想快速验证打包装配、跳过重新构建：`bun run scripts:run package:dir`（用现有 `out/` 直接装配一个未压缩目录产物）。

> 首次打包会自动下载对应平台的 Electron 二进制并重编译原生模块（better-sqlite3 等），稍慢。

## 关于签名（重要）

我们目前**没有 Apple 开发者证书、也没有 Windows 代码签名证书**，所以产物是「未公证 / 未签名」的。软件能用，但用户首次打开要手动放行一次。

### macOS

- 打出来的 `.app` 是 **ad-hoc 签名**（`electron-builder.yml` 里 `mac.identity: null`）。Apple 芯片要求至少 ad-hoc 签名才能启动——这一步自动完成，能正常跑。
- 但没做 **notarization（公证）**，所以从网上下载/AirDrop 拿到后，Gatekeeper 会拦，提示「已损坏」或「无法验证开发者」。

**发给用户时，附上这句放行说明**（终端里跑一次即可，最稳）：

```bash
xattr -cr /Applications/VelarOS.app
```

（或：系统设置 → 隐私与安全性 → 拉到底 →「仍要打开」。macOS Sequoia 之后右键→打开已失效，走设置或上面的命令。）

### Windows

未签名，SmartScreen 会弹「Windows 已保护你的电脑」→「更多信息」→「仍要运行」。不需要证书也能装。

## 想去掉这些警告（以后正式发布时）

- **macOS**：加入 Apple Developer Program（$99/年），用 Developer ID 签名 + notarization。给 `electron-builder.yml` 的 `mac` 配上 `identity`（证书名），并接 `@electron/notarize`（配 `notarize` 字段 + `APPLE_ID`/`APPLE_APP_SPECIFIC_PASSWORD`/`APPLE_TEAM_ID` 环境变量）。之后用户双击零警告。
- **Windows**：买代码签名证书（OV/EV），配 `win.certificateFile` / `certificatePassword`（或用云签名）。

## 图标

图标从**单一 SVG 真源自动生成**，不手放静态文件：

- 源：`src/renderer/public/velaros-icon.svg`（与 `brandIcon.ts` 的 `VelarSailIconSvg` 同一帆标，也是运行时窗口/favicon 图标）。
- `bun run scripts:run build:icon`（脚本 `scripts/build/generateAppIcon.mjs`）用 `@napi-rs/canvas` 把它渲染成 `build/icon.png`（1024²，已 gitignore）。
- electron-builder 以 `build/icon.png` 为源，**自动生成 mac 的 `.icns` 与 win 的 `.ico`**。
- `package:mac/win/linux` 已在打包前自动调用 `build:icon`，无需手动。

改图标只改那个 SVG 即可，打包会自动带上。

## 打进包的原生资源（排错参考）

主进程被 vite bundle 进 `out/main`，运行时仍需从 `node_modules` external require 这些**原生模块**（已在 `asarUnpack` 解包到 `app.asar.unpacked`）：`better-sqlite3`、`@napi-rs/canvas`、`@lancedb/lancedb`。（codegraph 的 `@colbymchenry` 随按需化已从 node_modules 排除。）

> `@lancedb/lancedb` 和 `gpt-tokenizer` 是被 bundle 的 workspace 包的**传递依赖**，electron-builder 的依赖图扫不到，所以已在根 `package.json` 显式提为直接依赖——否则打包会漏掉、运行时 `Cannot find module`。以后再引入这类「只被 workspace 包用到的 external 原生/运行时依赖」，记得同样提为直接依赖。

各工具的二进制 / Python venv 通过 `extraResources` 平铺进 `Contents/Resources/<tool>/`（computer-use / cloakbrowser 内置），与各 `*Resolver.ts` 期望的 `<resourcesPath>/<tool>/` 布局一致。

## 资源插件打包（按需下载 + 预置 Whisper）

`codegraph`(~197M)、`markitdown`(~394M)、`cloakbrowser` 与 `computeruse` **不打进发布包**，改为首次用到时下载/侧载。Whisper 仍走资源插件解析和启停机制，但由根 `build` 自动构建并随应用预置；默认包含 whisper.cpp CLI 与多语言 small 模型（约 466 MiB）。因此用户安装后不需要再下载 Whisper，但压缩后的安装包会增加约 427 MiB。

Whisper 构建脚本会复用 `out/.whisper-build/` 里的源码、编译产物和已校验模型。该目录仅是本地构建缓存，已明确从 `app.asar` 排除；发布包只保留 `extraResources` 中的一份运行时资源。未找到 CMake 时，会通过本机 Python/pip 自动安装锁定版本到该构建缓存；可用 `VELAROS_CMAKE_COMMAND`、`VELAROS_PYTHON_COMMAND`、`VELAROS_WHISPER_MODEL_PATH` 覆盖构建环境。

### 前端库「双份重复」瘦身

`main` 与 `renderer` 都由 vite 打包（`out/main` + `out/renderer`），纯前端库（mermaid/@phosphor-icons/cytoscape/date-fns/shiki/react-dom/katex/d3…）已 tree-shake 进 `out/renderer`；但因它们在 `dependencies` 里，electron-builder 又把**整包原始版**塞进 asar 的 `node_modules`，运行时永不加载 = 死重量。已在 `electron-builder.yml` 的 `files` 里用 `!node_modules/<pkg>/**` 排除（约 −109M）。

判据：这些包不在 `out/main` 的运行时 `require()/import()` 传递闭包内。**新增排除前务必核对闭包**，且**切勿排除动态加载的依赖**——如 `@lancedb/lancedb-<platform>`（运行时拼平台包名 require）、`pyright`（子进程 spawn），静态扫描看不到它们但必须保留。

**运行时怎么工作**（已有机制，无需改代码）：

- 插件面板列出全部资源插件；未安装的显示为 `missing`，可点安装。
- `AppResourcePluginService.listCatalog()` 固定枚举所有资源插件，缺失时状态 `missing` 或 `fallback`、`installSource: not-installed`。
- 安装走 `AppResourcePluginInstaller`：使用当前 VelarOS 登录令牌从 Cloud 拉 `manifest.json` → 由 Cloud 鉴权并代理流式下载 tar.gz（带进度）→ sha256 校验 → 解压到用户数据目录 → resolver 即时点亮，**无需重启**。Desktop 不直接访问 GitHub 或其他插件产物上游。
- 资源缺失且未安装时，`*Resolver.resolve()` 返回 `null`，对应能力**优雅关闭、不崩**。

**发布前必做（适用于其他按需下载插件）：**

```bash
node scripts/build/packageWhisperResources.mjs # 可选：单独预热 Whisper 构建与模型缓存
bun run build                               # 自动准备 Whisper，并把 out/resources 填好
bun run scripts:run plugins:archive         # 生成各平台 tar.gz + manifest.json
```

然后把 `dist-plugins/` 里的 **tar.gz + manifest.json** 上传到 VelarOS Cloud 所配置的插件产物上游。上游地址只在 Cloud 的 `VELAROS_PLUGIN_ARTIFACT_BASE` 中配置；Desktop 固定通过 `/v1/plugins/*` 下载，不保存或推断上游地址。

**本地端到端验证**：为本地 Cloud 配置一个 HTTPS 测试产物源，登录 Desktop 后从插件面板安装；验证 Cloud 返回 401/403 权限结果以及年度版、永久版、试用账户的安装成功路径。

> 本地执行 `plugins:archive` 仍只生成当前机器的平台。Release CI 会在 darwin-arm64、win32-x64、linux-x64 原生 runner 上分别归档，再通过 `mergePluginManifests.mjs` 校验 sha256、版本一致性并汇总成一个按平台键索引的 `manifest.json`。
