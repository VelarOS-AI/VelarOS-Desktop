# Cua 桌面操作

桌面应用使用 `velaros:cua`。网页优先用浏览器工具。宿主负责会话授权，不要重复询问。用户拒绝授权、目标被占用或按 Esc 时停止并说明进度，不用脚本绕过。系统权限不足时用 `cua.check_permissions()` 核实，提示用户查看 Desktop 设置中的权限页面。

## 定位窗口

Python 入口已提供 computer 时可直接使用以下写法。后面的操作沿用相同方法名，同步调用，传入字典或关键字参数。截图由宿主交付。

```python
from velaros import computer
windows = computer.list_windows({})["windows"]
for window in windows:
    print(window["app_name"], window["title"], window["pid"], window["window_id"])
```

Node 入口可直接导入 Cua。

```js
import * as cua from 'velaros:cua'
const {windows} = await cua.list_windows({})
console.log(windows.map(({app_name,title,pid,window_id}) => ({app_name,title,pid,window_id})))
```

核对应用名和标题，选定唯一窗口。用 `const {elements} = await cua.get_window_state({pid,window_id})` 读取控件和截图。只传所需字段，不要传整条窗口记录。只保留最近一次观察，切换窗口或桌面也会使旧令牌和坐标失效。

## 一次观察只执行一个动作

- 从当前控件选取 `element_token`，用 `cua.click({element_token})` 点击、`cua.type_text({element_token,text})` 输入或 `cua.set_value({element_token,value})` 替换值。令牌和坐标不能混用。
- 无可用令牌时，设 `const target={kind:'window',pid,window_id}`。从最新窗口截图左上角量取像素，直接用 `cua.click({target,x,y})` 或 `cua.type_text({target,x,y,text})`。无需先移动光标，不加屏幕偏移，不换算缩放比例。
- 核实焦点后用 `cua.press_key({target,key:'enter'})` 或 `cua.hotkey({target,keys:['cmd','a']})`。指定窗口始终后台执行。后台失败时说明原因，禁止自动切换真实键鼠。
- 等待动作返回，重新读取窗口，核实文字或界面实际变化。回执为 `unverifiable`、部分完成或超时时，先核实再决定下一步，避免重复点击、输入或发送。未确认文字正确前不要提交。发送、支付、删除仍须遵循用户任务授权。

仅明确需要真实键鼠时，用 `cua.get_desktop_state({})` 核对前台，指定 `target:{kind:'desktop',display_id:'primary'}`，坐标取自主屏截图。真实键鼠独占电脑，后台操作按应用互斥。用户可在顶部状态栏暂停和继续。
