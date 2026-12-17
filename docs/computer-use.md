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
| Linux 窗口 | python-xlib + AT-SPI（Jeepney），限 X11；需 Platform helper 0.5.0 |
| 录像 | PyAV/FFmpeg 流式 MPEG-4 编码到 MP4，不保存全量帧数组 |

截图坐标始终绑定 `snapshotId`，窗口截图显式使用 `coordinateSpace: 'window'`；窗口移动、尺寸或身份变化后旧绑定失效。Windows/X11 窗口截图是屏幕可见区域，被遮挡时可能包含其他窗口。实际支持情况和限制通过 `capabilities` 返回。

以下为 Platform 原生能力，Desktop 默认的虚拟光标模式不调用这些键鼠输入，只有经 Platform 审批授权（或完全访问自动放行）后才使用。原子拖拽保证异常时释放鼠标。手动按住输入有 5 秒租约和显式清理；正常退出先让 helper 处理 EOF，再回收不响应的进程。系统强杀无法保证释放，不对此承诺成功。控件树有节点、深度、遍历预算与过期身份，部分失败以 `warnings`/`truncated` 返回。录像有限时长、无音频，只创建新文件，编码结束后发布。

## 操控提示与退出

在首次控制前等待所有显示器的透明窗口与全局 Esc 就绪。全屏光效与虚拟光标始终穿透点击。每屏顶部的深色状态条是独立的可拖动窗口，绿色圆点在操控时呼吸，开启减少动态效果时保持常亮，只有状态条本身接收拖动，不抢焦点，不接收业务 IPC。只读观察、截图、录像不会触发提示。连续操作间保持提示，结束后短暂显示停止状态；Esc 取消所属任务，屏幕布局变化或浮层意外关闭也会中止。已经送入原生 helper 的单个动作可能先完成。系统内容保护不保证所有截图 API 都排除浮层。

macOS、Windows 和 Linux X11 使用独立的虚拟指针，只显示当前任务的操作反馈，不跟踪系统鼠标。首次从顶部出发，之后沿跨屏弧线滑至目标，停留时轻摆两次。到达后再核对目标并派发，途中取消不点击。目标被其他普通窗口覆盖时将反馈停靠在顶部提示旁。窗口顺序只影响反馈；实际操作绑定 `uiTree` 返回的控件，交由 helper 通过 Accessibility、UIA 或 AT-SPI 校验身份并执行。独立窗口截图（macOS）只允许把唯一可识别的按钮单击转换为控件调用，须先查树再截该窗口。使用电脑前先经 Platform 审批流程一次性授权整个 Computer Use 模块（「完全访问」档自动放行），授权在进程内记住、跨运行复用，不按操作重复询问。之后始终优先使用虚拟光标；虚拟光标不支持的操作（未绑定控件的坐标点击、focusWindow、键盘输入、滚轮、拖放等）再经一次真实光标授权后改用真实鼠标和键盘（同样只授权一次），仍显示状态条、可用 Esc 停止，退出时释放按住的输入。按 Esc 只暂停电脑操控、不取消整轮对话：模型收到交还控制权的消息后先暂停操作，把控制权交还给用户并等待指示；同一轮后续电脑操作直接拒绝。应用自身仍可能弹窗或激活。Windows 和 X11 仅通过控件 ID 激活和赋值，不从可见区域截图猜测被遮挡的控件。两个平台的物理坐标只在绘制时按所在显示器转换为 DIP。X11 需要可用的辅助功能总线和支持 AT-SPI 的应用；Wayland 会话不启动控制。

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
