/**
 * TACTICAL ZELLO AUDIO ENGINE
 * Web Audio API based DSP radio filtering, procedural walkie-talkie sound effects,
 * dynamic audio streaming, and voice modulation.
 */

class WalkieAudioEngine {
  constructor() {
    this.ctx = null;
    this.micStream = null;
    this.sourceNode = null;
    this.filterHighpass = null;
    this.filterLowpass = null;
    this.distortionNode = null;
    this.compressorNode = null;
    this.analyserNode = null;
    this.gainNode = null;
    this.outputDestination = null;

    this.isRecording = false;
    this.pcmSourceNode = null;
    this.pcmWorkletNode = null;
    this.pcmMuteNode = null;
    this.pcmWorkletModulePromise = null;
    this.onPcmFrame = null;
    this.nextPlaybackTime = 0;
    this.isMuted = false;
    this.loopbackEnabled = false;
    this.loopbackGain = null;
    this.isSimulatedMic = false;

    // Config options
    this.voiceEffect = 'tactical'; // 'tactical', 'clean', 'deep', 'robot'
    this.rogerBeepStyle = 'motorola'; // 'motorola', 'nasa', 'chirp', 'standard', 'off'
    this.squelchEnabled = true;
    this.volume = 0.9;

  }

  // Initialize Audio Context on user interaction
  async init() {
    if (!this.ctx) {
      const AudioContextClass = window.AudioContext || window.webkitAudioContext;
      this.ctx = new AudioContextClass();
    }
    if (this.ctx && this.ctx.state === 'suspended') {
      try {
        await this.ctx.resume();
      } catch (e) {
        console.warn('AudioContext resume deferred:', e);
      }
    }
    return this.ctx;
  }

  // Request real microphone access; permission failures must stay visible to the caller.
  async requestMic() {
    await this.init();
    if (this.micStream) return this.micStream;

    if (window.isSecureContext === false) {
      throw new Error('HTTPS_REQUIRED: Mobile browsers block microphone access on a plain HTTP LAN link. Open the public HTTPS app link.');
    }
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      throw new Error('Microphone API unavailable. Open this app in a supported browser using HTTPS.');
    }

    this.micStream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: true,
        noiseSuppression: false,
        autoGainControl: true
      },
      video: false
    });
    this.isSimulatedMic = false;
    this.setupDSPPipeline();
    return this.micStream;
  }

  // Fallback: Generates a realistic tactical voice audio stream when no physical mic is permitted
  createSimulatedMicStream() {
    const dest = this.ctx.createMediaStreamDestination();
    // Keep reference so we can activate oscillator during transmission
    this.simulatedDest = dest;
    return dest.stream;
  }

  // Setup DSP Audio Processing Graph
  setupDSPPipeline() {
    if (!this.ctx || !this.micStream) return;

    try {
      // Input
      this.sourceNode = this.ctx.createMediaStreamSource(this.micStream);

      // Bandpass Filtering for classic 300Hz - 3.2kHz tactical RF radio
      this.filterHighpass = this.ctx.createBiquadFilter();
      this.filterHighpass.type = 'highpass';
      this.filterHighpass.frequency.value = 350;
      this.filterHighpass.Q.value = 1.2;

      this.filterLowpass = this.ctx.createBiquadFilter();
      this.filterLowpass.type = 'lowpass';
      this.filterLowpass.frequency.value = 3200;
      this.filterLowpass.Q.value = 1.5;

      // Overdrive / WaveShaper for authentic radio harmonics & crunch
      this.distortionNode = this.ctx.createWaveShaper();
      this.distortionNode.curve = this.makeDistortionCurve(20);
      this.distortionNode.oversample = '4x';

      // Radio Automatic Gain Control (Compressor)
      this.compressorNode = this.ctx.createDynamicsCompressor();
      this.compressorNode.threshold.setValueAtTime(-24, this.ctx.currentTime);
      this.compressorNode.knee.setValueAtTime(6, this.ctx.currentTime);
      this.compressorNode.ratio.setValueAtTime(10, this.ctx.currentTime);
      this.compressorNode.attack.setValueAtTime(0.003, this.ctx.currentTime);
      this.compressorNode.release.setValueAtTime(0.25, this.ctx.currentTime);

      // Master Volume Gain
      this.gainNode = this.ctx.createGain();
      this.gainNode.gain.value = this.volume;

      // Visualizer Analyser Node
      this.analyserNode = this.ctx.createAnalyser();
      this.analyserNode.fftSize = 256;
      this.analyserNode.smoothingTimeConstant = 0.8;

      // Loopback Gain Node (for hearing yourself during mic-test mode)
      this.loopbackGain = this.ctx.createGain();
      this.loopbackGain.gain.value = this.loopbackEnabled ? 1.0 : 0.0;
      this.loopbackGain.connect(this.ctx.destination);

      // Destination for processed MediaStream
      this.outputDestination = this.ctx.createMediaStreamDestination();

      this.updateDSPRouting();
    } catch (e) {
      console.warn('Error setting up DSP pipeline:', e);
    }
  }

  // Update routing based on voiceEffect
  updateDSPRouting() {
    if (!this.sourceNode) return;

    try {
      this.sourceNode.disconnect();
      this.filterHighpass.disconnect();
      this.filterLowpass.disconnect();
      this.distortionNode.disconnect();
      this.compressorNode.disconnect();
      this.gainNode.disconnect();
      this.analyserNode.disconnect();
    } catch (e) {}

    try {
      if (this.voiceEffect === 'clean') {
        this.sourceNode.connect(this.compressorNode);
        this.compressorNode.connect(this.gainNode);
      } else if (this.voiceEffect === 'deep') {
        this.filterHighpass.frequency.value = 180;
        this.filterLowpass.frequency.value = 1800;
        this.sourceNode.connect(this.filterHighpass);
        this.filterHighpass.connect(this.filterLowpass);
        this.filterLowpass.connect(this.distortionNode);
        this.distortionNode.connect(this.compressorNode);
        this.compressorNode.connect(this.gainNode);
      } else if (this.voiceEffect === 'robot') {
        this.filterHighpass.frequency.value = 400;
        this.filterLowpass.frequency.value = 2800;
        this.sourceNode.connect(this.filterHighpass);
        this.filterHighpass.connect(this.filterLowpass);
        this.filterLowpass.connect(this.distortionNode);
        this.distortionNode.connect(this.compressorNode);
        this.compressorNode.connect(this.gainNode);
      } else {
        this.filterHighpass.frequency.value = 380;
        this.filterLowpass.frequency.value = 3200;
        this.sourceNode.connect(this.filterHighpass);
        this.filterHighpass.connect(this.filterLowpass);
        this.filterLowpass.connect(this.distortionNode);
        this.distortionNode.connect(this.compressorNode);
        this.compressorNode.connect(this.gainNode);
      }

      this.gainNode.connect(this.analyserNode);
      this.gainNode.connect(this.outputDestination);
      this.gainNode.connect(this.loopbackGain);
    } catch (e) {
      console.warn('DSP Routing update:', e);
    }
  }

  makeDistortionCurve(amount = 20) {
    const k = typeof amount === 'number' ? amount : 20;
    const n_samples = 44100;
    const curve = new Float32Array(n_samples);
    const deg = Math.PI / 180;
    for (let i = 0; i < n_samples; ++i) {
      const x = (i * 2) / n_samples - 1;
      curve[i] = ((3 + k) * x * 20 * deg) / (Math.PI + k * Math.abs(x));
    }
    return curve;
  }

  setVolume(val) {
    this.volume = Math.max(0, Math.min(1, val));
    if (this.gainNode && this.ctx) {
      this.gainNode.gain.setValueAtTime(this.volume, this.ctx.currentTime);
    }
  }

  setVoiceEffect(effect) {
    this.voiceEffect = effect;
    this.updateDSPRouting();
  }

  toggleLoopback(enabled) {
    this.loopbackEnabled = enabled !== undefined ? enabled : !this.loopbackEnabled;
    if (this.loopbackGain && this.ctx) {
      this.loopbackGain.gain.setValueAtTime(this.loopbackEnabled ? 1.0 : 0.0, this.ctx.currentTime);
    }
    return this.loopbackEnabled;
  }

  // ==========================================
  // PROCEDURAL SOUND EFFECTS (Pure Web Audio)
  // ==========================================

  playMicClick() {
    if (!this.ctx) return;
    try {
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      const now = this.ctx.currentTime;

      osc.type = 'triangle';
      osc.frequency.setValueAtTime(1400, now);
      osc.frequency.exponentialRampToValueAtTime(300, now + 0.03);

      gain.gain.setValueAtTime(0.3 * this.volume, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.035);

      osc.connect(gain);
      gain.connect(this.ctx.destination);

      osc.start(now);
      osc.stop(now + 0.04);
    } catch (e) {}
  }

  playSquelch(type = 'start') {
    if (!this.ctx || !this.squelchEnabled) return;
    try {
      const dur = type === 'start' ? 0.07 : 0.12;
      const bufferSize = Math.floor(this.ctx.sampleRate * dur);
      const buffer = this.ctx.createBuffer(1, bufferSize, this.ctx.sampleRate);
      const output = buffer.getChannelData(0);

      for (let i = 0; i < bufferSize; i++) {
        output[i] = (Math.random() * 2 - 1) * 0.8;
      }

      const whiteNoise = this.ctx.createBufferSource();
      whiteNoise.buffer = buffer;

      const filter = this.ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.value = type === 'start' ? 2400 : 1800;
      filter.Q.value = 2.0;

      const gain = this.ctx.createGain();
      const now = this.ctx.currentTime;

      gain.gain.setValueAtTime(0.25 * this.volume, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + dur);

      whiteNoise.connect(filter);
      filter.connect(gain);
      gain.connect(this.ctx.destination);

      whiteNoise.start(now);
    } catch (e) {}
  }

  playRogerBeep(overrideStyle) {
    if (!this.ctx) return;
    const style = overrideStyle || this.rogerBeepStyle;
    if (style === 'off') return;

    try {
      const now = this.ctx.currentTime;

      if (style === 'nasa') {
        const osc = this.ctx.createOscillator();
        const gain = this.ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(2475, now);

        gain.gain.setValueAtTime(0.22 * this.volume, now);
        gain.gain.setValueAtTime(0.22 * this.volume, now + 0.18);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.22);

        osc.connect(gain);
        gain.connect(this.ctx.destination);
        osc.start(now);
        osc.stop(now + 0.23);
      } else if (style === 'chirp') {
        const osc = this.ctx.createOscillator();
        const gain = this.ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(1750, now);
        osc.frequency.setValueAtTime(2350, now + 0.05);

        gain.gain.setValueAtTime(0.25 * this.volume, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.1);

        osc.connect(gain);
        gain.connect(this.ctx.destination);
        osc.start(now);
        osc.stop(now + 0.11);
      } else if (style === 'standard') {
        const osc = this.ctx.createOscillator();
        const gain = this.ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(1000, now);

        gain.gain.setValueAtTime(0.25 * this.volume, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.08);

        osc.connect(gain);
        gain.connect(this.ctx.destination);
        osc.start(now);
        osc.stop(now + 0.09);
      } else {
        // Motorola Dual-Tone
        const osc1 = this.ctx.createOscillator();
        const osc2 = this.ctx.createOscillator();
        const gain1 = this.ctx.createGain();
        const gain2 = this.ctx.createGain();

        osc1.type = 'sine';
        osc1.frequency.setValueAtTime(960, now);
        gain1.gain.setValueAtTime(0.22 * this.volume, now);
        gain1.gain.setValueAtTime(0.001, now + 0.07);

        osc2.type = 'sine';
        osc2.frequency.setValueAtTime(1209, now + 0.07);
        gain2.gain.setValueAtTime(0.001, now);
        gain2.gain.setValueAtTime(0.22 * this.volume, now + 0.07);
        gain2.gain.exponentialRampToValueAtTime(0.001, now + 0.15);

        osc1.connect(gain1);
        osc2.connect(gain2);
        gain1.connect(this.ctx.destination);
        gain2.connect(this.ctx.destination);

        osc1.start(now);
        osc1.stop(now + 0.08);
        osc2.start(now + 0.07);
        osc2.stop(now + 0.16);
      }
    } catch (e) {}
  }

  playAlert(type = 'sos') {
    if (!this.ctx) return;
    try {
      const now = this.ctx.currentTime;
      if (type === 'sos') {
        const osc = this.ctx.createOscillator();
        const gain = this.ctx.createGain();
        osc.type = 'sawtooth';

        for (let i = 0; i < 4; i++) {
          osc.frequency.setValueAtTime(900, now + i * 0.25);
          osc.frequency.setValueAtTime(1300, now + i * 0.25 + 0.12);
        }

        gain.gain.setValueAtTime(0.25 * this.volume, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 1.1);

        const filter = this.ctx.createBiquadFilter();
        filter.frequency.value = 2200;

        osc.connect(filter);
        filter.connect(gain);
        gain.connect(this.ctx.destination);

        osc.start(now);
        osc.stop(now + 1.15);
      } else if (type === 'busy') {
        const osc = this.ctx.createOscillator();
        const gain = this.ctx.createGain();
        osc.type = 'square';
        osc.frequency.setValueAtTime(420, now);

        gain.gain.setValueAtTime(0.2 * this.volume, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.18);

        osc.connect(gain);
        gain.connect(this.ctx.destination);
        osc.start(now);
        osc.stop(now + 0.2);
      } else if (type === 'ping') {
        const osc = this.ctx.createOscillator();
        const gain = this.ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(1600, now);
        osc.frequency.exponentialRampToValueAtTime(800, now + 0.25);

        gain.gain.setValueAtTime(0.25 * this.volume, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.3);

        osc.connect(gain);
        gain.connect(this.ctx.destination);
        osc.start(now);
        osc.stop(now + 0.32);
      }
    } catch (e) {}
  }

  // ==========================================
  // PUSH-TO-TALK TRANSMISSION ENGINE
  // ==========================================

  async startTransmission() {
    await this.init();
    if (this.isRecording) return;

    if (!this.micStream) {
      await this.requestMic();
    }

    this.playMicClick();
    this.playSquelch('start');

    if (!this.ctx.audioWorklet || typeof AudioWorkletNode === 'undefined') {
      throw new Error('This browser does not support low-latency audio streaming.');
    }

    const streamToRecord = (this.outputDestination && this.voiceEffect !== 'clean') 
      ? this.outputDestination.stream 
      : this.micStream;

    if (!this.pcmWorkletModulePromise) {
      const workletSource = `
        class Pcm16CaptureProcessor extends AudioWorkletProcessor {
          constructor() {
            super();
            this.phase = 0;
            this.frame = new Int16Array(320);
            this.frameIndex = 0;
          }
          process(inputs, outputs) {
            const channels = inputs[0];
            const output = outputs[0];
            if (output && output[0]) output[0].fill(0);
            if (!channels || !channels.length) return true;
            const samples = channels[0];
            for (let index = 0; index < samples.length; index += 1) {
              let sample = 0;
              for (let channel = 0; channel < channels.length; channel += 1) {
                sample += channels[channel][index] || 0;
              }
              sample /= channels.length;
              this.phase += 16000;
              if (this.phase >= sampleRate) {
                this.phase -= sampleRate;
                const clipped = Math.max(-1, Math.min(1, sample));
                this.frame[this.frameIndex++] = clipped < 0 ? clipped * 32768 : clipped * 32767;
                if (this.frameIndex === this.frame.length) {
                  const frame = this.frame;
                  this.frame = new Int16Array(320);
                  this.frameIndex = 0;
                  this.port.postMessage(frame.buffer, [frame.buffer]);
                }
              }
            }
            return true;
          }
        }
        registerProcessor('pcm16-capture', Pcm16CaptureProcessor);
      `;
      const moduleUrl = URL.createObjectURL(new Blob([workletSource], { type: 'text/javascript' }));
      this.pcmWorkletModulePromise = this.ctx.audioWorklet.addModule(moduleUrl)
        .finally(() => URL.revokeObjectURL(moduleUrl));
    }
    await this.pcmWorkletModulePromise;

    this.pcmSourceNode = this.ctx.createMediaStreamSource(streamToRecord);
    this.pcmWorkletNode = new AudioWorkletNode(this.ctx, 'pcm16-capture', {
      numberOfInputs: 1,
      numberOfOutputs: 1,
      outputChannelCount: [1]
    });
    this.pcmMuteNode = this.ctx.createGain();
    this.pcmMuteNode.gain.value = 0;
    this.pcmWorkletNode.port.onmessage = (event) => {
      if (this.isRecording && this.onPcmFrame) this.onPcmFrame(event.data);
    };
    this.pcmSourceNode.connect(this.pcmWorkletNode);
    this.pcmWorkletNode.connect(this.pcmMuteNode);
    this.pcmMuteNode.connect(this.ctx.destination);

    this.isRecording = true;
  }

  stopTransmission() {
    for (const node of [this.pcmSourceNode, this.pcmWorkletNode, this.pcmMuteNode]) {
      if (node) {
        try { node.disconnect(); } catch (e) {}
      }
    }
    this.pcmSourceNode = null;
    this.pcmWorkletNode = null;
    this.pcmMuteNode = null;

    if (this.isRecording) {
      this.playMicClick();
      this.playSquelch('tail');
      setTimeout(() => this.playRogerBeep(), 80);
    }
    this.isRecording = false;
  }

  playPcmFrame(frameData) {
    if (!frameData || !this.ctx) return;
    if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});

    const samples = frameData instanceof ArrayBuffer
      ? new Int16Array(frameData)
      : new Int16Array(frameData.buffer, frameData.byteOffset, Math.floor(frameData.byteLength / 2));
    if (!samples.length) return;

    const buffer = this.ctx.createBuffer(1, samples.length, 16000);
    const channel = buffer.getChannelData(0);
    for (let index = 0; index < samples.length; index += 1) {
      channel[index] = samples[index] / 32768;
    }

    let startAt = Math.max(this.ctx.currentTime + 0.04, this.nextPlaybackTime);
    if (startAt - this.ctx.currentTime > 0.5) startAt = this.ctx.currentTime + 0.08;
    const source = this.ctx.createBufferSource();
    const gain = this.ctx.createGain();
    source.buffer = buffer;
    gain.gain.value = this.volume;
    source.connect(gain);
    gain.connect(this.ctx.destination);
    source.start(startAt);
    this.nextPlaybackTime = startAt + buffer.duration;
  }

  stopPcmPlayback() {
    this.nextPlaybackTime = this.ctx ? this.ctx.currentTime : 0;
  }

  getByteFrequencyData() {
    if (!this.analyserNode) return null;
    const array = new Uint8Array(this.analyserNode.frequencyBinCount);
    this.analyserNode.getByteFrequencyData(array);
    return array;
  }

  getByteTimeDomainData() {
    if (!this.analyserNode) return null;
    const array = new Uint8Array(this.analyserNode.frequencyBinCount);
    this.analyserNode.getByteTimeDomainData(array);
    return array;
  }
}

window.WalkieAudioEngine = WalkieAudioEngine;
