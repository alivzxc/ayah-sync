/**
 * AudioWorklet processor for cloud sync: collects the video's audio on the
 * audio thread (so a busy page can't make it drop samples) and posts ~85 ms
 * batches to the content script, each tagged with the audio-clock frame just
 * after its last sample. The content script uses that frame to work out which
 * moment of the video the batch belongs to.
 */
class QltPageCaptureProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this._chunks = [];
    this._len = 0;
  }

  process(inputs) {
    const ch = inputs[0] && inputs[0][0];
    if (ch && ch.length) {
      this._chunks.push(new Float32Array(ch));
      this._len += ch.length;
      if (this._len >= 4096) {
        const out = new Float32Array(this._len);
        let o = 0;
        for (const c of this._chunks) {
          out.set(c, o);
          o += c.length;
        }
        this.port.postMessage({ data: out, end: currentFrame + ch.length, rate: sampleRate }, [out.buffer]);
        this._chunks = [];
        this._len = 0;
      }
    }
    return true;
  }
}

registerProcessor('qlt-page-capture', QltPageCaptureProcessor);
