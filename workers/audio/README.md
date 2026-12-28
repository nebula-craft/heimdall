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

按[项目首页](../../README.md)安装前端依赖后执行 `npm run dev`，在 [本地演示](http://127.0.0.1:4173/) 启用麦克风。模型通常在首次启用麦克风时准备，Windows 的首次加载可能需要数秒。页面会显示准备状态，完成后再开始说话，之后松手识别会复用该进程。若提示未安装模型，重跑最后一步检查文件，并确认正确创建了虚拟环境。重新开启页面上的麦克风再试。

## 离线回归

测试依次调用进程检查边界和整段合成语音。没有合成样本时会明确跳过识别用例。macOS 可用以下命令生成样本，无需麦克风。

```sh
say -v Tingting -r 155 --file-format=WAVE --data-format=LEI16@16000 -o dist/asr/demo.wav '下移十二，不对，十六像素，手机上别动'
dist/asr/venv/bin/python workers/audio/test_transcribe.py -v
```

Windows 在仓库根目录执行 `dist\asr\venv\Scripts\python.exe workers\audio\test_transcribe.py -v`。需要验证识别时，可把上述合成样本放在相同相对路径下。语音、系统版本与语速可能影响结果。

本机 macOS arm64、Python 3.12.15 测得 4.65 秒合成音频返回「下移十二不对十六像素手机上别动」。旧版每次启动一个独立进程，约 1.03 秒含加载模型和解码。该时间没有计入浏览器录音、请求或界面渲染。截至 12-28 凌晨验证时未用真人麦克风验证，也未在 Windows 真机运行这段识别器。12-28 晚 Windows 11 补测：已在 Python 3.12.10 与 sherpa-onnx 2.0.4 下跑通识别器回归 3/3、`npm run test:asr` 3/3，并完成 1 名测试人的真人麦克风链路（完整转写 2 次中 1 次完全正确、切窗停麦通过，详见 [Windows 0.2.0 复测记录](../../docs/m01-windows-test-2026-12-28.md)）。Windows 当时测得模型加载约 6.7–8.8 秒、解码约 0.31 秒。下面的常驻进程变更尚待重复计时确认。Mac 端真人麦克风仍未测。

## 常驻进程行为

首次启用语音时，同源服务检查模型后启动一个 Python 进程并载入模型。页面先显示“正在准备本机识别器”，就绪后才允许收音。松手后 PCM 通过 4 字节小端长度前缀交给同一进程，单段上限仍为 30 秒。请求串行处理，不向云端发送、不写音频文件或识别日志。浏览器取消正在识别的请求时，服务终止该 worker，下个请求可重新启动。开发服务关闭时向 worker 送 EOF 并在必要时结束进程。Windows 的热进程延迟与进程关闭行为见[复测指南](../../docs/recognition-and-hardware-followup.md)。

## 进程与模型

- 标准输入为 16 kHz、单声道、有符号 16 位小端 PCM，去掉 WAV 文件头，每次最多 30 秒。空输入、短于 100 ms 或数字静音返回空文本。奇数字节或超过 960,000 字节返回非零退出码，模型或依赖异常时前端应回到文字输入。
- 标准输出只提供一份 JSON，如 `{"text":"下移十二不对十六像素手机上别动"}`。转写器不改数字、不删口误、不写音频文件。前端负责收音状态和音量检测，当前没有语义端点检测。
- [sherpa-onnx](https://github.com/k2-fsa/sherpa-onnx) 2.0.4（Apache-2.0）和 [NumPy](https://numpy.org/) 2.5.5，见 [requirements.txt](requirements.txt)。
- [Zipformer CTC Small 中文 INT8 模型卡](https://huggingface.co/csukuangfj/sherpa-onnx-zipformer-ctc-small-zh-int8-2025-07-16/tree/220fccc064f49a904d0db9500e4d7e50a9da2490) 标注 Apache-2.0。锁定 2025-07-16 版，权重 62,666,860 字节，使用同版本词表。精确版本、大小和两份文件的 SHA-256 见 [setup_model.py](setup_model.py)。仓库不分发权重。
