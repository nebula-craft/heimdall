// One press owns its input stream, buffers and pending request. No audio persists.
const rate = 16_000
const mic = () => navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1 }, video: false })
const stop = (stream?: MediaStream) => stream?.getTracks().forEach(track => track.stop())

export class VoiceInput {
  private armed = false
  private recognizing = false
  private active?: Press
  private checking?: AbortController

  constructor(
    private toggle: HTMLButtonElement,
    private status: HTMLElement,
    private level: HTMLMeterElement,
  ) {
    if (location.protocol !== 'http:' || !['127.0.0.1', 'localhost'].includes(location.hostname)) return
    toggle.hidden = false
    toggle.onclick = e => {
      if (!e.isTrusted) return
      if (this.armed || this.checking) this.disable('语音已关闭，可继续打字。')
      else void this.enable()
    }
  }

  private message(text: string) {
    this.status.textContent = text
    this.status.hidden = !text
  }

  private async enable() {
    const check = this.checking = new AbortController()
    this.toggle.textContent = '取消授权检查'
    this.message('请允许使用麦克风。检查后会立即释放，按住 F8 才收音。')
    try {
      // Resolve permission before the first press. Never wait on a prompt with F8 held.
      const stream = await mic()
      stop(stream)
      if (check.signal.aborted) return
      this.message('权限检查完成 · 正在准备本机识别器…')
      const response = await fetch('/api/voice', { signal: check.signal, redirect: 'error' })
      if (!response.ok) throw new Error()
      const available = (await response.json()).available
      if (check.signal.aborted) return
      this.recognizing = available === true
      this.armed = true
      this.checking = undefined
      this.toggle.textContent = '关闭麦克风'
      this.toggle.setAttribute('aria-pressed', 'true')
      this.message(this.ready())
    } catch (err) {
      if (!check.signal.aborted) this.disable(err instanceof DOMException && err.name === 'NotAllowedError'
        ? '未获麦克风权限，请继续打字或在浏览器中允许后重试。'
        : '麦克风或本机识别器不可用，请继续打字或重试语音。')
    }
  }

  private ready() {
    return this.recognizing
      ? '指向按钮，按住 F8 或 F13，看到「正在收音」再说。仅在本机转写，松开后请核对。'
      : '未安装本地模型。按住 F8 或 F13 仅测试音量，松开即丢弃，请用文字预览。'
  }

  private disable(message: string) {
    this.checking?.abort()
    this.checking = undefined
    this.cancel()
    this.armed = false
    this.toggle.textContent = '启用麦克风'
    this.toggle.setAttribute('aria-pressed', 'false')
    this.message(message)
  }

  edited() {
    if (this.armed && !this.active) this.message(this.ready())
  }

  cancel(message?: string) {
    if (!this.active) return
    const previous = this.active
    this.active = undefined
    previous.request.abort()
    previous.dispose()
    this.level.hidden = true
    this.message(message ?? this.ready())
  }

  start(onText: (text: string) => void, triggerKey = 'F8') {
    if (!this.armed) return
    this.cancel()
    this.message('正在打开麦克风…')
    const press = this.active = new Press(onText)
    void press.open(
      () => {
        this.level.value = 0
        this.level.hidden = false
        this.message(this.recognizing ? `正在收音 · 松开 ${triggerKey} 转写，Esc 取消` : '正在收音 · 仅测音量，不转写')
      },
      rms => { this.level.value = Math.min(1, rms * 8) },
      () => {
        if (this.active === press) this.disable('收音中断，请检查设备或继续打字。')
      },
    )
  }

  async finish() {
    const press = this.active
    if (!press) return
    const pcm = press.finish()
    this.level.hidden = true
    if (!this.recognizing) return this.cancel('音轨已释放。仅测试音量，未转写，请用文字预览。')
    if (!pcm) return this.cancel('未听清，请按住 F8，看到收音提示后再说。')
    this.message('已松开 · 正在本机转写…')
    try {
      const response = await fetch('/api/voice', {
        method: 'POST', body: pcm, signal: press.request.signal, redirect: 'error',
        headers: { 'Content-Type': 'application/octet-stream' },
      })
      if (!response.ok) throw new Error()
      const { text } = await response.json()
      if (this.active !== press) return
      if (typeof text !== 'string' || !text.trim() || text.length > 180) {
        return this.cancel('没有可用的短句，请重试或打字。')
      }
      this.active = undefined
      this.message('已转写 · 请核对原话、数字和否定词，可直接修改。')
      press.onText(text.trim())
    } catch {
      if (this.active === press) this.cancel('本机转写失败，请重试或打字。')
    }
  }
}

class Press {
  readonly request = new AbortController()
  private stream?: MediaStream
  private context?: AudioContext
  private worklet?: AudioWorkletNode
  private samples = new Int16Array(rate * 30)
  private length = 0
  private audible = 0
  private closed = false

  constructor(readonly onText: (text: string) => void) {}

  async open(ready: () => void, meter: (rms: number) => void, fail: () => void) {
    try {
      const stream = await mic()
      if (this.closed) return stop(stream)
      this.stream = stream
      const track = stream.getAudioTracks()[0]
      if (track.readyState !== 'live') return fail()
      track.onended = track.onmute = () => { if (!this.closed) fail() }
      const context = this.context = new AudioContext({ sampleRate: rate })
      await context.audioWorklet.addModule('/packages/audio/capture-worklet.js')
      if (this.closed) return
      const worklet = this.worklet = new AudioWorkletNode(context, 'heimdall-capture', { numberOfOutputs: 0 })
      worklet.onprocessorerror = () => { if (!this.closed) fail() }
      worklet.port.onmessage = ({ data: { rms, pcm } }) => {
        if (this.closed) return
        if (this.length + pcm.length > this.samples.length) return fail()
        this.samples.set(pcm, this.length)
        this.length += pcm.length
        if (rms > 0.005) this.audible += pcm.length
        meter(rms)
      }
      context.createMediaStreamSource(stream).connect(worklet)
      await context.resume()
      if (!this.closed) ready()
    } catch {
      if (!this.closed) fail()
    }
  }

  finish() {
    // Reject short taps and near-silence rather than passing a placeholder to the planner.
    const pcm = this.audible >= rate * 0.08 ? this.samples.slice(0, this.length) : undefined
    this.dispose()
    return pcm
  }

  dispose() {
    if (this.closed) return
    this.closed = true
    stop(this.stream)
    this.worklet?.port.close()
    this.worklet?.disconnect()
    void this.context?.close()
    this.samples = new Int16Array(0)
  }
}
