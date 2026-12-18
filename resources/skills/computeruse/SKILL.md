# Cua 桌面操作

在执行模式从 `velaros:cua` 按名称导入 Cua 工具。网页优先用浏览器能力。首次观察或输入由宿主请求会话授权，系统权限由 Desktop 设置中的权限页面管理。拒绝、占用或用户按 Esc 时停止并说明进度，不用脚本绕过。

1. 调用 `list_windows({})`，核对应用名称与标题，选择唯一的 `pid` 和 `window_id`。只有一个应用能匹配时也要核对窗口。
2. 调用 `get_window_state({pid,window_id})`，观察控件及随结果返回的窗口截图。优先 `click({element_token})`、`set_value({element_token,value})` 或 `type_text({element_token,text})`。使用最近一次返回的控件令牌。
3. 没有可用控件时，用 `const target={kind:'window',pid,window_id}` 及该窗口最新截图内的像素坐标调用 `click({target,x,y})`。需要精确定位输入框时可用 `type_text({target,x,y,text})`。确认窗口焦点后可用 `press_key({target,key:'enter'})`、`hotkey({target,keys:['cmd','a']})`。指定窗口始终在后台执行，无法投递时不要自动切到真实键鼠。
4. 每次动作后重新读取目标，再执行下一次动作。观察会更新令牌和坐标依据。检查 effect 和实际画面，unverifiable、部分完成或超时都不能证明成功。输入后先确认文字正确，再考虑提交，避免重复输入、重复发送。发送、支付、删除仍须遵循用户任务授权。
5. 仅明确需要真实桌面时，用 `get_desktop_state({})` 观察前台并指定 `target:{kind:'desktop',display_id:'primary'}`，坐标取自主屏截图。真实键鼠独占整台电脑。窗口操作按应用互斥。用户可在顶部状态栏暂停和继续，Esc 结束当前操控。
