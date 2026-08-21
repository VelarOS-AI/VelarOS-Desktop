# Renderer Host

`src/renderer/src` 只拥有 Desktop App Shell、通用聊天/工作区、注册表、IPC facade、错误边界和公共 UI。
System、Project、Browser、外部引擎、网页桥、定时任务等产品实现位于 `src/mods/<id>/renderer`，
由宿主通过 renderer contribution/public entry 装配。
