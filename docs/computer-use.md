# Computer Use

`resources/skills/computeruse` 提供按需说明；运行、操作合同与各平台 Python 适配器属于 Platform 的 `@velaros-ai/velaros/computer`。Desktop 经公开包入口装配一份运行时，并把它交给已授权会话的 `velaros:computer`。不从兄弟仓源码导入，也不在 Desktop 复制一套操作接口。

## 操作与复用

基础操作 `screenshot`、`move`、`click`、`typeText`、`key` 保留。扩展操作包括 `capabilities`、`windows`、`focusWindow`、`screenshotWindow`、`scroll`、`drag`、`mouseDown`、`mouseUp`、`keyDown`、`keyUp`、`releaseInputs`、`uiTree`、`invokeElement`、`setElementValue`、`record`。声明、效果与参数 schema 由 Platform 的 TS 操作接口生成。

| 需求 | 已采用的实现 |
| --- | --- |
| 桌面输入 | PyAutoGUI 的成熟平台适配；Windows 横向滚轮复用 pywin32 的 HWHEEL |
| Windows 控件树与语义操作 | pywinauto 的 UIA Desktop、Invoke/Value 接口 |
| Windows 中文与字面特殊字符 | pywinauto KeyAction 的 Unicode 输入，不解析快捷键、不改剪贴板 |
| macOS 窗口与控件 | Quartz 窗口枚举、系统 screencapture、PyObjC Accessibility |
| Linux 窗口 | python-xlib，仅限 X11；当前没有随包 AT-SPI 后端 |
| 录像 | PyAV/FFmpeg 流式 MPEG-4 编码到 MP4，不保存全量帧数组 |

截图坐标始终绑定 `snapshotId`，窗口截图显式使用 `coordinateSpace: 'window'`；窗口移动、尺寸或身份变化后旧绑定失效。Windows/X11 窗口截图是屏幕可见区域，被遮挡时可能包含其他窗口。实际支持情况和限制通过 `capabilities` 返回。

原子拖拽保证异常时释放鼠标。手动按住输入有 5 秒租约和显式清理；正常退出先让 helper 处理 EOF，再回收不响应的进程。系统强杀无法保证释放，不对此承诺成功。控件树有节点、深度、遍历预算与过期身份，部分失败以 `warnings`/`truncated` 返回。录像有限时长、无音频，只创建新文件，编码结束后发布。

## 本地参考源码

调研源码下载到本仓忽略目录 `scratchpad/computer-use-references/`，仅作为本机参考，不参与产品构建。对应上游与固定调研提交：

- [Microsoft UFO](https://github.com/microsoft/UFO/tree/eae3c0a8d168c47cb10df0652e293e092eda1078)：`ufo/automator/ui_control/{ui_tree,inspector,controller}.py`，采用控件语义优先与有界观察的设计。
- [Cua](https://github.com/trycua/cua/tree/6e7e939d5b05f1bca0cc01a8b1f863a7593c0e49)：`libs/python/cua-sandbox/cua_sandbox/interfaces/{mouse,keyboard,screen,window}.py`，参考独立输入与捕获接口的分工。
- [pywinauto](https://github.com/pywinauto/pywinauto/tree/a428d9617a429a76779d235f0702ec0e94b26214)：直接消费稳定发布版 0.6.9 的公开 API，参考 Unicode KeyAction、UIA Wrapper；未复制开发版源码。
- [PyAV](https://github.com/PyAV-Org/PyAV/tree/19d7258692a2a8cd04d275efd6aed3fedaccd5bc)：直接消费 19.0.2，复用编码和封装。

上游库保留在自包含 Python 的原始分发中，其许可证随 wheel 元数据一起交付。运行时源目录还带 `THIRD_PARTY_NOTICES.md`。

## 构建与验证

`bun run scripts:run build:computer-use` 复制 Platform 的 helper、准备固定 CPython 并安装固定直接依赖。构建缓存包含全部 Python 源码、依赖清单及构建配方，命中缓存仍检查解释器与必要依赖；发布失败保留旧资源。

Desktop 构建回归：`node --test tests/scripts/build/computerRuntime.test.mjs`。Platform 的 `tests/packages/velaros/computer/extended-runtime.test.mjs` 经公开包入口检查操作、生成合同、输入校验及 helper 行为；Python 回归注入窗口与输入后端，不接管用户屏幕。设置 `VELAROS_COMPUTER_TEST_PYTHON` 指向打包解释器可进一步运行真实 PyAV 编码与解码验收。

跨仓联调使用文档规定的本机包链接。发布消费仍须更新固定 Platform 归档与 runtime-snapshot，不能把本机源码链接作为正式依赖发布。

本机独立联调包与 0.4.0 helper 验证资源保存在忽略目录 `build/computer-platform/`，不替代其他任务正在使用的固定发布依赖。正式启用新增操作需要发布包含本次改动的 Platform 包，并更新 Desktop 的固定快照。
