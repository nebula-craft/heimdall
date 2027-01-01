# Pico H · Windows 拔插复测

**上一轮同一套板、线和按钮只做 02 一组和 06 两组。** 若有卡键、错配、额外按下或意外后退，保留记录并停在台架。窗口失焦的轮次同样保留，排除弹窗后重测。新板、换线或改按键再跑完整六组。测试和后续双向定位都关麦，语音演示仍用 F8 或原鼠标侧键。

在 `5a7d074` 上，静置、短按、长按、快按和超时恢复均通过。06 首轮失焦，随后两轮浏览器各只收到一次按下和一次松开，间隔 16,874 / 13,455 ms。串口却记录了重连后新的短按。旧表的 70 / 52 次连发是**整轮合计**，不能确定发生在拔线前还是插回后。

新版固件在启动或重连后约 0、100、400、1,000 ms 发送全松开的 HID 报告。最后一次发送失败就重试同步，成功后仍要等物理松手稳定 12 ms 才能重新按下。它只发本板的键盘状态。掉电时板子发不出松开，重连也无法保证 Windows 会清掉旧设备的按键状态。新台架会分开记断开、重连和下一次短按，**实机结果待测**。

## 1. 更新已有板子

1. 拉取最新 `main`，关闭会占用串口的工具。若能看到 `CIRCUITPY`，直接读第 2 步。若上轮用自己写的 `boot.py` 隐藏了磁盘，先按下方「恢复旧板磁盘」操作。
2. 备份板上的程序。只更新 [code.py](../hardware/pico/code.py) 到 `CIRCUITPY/code.py`，保留原 `lib/adafruit_hid`。若 Windows 挂载弹窗曾抢焦点，可同时采用下方的可选 `boot.py`。计数页留在电脑上。**无需改 Windows 注册表**。
3. 确认[写入完毕](https://learn.adafruit.com/welcome-to-circuitpython/creating-and-editing-code)，安全弹出后断开 USB。对照 [Pico 引脚图](https://datasheets.raspberrypi.com/pico/Pico-R3-A4-Pinout.pdf)，常开自复位按钮接 GP1（脚 2）和 GND（脚 3）。不要接 3V3 或 VBUS。重新上电。
4. 串口用**只读、重连后不主动复位**的监视器。若主动进入过 REPL，先用 Ctrl+D 重载程序。就绪行以 `Heimdall F13 ready after USB sync` 开头，监视器接入晚可能错过。每次正常短按应有一条 `F13 down` 和一条 `F13 up`。测试中不要切到串口窗口。

新板按[原指南](recognition-and-hardware-followup.md#b-pico-h-到货后台架)安装 [Pico 对应的 CircuitPython](https://circuitpython.org/board/raspberry_pi_pico/) 和[同版本库包](https://circuitpython.org/libraries)里的 `adafruit_hid`，再从第 2 步继续。

### 恢复旧板磁盘

仅适用于之前用 `storage.disable_usb_drive()` 隐藏磁盘、串口仍可用的板子。停止串口记录，打开该板的 CircuitPython 串口 REPL，按 Ctrl+C 直到出现 `>>>`。先查看根目录。

```python
import os, storage
print(os.listdir("/"))
```

确认有 `boot.py` 且没有同名备份 `boot-backup.txt`。若备份已存在，下面改用一个未占用的文件名。逐行输入，出现异常立即停下记录，勿格式化、强制双端写盘或擦除固件。

```python
storage.remount("/", readonly=False)
os.rename("/boot.py", "/boot-backup.txt")
os.sync()
```

等命令完成，退出串口工具，拔掉 USB 再接回。看到 `CIRCUITPY` 后继续更新。旧启动文件保留在板上。[CircuitPython 存储说明](https://docs.circuitpython.org/en/latest/shared-bindings/storage/index.html)

### 可选的防弹窗启动文件

确认 GP2 空闲、会用下述方法恢复维护后，将 [boot.py](../hardware/pico/boot.py) 单独复制到 `CIRCUITPY/boot.py`，安全弹出并断电。下次正常上电时 GP2 悬空，盘符隐藏，串口和 HID 仍可用。仅复制 `code.py` 不改变挂载设置。

**重新显示磁盘**时断开 USB，把常开按钮的两针插头从脚 2–3 临时移到脚 3–4（GND 和 GP2）。按住这个按钮再插 USB，看到磁盘后松手。也可在断电时用跳线短接 GP2 和 GND，再上电。需要永久恢复显示时，在这个模式下把 `boot.py` 备份到电脑后改成未占用的 `.txt` 名称。完成维护后安全弹出、断电、移除跳线，再将按钮接回脚 2–3。**正常复测时只能按 GP1**，按着 GP1 重插不会触发维护模式。

## 2. 在离线台架测 02 和 06

用 Chrome 打开本地 [hardware/pico/bench.html](../hardware/pico/bench.html)，保留同目录新版 `bench.js`，无需启动服务。保持窗口在前台，关闭其他 F13 映射。若未隐藏磁盘，先确认没有待写入内容，弹窗抢焦点时再用上面的可选方案。

**02 短按**　选 02，点「开始本组」，短按 10 次，松手后各停 1 秒。点「结束本组」，确认 10 对、无异常。

**06 按住拔插**　选 06，点「开始本组」。一手持续按按钮，另一手拔插和点鼠标，也可两人配合。

1. 按住按钮约 2 秒。看见页面显示 F13 已按下后，保持按住拔掉 USB，立即用鼠标点「已拔线」。
2. 保持断开和按住至少 2 秒。倒计时结束后，先点「准备插回」，再接回 USB。理想情况下此刻页面已收到第一对的松开。
3. 插回后继续按住至少 5 秒，等 Windows 识别完设备再松手。手未松时串口不应出现新 down。**先点「已松手，准备短按」**，再短按一次，约 0.3 秒，完全松开。点「结束本组」。
4. 页面应为 2 次按下、2 次松开、2 对，第二对少于 1 秒，无异常。核对重连后的串口确实另有一对 down / up。通过后再做一次 06。若仍有卡键或错配，结束当前组后停止，不要靠连续补按凑出正常配对。

无论结果如何，点「导出全部 JSON」保存 `heimdall-f13.json`，刷新会清空记录。若系统仍显示卡键，先停用 Pico，保存工作，再按需重启测试机。不要让异常状态下的按键进入语音页。

### 看懂 06 记录

- `schema: 2` 的 `phases` 由人工点击划分。依次为初始按住 `held`、已拔线 `unplugged`、准备插回至手松开 `replug`、恢复短按 `probe`。每段的 `atMs`、`firstRepeatMs` 和 `lastRepeatMs` 都相对该组开始。没有连发时后两项为 `null`。
- 长按时操作系统可能正常连发。已拔线或重连观察期间有连发、插回前没有收到松开、恢复短按前多出按下等情况均报异常。跨过「准备插回」的旧按下若迟到松开，其间隔单记为 `crossBoundaryMs`，不计入 `holdsMs`。即使后面的短按正常，也需保留异常。
- 网页只观察前台可信 F13 事件，不能识别按键来自哪个设备或自动知道实际拔线时刻。串口接收缓冲可能使多条消息同一时间到达。两边都要核对，不能用一边替代另一边。

### 新板完整六组

旧板已通过的其他组不用重复。新板或硬件变更时，每组独立开始和结束。

| 组别 | 操作 | 应看到的结果 |
| --- | --- | --- |
| 01 | 静置满 30 秒 | 无事件 |
| 02 | 短按 10 次，松开后各停 1 秒 | 10 对 |
| 03 | 每次按约 2 秒，共 5 次 | 5 对，核对最短和最长时长 |
| 04 | 连续快按 20 次，每次完全松开 | 20 对 |
| 05 | 持续按住 32 秒，物理松开后再短按一次 | 共 2 对，首对 30 秒上下 1 秒内，串口一次 `F13 timeout release`，手未松时不再触发 |
| 06 | 按上文步骤测试两次 | 每次各 2 对，无残留、错配或误触 |

## 3. 联调与回报

只有前述台架检查均无异常，才运行 `npm run dev`，按[扩展说明](../packages/extension/README.md)授权本机博客。保持麦克风关闭。指向文章 02 的按钮，按住 Pico，滑到 01 再松开，确认紫框和面板仍指向 02。交换方向再做一次。两次都正确才具备[位置筛选](recognition-and-hardware-followup.md#4-可拆装位置筛选)的条件。

回报附 JSON、提交号、固件 SHA-256（PowerShell 在仓库根目录运行 `Get-FileHash hardware/pico/code.py`）、是否启用可选 `boot.py`、板型、CircuitPython 与 HID 库版本、系统和 Chrome 版本。补记串口与 Chrome 不一致处、拔插后卡键或后退、02→01 与 01→02 的锁定结果。串口仅摘录脱敏的相对时间和按键行，去掉用户名、绝对路径和设备标识。无需录音。

## 无板时可复跑的检查

- `python3 tests/pico_test.py -v`（Windows 可用 `py -3 tests/pico_test.py -v`）模拟 GPIO、时钟和 USB，执行固件入口，检查上电按住、12 ms 消抖、快慢按、[计时回绕](https://docs.circuitpython.org/en/latest/shared-bindings/supervisor/index.html#supervisor.ticks_ms)、30 秒释放、同步中断、发送失败、重连和 GP2 维护分支。
- 安装项目依赖与 Chrome 后运行 `node --test tests/pico.test.mjs`，验证计数页的筛选、失焦、计时、拔插分段、跨段错配、连发与导出。两项均为软件模拟，真实 USB 枚举、磁盘恢复、按键手感及系统释放仍需实机验证。
