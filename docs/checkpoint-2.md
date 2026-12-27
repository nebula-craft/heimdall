# Heimdall · 两个「阅读全文」，只改第二个

光标停在第二篇的按钮上，按住 F8。即使把鼠标移向第一篇，Heimdall 仍然知道「这个」指哪一个。说到一半改口也可以。

> 下移十二……不对，十六像素。手机上别动。

[下载 55 秒高清 MP4](https://github.com/nebula-craft/heimdall/releases/download/checkpoint-2/Heimdall-checkpoint-2.mp4) · [下载单文件演示](https://github.com/nebula-craft/heimdall/releases/download/checkpoint-2/Heimdall-demo.html) · [启动本机语音版](../workers/audio/README.md)

![55 秒中文演示。指向文章 02，按住 F8 后移开，松开转写，核对 24 到 40 像素的变化，撤销再改文案并复制。](assets/Heimdall-checkpoint-2.webp)

## 看这三处

1. **指向**　按下时锁定文章 02，松开时光标已经移到 01。两处按钮同名，草稿仍指向 `post-02.read`。
2. **改口**　本机把语音转成中文，识别出「不对」后撤回 12。第二个按钮距卡片顶部从 24 变成 40 px，第一个保持 24 px。草稿限定桌面，保留手机布局、点击行为和之前的项目限制。
3. **确认**　按住看原样、松开看修改，也可撤销后换成新文案。点击确认只复制草稿，不会向编程助手发送消息或改动源码。

## 亲手试一次

下载 HTML 后用 Chrome 打开，窗口宽度至少 960 px。点击第二个「阅读全文」，再点「试用改口」。展开草稿核对实例编号，按住「看原样」对比，最后撤销。手机上可改用「改为‘继续阅读’」再点「预览修改」。单文件版无需安装或麦克风权限。

演示画面取自真实本机原型，使用 Chrome 自动操作和合成中文音频回放，字幕版无声。音频实际经过 AudioWorklet、sherpa-onnx 和中文 Zipformer 模型，松开后整段识别。点击预设文案的片段使用文字输入。演示用独立剪贴板记录复制次数。

[Windows 真实侧键记录](m01-windows-test-2026-12-26.md)来自上一版，已选中的 33 次均保持正确，另 3 次因指针静止超时未选中。[本轮修复与验证](software-checks.md)包含软件回归，真人麦克风与新版侧键联合测试仍待完成。
