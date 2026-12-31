# Pico H 到货后先测 F13

目标是确认按键经固件、USB 和系统到达 Chrome，长按和拔插都不会卡键。全程关闭麦克风。Windows 之前的 [VK_F13 模拟结果](recognition-followup-windows-test-2026-12-29.md)只能证明软件接收路径。

## 1. 刷入与接线

1. 拉取最新 `main`。用支持数据传输的 USB 线，按 [原指南 B](recognition-and-hardware-followup.md#b-pico-h-到货后台架) 安装 [Pico 对应的 CircuitPython](https://circuitpython.org/board/raspberry_pi_pico/) 和同版本 [库包](https://circuitpython.org/libraries)里的 `adafruit_hid` 目录，放在 `CIRCUITPY/lib/`。如果已装好，只需更新 [code.py](../hardware/pico/code.py) 到 `CIRCUITPY/code.py`，原程序有用时先备份。计数页留在电脑上。
2. 确认写入完毕并按[文件写入说明](https://learn.adafruit.com/welcome-to-circuitpython/creating-and-editing-code)安全弹出磁盘。断开 USB，对照 [Pico 官方引脚图](https://datasheets.raspberrypi.com/pico/Pico-R3-A4-Pinout.pdf)，常开自复位开关只接 GP1 和 GND。不要接 3V3 或 VBUS。
3. 重新接入，串口用只读监视方式查看。见到 `Heimdall F13 ready` 后先松开按钮，再按下。若已进入交互式 REPL，先用 Ctrl+D 重载程序。每轮正常串口输出为 `F13 down` 和 `F13 up`。不要在计数中途切到串口窗口。

## 2. 一次完成六组

用 Chrome 打开本地仓库里的 [hardware/pico/bench.html](../hardware/pico/bench.html)，保留同目录的 `bench.js`。无需启动服务。每组选项目，点「开始本组」，按下表操作，再点「结束本组」。页面自动记按下、松开、配对、按住毫秒数和异常。若窗口失焦，本组中止，原记录保留，重新开始同组即可。

| 组别 | 操作 | 应看到的结果 |
| --- | --- | --- |
| 01 | 静置满 30 秒 | 无事件 |
| 02 | 短按 10 次，松开后各停 1 秒 | 10 对 |
| 03 | 每次按约 2 秒，共 5 次 | 5 对，核对最短和最长时长 |
| 04 | 连续快按 20 次，每次完全松开 | 20 对 |
| 05 | 持续按住 32 秒，物理松开后再短按一次 | 共 2 对。第一对的松开应在约 30 秒，串口出现一次 `F13 timeout release`，手未松时不再次触发 |
| 06 | 确认盘上无写入，按住时拔掉 USB，保持按住再插回，等枚举完成后松开，再短按一次 | 重插后按住期间无新按下，恢复短按有完整一对。另查拔掉时主机是否释放、Chrome 是否收到对应松开 |

长按时系统可能重复发送带 `repeat` 标记的事件，计数页单列「系统连发」。串口仍应只有一条 down。第 05 组首对与 30 秒相差超过 1 秒时页面提醒复核，保留原始时间。第 06 组首对在掉电后依赖主机处理，浏览器若少一次松开就按缺失记录。若系统弹窗抢走焦点，保留失焦记录，待恢复后重测。固件无法在失去供电后发送松开。

**出现误触、意外后退、重复按下、缺少松开或卡键就停在台架。** 点「导出全部 JSON」保存 `heimdall-f13.json`。刷新会丢失未导出的记录。JSON 只含各组类别、相对计时、F13 事件和异常，不含音频、普通键值或设备身份。页面无法确认 F13 来自哪个设备，测试时不要同时使用其他映射。

## 3. 联调与回报

六组核对无异常，再运行 `npm run dev`，按[扩展说明](../packages/extension/README.md)授权本机博客。用 Pico 按住指向文章 02 的按钮，滑到 01 再松开，确认紫框和面板目标仍为 02。交换方向再做一次。两次都正确才进入[位置筛选](recognition-and-hardware-followup.md#4-可拆装位置筛选)，保留原侧键与 A/B/C、两种手型、疲劳和误触记录。

回报请附 JSON、提交号、固件 SHA-256（PowerShell 在仓库根目录运行 `Get-FileHash hardware/pico/code.py`）、板型、CircuitPython 与 HID 库版本、系统和 Chrome 版本。补记串口与 Chrome 不一致处、拔插后卡键或后退、02→01 与 01→02 两次锁定结果。无需录音。

## 无板时可复跑的两项检查

- `python3 tests/pico_test.py -v`（Windows 可用 `py -3 tests/pico_test.py -v`）在普通 Python 下替换 GPIO、时钟和 USB，直接执行固件入口，检查上电按住、12 ms 消抖、快慢按、[计时回绕](https://docs.circuitpython.org/en/latest/shared-bindings/supervisor/index.html#supervisor.ticks_ms)、30 秒释放、重连与异常清键。
- 安装项目依赖与 Chrome 后运行 `node --test tests/pico.test.mjs`，验证离线计数页的事件筛选、缺失与重复检测、失焦、计时和导出。以上均为软件模拟，真实 USB 枚举、实际按键手感及系统释放仍需实机验证。
