---
name: 从 GitHub 安装资源插件
description: 当用户想手动安装/修复 CodeGraph、MarkItDown、CloakBrowser 等资源插件（插件市场下载失败或想装自定义版本）时使用：从上游 GitHub/npm 获取运行时产物并放入应用的 plugin-resources 目录。
spaces: system
version: 1.0.0
---

# 从 GitHub 安装资源插件

帮助用户把资源插件运行时安装到 VelarOS 的用户插件目录。适用场景：插件市场内下载失败、用户想装特定版本、当前平台没有预构建产物。

## 目录约定

用户插件根目录（本应用启动后即存在）：

- 开发环境：`<项目根>/.velaros/data/storage/plugin-resources/`
- 打包应用：`<userData>/storage/plugin-resources/`

每个插件放在 `<根>/<tool>/<平台包目录>/`，平台包目录名必须带平台与架构后缀（如 `darwin-arm64`、`win32-x64`）。放置完成后**无需重启**，应用的 resolver 会在下次使用时自动发现。

## 各插件的期望结构

### CodeGraph（tool 目录：`codegraph`）

```
codegraph/@colbymchenry/codegraph-<platform>-<arch>/
├── package.json        # 含 version
├── bin/codegraph       # macOS/Linux 可执行入口（需 chmod +x）
└── lib/…               # Windows 则是 node.exe + lib/dist/bin/codegraph.js
```

来源：npm 包 `@colbymchenry/codegraph-<platform>-<arch>`。可用
`npm pack @colbymchenry/codegraph-darwin-arm64` 拿 tarball 后解压其 `package/` 内容。

### MarkItDown（tool 目录：`markitdown`）

```
markitdown/markitdown-<platform>-<arch>/
├── package.json        # {"name":"markitdown-<platform>-<arch>","version":"<x.y.z>"}
├── bin/markitdown      # 启动脚本，指向 venv 里的 python（需 chmod +x）
└── venv/               # pip install "markitdown[all]==<version>" 的虚拟环境
```

来源：PyPI 项目 `markitdown`（GitHub: microsoft/markitdown）。需要本机 Python ≥3.10：

```bash
python3 -m venv venv
./venv/bin/pip install "markitdown[all]"
```

然后写 `bin/markitdown` 启动脚本调用 `venv/bin/python -c` 加载 markitdown console entry。

### CloakBrowser（tool 目录：`cloakbrowser`）

```
cloakbrowser/cloakbrowser-<platform>-<arch>/
├── package.json        # dependencies: cloakbrowser + playwright-core
├── node_modules/cloakbrowser/…   # npm/bun install 产物
└── cache/              # cloakbrowser install 下载的浏览器二进制
```

来源：npm 包 `cloakbrowser`（GitHub: CloakHQ/cloakbrowser）。在包目录里执行
`bun install --production`（或 npm），再执行 `bunx cloakbrowser install`
（环境变量 `CLOAKBROWSER_CACHE_DIR=<包目录>/cache`）。

## 操作步骤

1. 先确认用户要装哪个插件、当前平台架构（`process.platform`-`process.arch`，如 darwin-arm64）。
2. 用 run_command 在临时目录完成下载/构建，再整体移动到上面的目标路径（避免半成品被扫描）。
3. 确认关键入口文件存在且可执行位正确（macOS/Linux 上 `chmod +x`）。
4. 让用户回到「设置 → 插件」刷新查看状态；状态变「可用」即成功。

## 注意

- 目录名里的 platform/arch 必须与当前机器一致，否则 resolver 不会命中。
- 不要把产物放进应用安装目录（build/electron/resources 或 app 包内）；那是构建期产物区，升级会被覆盖。
- MarkItDown 的 venv 不可跨机器复制（内含绝对路径），必须本机构建。
