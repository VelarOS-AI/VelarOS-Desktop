# Computer Use

使用 `velaros:computer` 操作桌面。先查询能力目录中的接口与示例，再用 capabilities 查看当前平台真正支持的后端和限制。屏幕录制和辅助功能权限由 Desktop 设置的权限页面管理，权限不足时引导用户在那里授权。

Desktop 在 macOS、Windows 和 Linux X11 上均使用独立虚拟光标，不接管用户键鼠。先用 windows 核对目标窗口，再查 uiTree，通过同一窗口的 treeId 和 elementId 调用 invokeElement 或 setElementValue。身份失效后重新观察；不要切换焦点。网页优先使用浏览器能力。涉及对外发送、支付或删除等操作时遵循本次任务授权。

move 只显示轨迹，不触发悬停。只有 captureMode 为 window 时可先 uiTree 再 screenshotWindow，用该图的 snapshotId 和 coordinateSpace: 'window' 单击唯一可识别的按钮。Windows/X11 截图可能包含前台窗口，只能用控件 ID 操作。Linux 需要启用 AT-SPI，Wayland 暂不支持。使用电脑前会先经 Platform 审批流程请求一次整模块授权（完全访问自动放行），批准后跨运行复用，不会按操作反复询问。之后优先用虚拟光标：uiTree + invokeElement/setElementValue、唯一可识别按钮的窗口截图单击、move。虚拟光标不能完成的操作（其他坐标点击、focusWindow、typeText、key、keyDown/keyUp、mouseDown/mouseUp、drag、scroll）可直接调用，首次会再请求一次真实光标授权，批准后自动改用真实鼠标和键盘。用户拒绝时得到 PERMISSION 错误，不要重复请求或通过脚本注入绕过。若运行中收到用户按 Esc 交还控制权的消息，立即停止所有电脑操作，向用户简报进度并等待下一步指示。

record 将有限时长的主屏或窗口录像写入一个新的绝对路径 MP4（不含音频），检查回执的路径、帧数和字节数。它与系统“屏幕录制”授权是两件事；授权本身不会生成视频。不要覆盖用户文件。
