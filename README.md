# VelarOS Desktop

VelarOS 的桌面应用：用户在系统、项目、浏览器三种空间里和 Agent 对话，Agent 的执行由 VelarOS Platform（`@velaros-ai/*`）负责，Desktop 负责界面、会话与本地存储、账号与模型配置，并把 Platform 会话接到本机能力。

技术栈：Electron + electron-vite、React 19 + TypeScript、Tailwind CSS 4 + CSS Modules、zustand、zod、better-sqlite3。包管理只用 Bun。

## 快速开始

```bash
bun install          # 先按 docs/development.md 链接本机的 Platform 与 UI 包
bun run dev          # 启动开发版（数据根在仓库 .velaros/data）
bun run typecheck    # 四个类型分区
bun run test         # 全部回归测试
bun run check        # 提交前的完整门禁
bun run scripts:help # 全部根命令
```

## 目录

```
src/main/      主进程（按抽象层分目录）
src/preload/   类型化 IPC 的 contextBridge
src/renderer/  渲染进程（React）
src/shared/    主进程与渲染进程共用的代码
packages/      @velaros/ipc（IPC 契约）、arch-guard-velaros（规则插件）
tests/         回归测试，镜像被测路径
scripts/       构建、检查、开发、发布与 velar-hooks CLI
docs/          文档
```

## 文档

- [docs/architecture.md](./docs/architecture.md)：架构与主线
- [docs/development.md](./docs/development.md)：开发、测试、门禁与验证
- [docs/code-standard.md](./docs/code-standard.md)：代码规范
- [docs/release.md](./docs/release.md)：打包与发布
- 其余专题见 [docs/readme.md](./docs/readme.md)
