/* global AudioWorkletProcessor, registerProcessor */
// O AudioWorklet da escuta local (M12; ADR-054 ponto 3): junta o áudio do microfone (já a 16 kHz, mono) em quadros de `frameSamples`
// amostras (1280 = 80 ms) e os entrega à linha principal, que roda os modelos. Nada é guardado aqui além do quadro em montagem.
// Arquivo estático servido pela própria app (CSP `'self'`); sem dependências.
class HomefyPcmFrames extends AudioWorkletProcessor {
  constructor(options) {
    super();
    const size =
      (options && options.processorOptions && options.processorOptions.frameSamples) || 1280;
    this.frame = new Float32Array(size);
    this.filled = 0;
  }

  process(inputs) {
    const channel = inputs[0] && inputs[0][0];
    if (!channel) return true;
    for (let i = 0; i < channel.length; i += 1) {
      this.frame[this.filled] = channel[i];
      this.filled += 1;
      if (this.filled === this.frame.length) {
        this.port.postMessage(this.frame.slice());
        this.filled = 0;
      }
    }
    return true;
  }
}

registerProcessor('homefy-pcm-frames', HomefyPcmFrames);
