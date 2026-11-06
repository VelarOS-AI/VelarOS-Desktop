# Computer Use

使用 `velaros:computer` 操作桌面。先查询能力目录中的接口与示例，再用 capabilities 查看当前平台真正支持的后端和限制。屏幕录制和辅助功能权限由 Desktop 设置的权限页面管理，权限不足时引导用户在那里授权。

先截图观察当前画面，按截图返回的坐标系和 snapshotId 操作。界面变化后重新截图。输入和快捷键作用于当前焦点，执行前核对目标。涉及对外发送、支付或删除等操作时遵循本次任务的授权范围。

先用 windows 找到目标窗口。支持 UI 控件树时优先用 uiTree、invokeElement、setElementValue；它们直接操作控件语义。树只在当前 helper 内短时有效，失效后重新查询，注意 truncated 与 warnings。网页内部优先使用浏览器能力。

只观察某个窗口时用 screenshotWindow。按窗口图量的坐标写 coordinateSpace: 'window'，带上该图的 snapshotId；窗口移动或变更尺寸后重新截图。Windows/X11 的截图是屏幕可见区域，遮挡部分可能包含其他窗口，以 capabilities.captureMode 为准。

滚轮使用 scroll，正数向右/向下，负数向左/向上，单位是滚轮刻度。拖动优先用原子的 drag，它保证失败时松开鼠标。需要跨动作按住时，mouseDown/keyDown 必须在 try/finally 中配对 mouseUp/keyUp；最多保持 5 秒。异常时用 releaseInputs 清理，不能靠普通点击替代释放。

record 将有限时长的主屏或窗口录像写入一个新的绝对路径 MP4（不含音频），检查回执的路径、帧数和字节数。它与系统“屏幕录制”授权是两件事；授权本身不会生成视频。不要覆盖用户文件。
