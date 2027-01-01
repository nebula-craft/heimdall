# 0.5.0 Windows 自动回归（队友回报）｜2027-01-01

被测提交 `a47658b`（0.5.0），库内 `main` 为 `437ac55`。在 0.3.0/0.4.0 同一台 Windows 测试机、同一 `dist/asr` 环境与原 `demo.wav` 上执行：`git pull --ff-only origin main`、`npm ci --ignore-scripts` 无错，`npm run check` 跑完 **EXIT=0**。没有替换样本，没有强制覆盖工作区。完整日志含本机路径，仅留测试机，这里只列数字。

环境：Windows 11 (10.0.26300) / Chrome 159.0.8154.113 / Node v26.15.1 / Python 3.12.10（`dist/asr/venv`）。未使用真人麦克风。

| 项目 | 结果 |
| --- | --- |
| 编译与无模型套件 | `tsc` 通过；Node 核心/服务/简报/草稿/复核 **39/39**；`pico_test.py` **9/9**；Chrome（browser/voice/pico/project）**42/42**；`share.mjs` 通过。与复测单参考数量一致 |
| 6a/6c/6d 无模型（固定文本替身） | 通过：POST 200 · generation=1 · 原文回填 1 次 · 完全命中 · 首帧 36 ms · 松手至回填 10 ms |
| 6a/6c/6d 真实模型（Chrome 合成语音） | 两轮取消后仍为同一 Python 进程；第三轮 POST 200 · generation=1 · 原文回填 1 次 · 首帧 41 ms · 松手至回填 108 ms；转写为该样本已知句首误识，未命中，拒绝预览、草稿为空、不可复制（`ASR_MISS`） |
| `asr.test.mjs`（Chrome 合成语音） | POST 200 · generation=1 · 原文回填 1 次 · 首帧 31 ms · 松手至回填 115 ms；未逐字命中，拒绝预览、不可复制（`ASR_MISS`） |
| 模型与质量 | `test_transcribe.py` 5/5；`asr-quality` 4/4，错误预览 0；样本 PCM 前 12 位 `eefaedc231bd`；完整时长 2/9，裁首 0/2，截尾 0/4 |
| 可选 `project.wav` | 缺席未跑（Windows 本无此样本，属预期） |
| 结论 | 仅 2 条已知 `ASR_MISS`（`asr.test.mjs`、真实模型 `recovery.test.mjs`）记为 TODO，无其他失败；Windows 持续 503 仍未复现 |

## 尚未实测（复测单 §2–§4，安排在 1 月 9 日）

以下三项需真人或实体板，截至本记录提交时**没有数据**，不由自动回归替代：

1. 六轮读句对照（`#voice-check`，同一个人、内置麦、F8 或雷蛇侧键），导出 `heimdall-phrasing.json`。
2. 关麦试新版界面：Chrome 打开 `dist/Heimdall-demo.html`（离线，不需服务与模型），按复测单 §3 核对微调→双视口、还原、项目要求多轮、框架冲突与复制回执、撤销。
3. 实体 Pico H 关麦复测：固件与台架沿用 0.4.0。按 [pico-bench.md](pico-bench.md) 恢复旧板磁盘、更新 `code.py`，`bench.html` 跑 02 与 06 两轮，导出 `heimdall-f13.json`；两轮通过才做双向锁定。

可选：从六轮对照中留一段 15–25 秒连续真人画面（检查点 3 已通过，公开演示为 0.5.0 合成输入版，不再需要补拍旧版复制回执）。

三件做完后可用[复核说明](review.md)在本机先跑 `node scripts/review.mjs`。
