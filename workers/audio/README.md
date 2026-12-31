# 本机中文转写

语音只在本机演示服务上可用。页面获得授权后，按住 F8 或 F13 采集，松开时把这一段 PCM 交给本机 Python 进程。进程在 CPU 上识别整段语音，返回原始汉字。开发服务运行期间复用已加载的模型，服务停止时关闭识别进程。没有实时字幕。识别可能遗漏改口、数字或否定词，请在页面核对。离线单文件演示保留文字操作。

## 首次安装

使用 [uv](https://docs.astral.sh/uv/getting-started/installation/) 和 Python 3.12。在仓库根目录执行，macOS 与 Windows PowerShell 都可以用下面三行。机器没有对应 Python 时，uv 会先安装。已配置好的电脑可直接启动演示。

```sh
uv --no-config venv --python 3.12 dist/asr/venv
uv --no-config pip install --python dist/asr/venv -r workers/audio/requirements.txt
uv --no-config run --python 3.12 workers/audio/setup_model.py
```

如果 Hugging Face 下载超时，只重试最后一步，命令末尾加 `--mirror` 使用 hf-mirror.com。两个来源使用相同版本与 SHA-256。安装程序会跳过校验通过的本地文件，在临时目录下载并校验后才替换文件。模型、虚拟环境和下面的合成样本只放在 Git 忽略的 `dist/asr/` 下。运行识别器不会下载文件。

按[项目首页](../../README.md)安装前端依赖后执行 `npm run dev`，在 [本地演示](http://127.0.0.1:4173/) 启用麦克风。模型通常在首次启用麦克风时准备，Windows 的首次加载可能需要数秒。权限检查音轨马上释放。页面并行准备模型与 Web Audio，保留音频上下文和已加载模块，每次按下单独开麦、创建采集节点并等首帧才提示收音。松开或取消即停轨和断开该节点。关闭语音或离开页面时关闭上下文。若提示未安装模型，重跑最后一步检查文件，并确认正确创建了虚拟环境。重新开启页面上的麦克风再试。

## 离线回归

测试依次调用进程检查边界和整段合成语音。没有合成样本时会明确跳过识别用例。macOS 可用以下命令生成样本，无需麦克风。

```sh
dist/asr/venv/bin/python workers/audio/prepare_samples.py
dist/asr/venv/bin/python workers/audio/test_transcribe.py -v
```

[样本生成脚本](prepare_samples.py)使用系统 Tingting，跳过已有文件并去掉多余 WAV 块。`demo.wav` 是文章位移句，`project.wav` 是“播放器也做了吧，放在右下角”，后者加 500 ms 前导静音模拟等首帧再说。测试使用 16 kHz、单声道、16 位 PCM WAV，不要用真人录音替换。已有识别器和第一句样本时，`npm run check` 会运行完整回归，并在第二句样本存在时追加项目语音测试。

Windows 在仓库根目录执行 `dist\asr\venv\Scripts\python.exe workers\audio\test_transcribe.py -v`。需要验证识别时，可把上述合成样本放在相同相对路径下。语音、系统版本与语速可能影响结果。

上述 Python 测试覆盖非法帧、静音、短按、单次识别和同一进程内「合成语音 → 静音 → 合成语音 → EOF」。安装好前端依赖和模型并准备好样本后，可用 `npm run test:asr` 走浏览器链路，用 `npm run test:asr-quality` 直接检查离线转写与预览。两条命令都需要合成样本，不会调用真人麦克风。请只用公开示例句的合成音频生成 `demo.wav`。

### 合成语音压力测试

[`evaluate.py`](evaluate.py) 在内存中处理同一段音频，[`asr-quality.test.mjs`](../../tests/asr-quality.test.mjs) 把结果交给实际规划器。日志只列条件、预设短语缺失项、命中和预览状态。另有一组测试直接回放 [Windows 报告 §5](../../docs/recognition-followup-windows-test-2026-12-29.md) 中四种不同的误识文本，要求全部拒绝。

2026-12-31 本机 macOS arm64 的基线使用 Tingting 合成语音，时长 4.65 秒，PCM 的 SHA-256 前 12 位为 `ccf7b6469ec8`。复测时先核对样本标识。各平台样本和推理结果可能不同。

| 条件 | 本机结果 |
| --- | --- |
| 原句、首尾加 2 秒和 3 秒静音、降 24 dB、限带 300–3400 Hz、原句加白噪至 10 dB 信噪比、300–3400 Hz 后加白噪至 10 dB | 6 条完全命中，规划器均撤回 12，预览目标为 02，预期 24 → 40 px |
| 限带 600–2000 Hz | 缺「下移」，拒绝预览 |
| 300–3400 Hz 后加白噪至 5 dB 和 0 dB | 均缺「不对」，0 dB 还缺「下移」「手机上别动」，均拒绝预览 |
| 单独裁掉开头 250 ms 或 500 ms | 均缺「下移」，均拒绝预览 |
| 单独输入 1 秒数字静音 | 空文本，无预览 |

保留完整语句时长的 9 种条件有 6 条完全命中，裁首对照和静音单列，错误预览共 0 次。白噪声使用固定随机种子 123，信噪比按量化限幅前的整段均方根设定。测试要求未处理原句完全命中、静音无输出，产生的预览都符合原定目标、改口和范围。压力条件的逐项命中数用于比较模型，不固定为通过门槛。

这组实验只验证一种合成音色的敏感性。限带和噪声均可能导致关键短语缺失，单凭漏字无法区分蓝牙、开口时机和模型问题。继续保留原始转写和严格预览规则。评估其他模型时应固定样本、分别统计漏否定和错误预览，再用相同说话人对照内置麦和耳机麦。只回报计数与时延，不提交录音。

## 常驻进程行为

首次启用语音时，同源服务检查模型并启动一个逻辑识别进程。Windows 任务管理器可能显示两个 `python.exe`，分别为虚拟环境启动器和子解释器。可通过 `GET /api/voice` 的 `generation` 核对同一服务内的进程复用情况。[Windows 0.2.1 复测](../../docs/recognition-followup-windows-test-2026-12-29.md) 的模型首次准备为 2.78 秒，真人热进程松手延迟中位数为 0.54 秒，蓝牙耳机麦完全命中 3/8。该版取消后出现的持续 503 仍需用新版本在 Windows 上复核。

松手后，服务为每段 PCM 添加 4 字节小端长度前缀。一次解码一段，最多另有一段排队。取消时，模型可继续启动，未送入 Python 的请求退出队列。已送入的一段仍在本机解码，服务读完并丢弃它的结果，随后复用同一进程。每帧写回结束，Python 循环即释放该轮音频和转写结果的引用。服务不向云端发送、不写音频文件或识别日志。

启动超过 30 秒、解码超过 15 秒或进程故障时，服务关闭该进程的通道，下个请求可重新启动。失败的音频不会自动重发。关闭页面麦克风会停麦，模型可继续驻留。停止开发服务才会关闭后台识别进程。

## 进程与模型

- 标准输入为 16 kHz、单声道、有符号 16 位小端 PCM，去掉 WAV 文件头，每次最多 30 秒。空输入、短于 100 ms 或数字静音返回空文本。奇数字节或超过 960,000 字节返回非零退出码，模型或依赖异常时前端应回到文字输入。
- 单次运行在标准输出提供一份 JSON，如 `{"text":"下移十二不对十六像素手机上别动"}`。常驻模式先输出 `{"ready":true}`，再为每帧输出一行 JSON。转写器不改数字、不删口误、不写音频文件。前端负责收音状态和音量检测，当前没有语义端点检测。
- [sherpa-onnx](https://github.com/k2-fsa/sherpa-onnx) 2.0.4（Apache-2.0）和 [NumPy](https://numpy.org/) 2.5.5，见 [requirements.txt](requirements.txt)。
- [Zipformer CTC Small 中文 INT8 模型卡](https://huggingface.co/csukuangfj/sherpa-onnx-zipformer-ctc-small-zh-int8-2025-07-16/tree/220fccc064f49a904d0db9500e4d7e50a9da2490) 标注 Apache-2.0。锁定 2025-07-16 版，权重 62,666,860 字节，使用同版本词表。精确版本、大小和两份文件的 SHA-256 见 [setup_model.py](setup_model.py)。仓库不分发权重。
