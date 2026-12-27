// AudioContext resamples to 16 kHz. Only mono PCM and a meter value leave this thread.
class Capture extends AudioWorkletProcessor {
  process(inputs) {
    const samples = inputs[0][0]
    if (!samples) return true
    const pcm = new Int16Array(samples.length)
    let power = 0
    for (let i = 0; i < samples.length; i++) {
      const value = Math.max(-1, Math.min(1, samples[i]))
      power += value * value
      pcm[i] = Math.round(value * 32767)
    }
    this.port.postMessage({ pcm, rms: Math.sqrt(power / samples.length) }, [pcm.buffer])
    return true
  }
}
registerProcessor('heimdall-capture', Capture)
