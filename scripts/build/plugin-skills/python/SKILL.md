# Python

当前会话的 `runtime.environment.python` 为 `available` 时，可直接选择 `language="python"` 编写脚本。按任务选择 Python 或 Node，无需先试另一种语言。脚本在独立进程中运行，输入用 `velaros_input` 和 `velaros_blobs`，输出用 `print`。

- 普通文件读写可直接用 `pathlib`，文本明确编码，二进制用 `read_bytes` 和 `write_bytes`。处理 JSON、CSV、ZIP 或 SQLite 时可直接用标准库。批量修改前核对目标，优先另存结果。
- 需要冲突检测和撤销的项目文本，用已授权的 `from velaros import files`。先 `old = files.read(path)`，再 `files.write(path, new, before=old)`。路径相对项目根目录。出现冲突时重读并核对变更。
- 合并 CSV、关联表、分组汇总用 pandas。读写 Excel 用 openpyxl 或 xlsxwriter，数值计算用 NumPy，绘图用 Matplotlib 的 `savefig`，图像处理用 Pillow。输出后重新打开文件，检查关键数据或尺寸。
- 使用当前环境列出的库。需要 JS 工具链、`velaros:` 导入或观察时选 Node。跨语言传大文件可交接路径，管道的后续步骤只读前一步的标准输出，不继承宿主能力。
- 脚本失败后先核实已写入的内容。不要用另一种语言自动重放写操作或绕过授权。
