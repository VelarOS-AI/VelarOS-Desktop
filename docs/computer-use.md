# Cua 桌面操作

Desktop 的模型入口是 `velaros:cua`。内置技能见 [SKILL.md](../resources/skills/computeruse/SKILL.md)。模型调用与 [Cua Driver MCP](https://cua.ai/docs/cua-driver/reference/mcp-tools) 同名的桌面工具，使用驱动原生窗口 ID、元素令牌与截图像素。Desktop 通过 MCP SDK 的标准输入输出连接随包交付的 `cua-driver mcp --direct`，每次运行按需创建独立进程，运行结束关闭。

## 观察与操作

- 用 `check_permissions` 检查系统权限，`list_windows({})` 枚举屏幕上的窗口，`get_window_state` 查询指定窗口的控件和画面。原生结构化结果保留驱动字段，图像单独交付。窗口名称、坐标和层级用于宿主提示。
- 优先用 `element_token` 操作控件，或使用 `target: {kind:'window', pid, window_id}`。支持 `click`、`set_value`、`type_text`、`press_key`、`hotkey`、`move_cursor`、`scroll` 和 `drag`。宿主强制后台模式。驱动不支持时报告失败。应用自身可能弹窗或激活。
- 真实键鼠使用 `get_desktop_state` 和显式主屏目标。每次输入消耗当前观察。失效后须重新观察，尤其在发送文字前核验实际结果。投递回执、不可验证状态和超时均不能证明输入已生效。
- 仅开放指定桌面工具和参数。脚本执行、任意文件输出、剪贴板、进程管理、驱动配置、跨会话控制及轨迹录制不向模型开放。原有的手动长按和 MP4 编码接口已移除。

## 生命周期

用户明确同意后，主进程按会话 ID 记住授权。删除会话或应用重启时清除。完全访问自动放行不记作明确同意。每次运行的控件令牌、截图和输入队列相互隔离。首次操作持有应用锁直到本轮结束，相同进程或相同应用名互斥。不同应用可并行。真实桌面与其他任务的所有控制互斥。

首次输入前等待状态栏和全局 Esc 就绪。后台操作标明应用名。真实输入提示正在操作电脑。白底状态栏的红色暂停按钮暂停全部操控并保留锁，绿色继续按钮恢复。已提交的动作可能先完成。Esc 结束本轮操控，保留对话。驱动关闭后才解锁，失败不重放。

窗口输入前复核遮挡后才绘制虚拟光标。箭头标记移动落点，点击按次数显示波纹，滚动显示方向，文字和按键使用文本光标。拖拽只在起终点同属一个屏幕内的可见裁切矩形时演示位移，最长 600 毫秒，否则只标记起点。没有可见落点、使用真实键鼠或暂停时隐藏光标。反馈在 840 毫秒内自动消退，系统开启减少动态效果时只显示静态标记。动效不阻塞驱动，也不代表输入成功。

## 构建与验证

运行 `bun run scripts:run build:computer-use`，从固定版本的官方 Cua Driver 分发包校验 SHA-256，提取原生可执行文件和许可。离线构建复用已校验的缓存。运行时无需 Python 或另装守护进程。

设置 `VELAROS_COMPUTER_TEST_DRIVER=1` 后用 `node --test tests/scripts/build/computerRuntime.test.mjs` 验证发布回滚、MCP 握手和窗口枚举。会话、锁、暂停、取消和输入测试注入隔离驱动，不操控用户桌面。
