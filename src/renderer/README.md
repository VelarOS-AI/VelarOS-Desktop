# Renderer

`src/renderer/src` 是 Desktop 渲染进程：应用外壳、聊天与工作区、设置、IPC facade、错误边界和公共 UI。
各空间的舞台与专属功能是内置的 feature 目录：`features/system`、`features/project`、`features/browser`、
`features/memory`，Office 文件预览在 `features/codeViewer/office`。浏览器运行时接回当前 Platform 之前，
浏览器相关界面按 `BrowserWorkspaceConnected` 统一隐藏。
