// One press owns its input stream, buffers and pending request. No audio persists.
const rate = 16_000
const mic = () => navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1 }, video: false })
const stop = (stream?: MediaStream) => stream?.getTracks().forEach(track => track.stop())

const serviceErrors = new Map([
  ['busy', '识别器正忙'],
  ['missing', '缺少识别器或模型'],
  ['closed', '识别服务已关闭'],
  ['startup', '模型启动失败'],
  ['startup_timeout', '模型启动超时'],
  ['worker_exit', '识别进程退出'],
  ['worker_io', '识别进程通信中断'],
  ['protocol', '识别进程响应异常'],
  ['decode', '语音解码失败'],
  ['decode_timeout', '语音解码超时'],
  ['spawn', '无法启动识别进程'],
])

class ServiceError extends Error {
  constructor(readonly code: string, reason: string) {
    super(`${reason}（${code}），请重试或打字。`)
  }
}

async function readResult(response: Response) {
  if (response.ok) return response.json()
  if (response.status === 503) {
    const code = (await response.json())?.error
    const reason = serviceErrors.get(code)
    if (reason) throw new ServiceError(code, reason)
  }
  throw new Error()
}

type Outcome = 'filled' | 'cancelled' | 'timeout' | 'device' | 'level' | 'quiet' | 'empty' | 'service'
export type VoiceTiming = {
  outcome: Outcome
  error?: string
  key: string
  generation?: number
  readyMs: number | null
  micMs: number | null
  releaseMs: number | null
  audioMs: number
}

export class VoiceInput {
  private armed = false
  private recognizing = false
  private active?: Press
  private checking?: AbortController
  private context?: AudioContext

  constructor(
    private toggle: HTMLButtonElement,
    private status: HTMLElement,
    private level: HTMLMeterElement,
    private events: { onInterrupt?: () => void; onCancel?: () => void } = {},
  ) {
    if (location.protocol !== 'http:' || !['127.0.0.1', 'localhost'].includes(location.hostname)) return
    toggle.hidden = false
    toggle.onclick = e => {
      if (!e.isTrusted) return
      if (this.armed || this.checking) this.disable('语音已关闭，可继续打字。')
      else void this.enable()
    }
    window.addEventListener('pagehide', () => {
      if (this.armed || this.checking) this.disable('语音已关闭，可继续打字。')
    })
  }

  private message(text: string) {
    this.status.textContent = text
    this.status.hidden = !text
  }

  private async enable() {
    const check = this.checking = new AbortController()
    this.toggle.textContent = '取消授权检查'
    this.message('请允许使用麦克风。检查后会立即释放，按住 F8 或 F13 才收音。')
    try {
      // Resolve permission before the first press. Only the audio engine stays warm.
      const stream = await mic()
      stop(stream)
      if (check.signal.aborted) return
      this.message('权限检查完成 · 正在准备本机识别器…')
      const context = this.context = new AudioContext({ sampleRate: rate })
      const [response] = await Promise.all([
        fetch('/api/voice', { signal: check.signal, redirect: 'error' }),
        context.audioWorklet.addModule('/packages/audio/capture-worklet.js'),
        context.resume(),
      ])
      const { available } = await readResult(response)
      if (check.signal.aborted) return
      this.recognizing = available === true
      this.armed = true
      this.checking = undefined
      this.toggle.textContent = '关闭麦克风'
      this.toggle.setAttribute('aria-pressed', 'true')
      this.message(this.ready())
    } catch (err) {
      if (check.signal.aborted) return
      if (err instanceof ServiceError) return this.disable(err.message)
      this.disable(err instanceof DOMException && err.name === 'NotAllowedError'
        ? '未获麦克风权限，请继续打字或在浏览器中允许后重试。'
        : '麦克风或本机识别器不可用，请继续打字或重试语音。')
    }
  }

  get enabled() { return this.armed }
  get busy() { return !!this.active }

  private ready() {
    if (this.recognizing && this.toggle.closest('dialog[open]')) {
      return '按住 F8 或 F13，看到「正在收音」再说项目要求。无需指向按钮。'
    }
    return this.recognizing
      ? '指向按钮，按住 F8 或 F13，看到「正在收音」再说。仅在本机转写，松开后请核对。'
      : '未安装本地模型。按住 F8 或 F13 仅测试音量，松开即丢弃，请用文字预览。'
  }

  private disable(message: string, outcome: Outcome = 'cancelled') {
    this.checking?.abort()
    this.checking = undefined
    const interrupted = Boolean(this.active)
    this.cancel(undefined, outcome)
    this.armed = false
    const context = this.context
    this.context = undefined
    if (context && context.state !== 'closed') void context.close()
    this.toggle.textContent = '启用麦克风'
    this.toggle.setAttribute('aria-pressed', 'false')
    this.message(message)
    if (interrupted) this.events.onInterrupt?.()
  }

  edited() {
    if (this.armed && !this.active) this.message(this.ready())
  }

  cancel(message?: string, outcome: Outcome = 'cancelled', error?: string) {
    if (!this.active) return
    const previous = this.active
    this.active = undefined
    previous.request.abort()
    previous.dispose()
    previous.report(outcome, undefined, error)
    this.level.hidden = true
    this.message(message ?? this.ready())
    this.events.onCancel?.()
  }

  start(onText: (text: string) => void, triggerKey = 'F8', started = performance.now(),
        onTiming?: (timing: VoiceTiming) => void) {
    if (!this.armed || !this.context) return
    this.cancel()
    this.message('正在打开麦克风…')
    const press = this.active = new Press(onText, triggerKey, onTiming)
    void press.open(this.context,
      () => {
        press.readyMs = performance.now() - started
        this.level.value = 0
        this.level.hidden = false
        this.message(this.recognizing ? `正在收音 · 松开 ${triggerKey} 转写，Esc 取消` : '正在收音 · 仅测音量，不转写')
      },
      rms => { this.level.value = Math.min(1, rms * 8) },
      () => {
        if (this.active === press) this.disable('收音中断，请检查设备或继续打字。', 'device')
      },
    )
  }

  async finish(released = performance.now()) {
    const press = this.active
    if (!press) return
    this.level.hidden = true
    if (!this.recognizing) return this.cancel('音轨已释放。仅测试音量，未转写，请用文字预览。', 'level')
    this.message('已松开 · 正在本机转写…')
    const pcm = await press.finish(released)
    if (this.active !== press) return
    if (pcm === null) return this.cancel('收音不完整，已丢弃本次输入，请重试或打字。', 'device')
    if (!pcm) return this.cancel(`未听清，请按住 ${press.key}，看到收音提示后再说。`, 'quiet')
    let result
    try {
      const response = await fetch('/api/voice', {
        method: 'POST', body: pcm, signal: press.request.signal, redirect: 'error',
        headers: { 'Content-Type': 'application/octet-stream' },
      })
      result = await readResult(response)
    } catch (err) {
      if (this.active !== press) return
      if (err instanceof ServiceError) return this.cancel(err.message, 'service', err.code)
      return this.cancel('本机转写失败，请重试或打字。', 'service')
    }
    const { text, generation } = result ?? {}
    if (this.active !== press) return
    if (typeof text !== 'string' || !text.trim() || text.length > 180) {
      return this.cancel('没有可用的短句，请重试或打字。', 'empty')
    }
    this.active = undefined
    this.message('已转写 · 请核对原话、数字和否定词，可直接修改。')
    press.onText(text.trim())
    press.report('filled', generation)
  }
}

class Press {
  readonly request = new AbortController()
  readyMs?: number
  private micMs?: number
  private released?: number
  private stream?: MediaStream
  private source?: MediaStreamAudioSourceNode
  private worklet?: AudioWorkletNode
  private firstFrame?: number
  private draining?: { until: number; end: () => void }
  private samples = new Int16Array(rate * 30)
  private length = 0
  private audible = 0
  private closed = false

  constructor(readonly onText: (text: string) => void, readonly key: string,
              private onTiming?: (timing: VoiceTiming) => void) {}

  report(outcome: Outcome, generation?: number, error?: string) {
    this.onTiming?.({
      key: this.key, outcome, error,
      generation: typeof generation === 'number' && Number.isSafeInteger(generation) && generation >= 0 ? generation : undefined,
      readyMs: this.readyMs === undefined ? null : Math.round(this.readyMs),
      micMs: this.micMs === undefined ? null : Math.round(this.micMs),
      releaseMs: outcome === 'filled' && this.released !== undefined ? Math.round(performance.now() - this.released) : null,
      audioMs: Math.round(this.length / rate * 1000),
    })
  }

  async open(context: AudioContext, ready: () => void, meter: (rms: number) => void, fail: () => void) {
    try {
      const started = performance.now()
      const stream = await mic()
      this.micMs = performance.now() - started
      if (this.closed) return stop(stream)
      this.stream = stream
      const track = stream.getAudioTracks()[0]
      if (track.readyState !== 'live') return fail()
      track.onended = track.onmute = () => { if (!this.closed) fail() }
      if (context.state !== 'running') await context.resume()
      if (this.closed) return
      const worklet = this.worklet = new AudioWorkletNode(context, 'heimdall-capture', { numberOfOutputs: 0 })
      worklet.onprocessorerror = () => { if (!this.closed) fail() }
      worklet.port.onmessage = ({ data: { frame, rms, pcm } }: MessageEvent<{
        frame: number; rms: number; pcm: Int16Array
      }>) => {
        if (this.closed) return
        this.firstFrame ??= frame
        // Never splice the two ends of an interrupted utterance together.
        if (frame !== this.firstFrame + this.length) return fail()
        // Announce capture only when the worklet has actually delivered a frame.
        if (!this.length) ready()
        if (this.length + pcm.length > this.samples.length) return fail()
        this.samples.set(pcm, this.length)
        this.length += pcm.length
        if (rms > 0.005) this.audible += pcm.length
        meter(rms)
        if (this.draining && this.length >= this.draining.until) this.draining.end()
      }
      this.source = context.createMediaStreamSource(stream)
      this.source.connect(worklet)
    } catch {
      if (!this.closed) fail()
    }
  }

  async finish(released: number) {
    this.released = released
    const worklet = this.worklet
    if (!worklet || this.firstFrame === undefined) {
      this.dispose()
      return
    }
    // A keyup can jump ahead of queued MessagePort events. Stop the physical
    // input immediately, then accept only frames up to the release boundary.
    const delay = Math.max(0, performance.now() - released)
    const until = Math.max(0, Math.round((worklet.context.currentTime - delay / 1000) * rate) - this.firstFrame)
    this.stopInput()
    if (this.length < until) {
      await new Promise<void>(resolve => {
        const timeout = window.setTimeout(resolve, 250)
        this.draining = { until, end: () => { clearTimeout(timeout); resolve() } }
      })
      if (this.closed) return
    }
    // Ignore the tail of a block straddling release. Don't send an incomplete
    // prefix or a sub-100 ms tap that the recognizer cannot process.
    if (this.length < until) {
      this.dispose()
      return null
    }
    this.audible -= Math.max(0, this.length - until)
    this.length = Math.min(this.length, until)
    const pcm = this.length >= rate * 0.1 && this.audible >= rate * 0.08
      ? this.samples.slice(0, this.length) : undefined
    this.dispose()
    return pcm
  }

  private stopInput() {
    if (this.stream) {
      for (const track of this.stream.getTracks()) track.onended = track.onmute = null
      stop(this.stream)
      this.stream = undefined
    }
    this.source?.disconnect()
    this.source = undefined
  }

  dispose() {
    if (this.closed) return
    this.closed = true
    this.stopInput()
    this.draining?.end()
    this.draining = undefined
    if (this.worklet) {
      this.worklet.onprocessorerror = this.worklet.port.onmessage = null
      this.worklet.port.postMessage('stop')
      this.worklet.port.close()
      this.worklet.disconnect()
      this.worklet = undefined
    }
    this.samples = new Int16Array(0)
  }
}
