export interface ActiveRecording {
  stop: () => Promise<Float32Array>;
  cancel: () => void;
  getLevel: () => number;
}

function pickMimeType(): string | undefined {
  if (typeof MediaRecorder === "undefined") return undefined;
  const candidates = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg;codecs=opus"];
  return candidates.find((type) => MediaRecorder.isTypeSupported(type));
}

function microphoneError(error: unknown): Error {
  const name = error instanceof DOMException ? error.name : "";
  if (name === "NotAllowedError" || name === "SecurityError") {
    return new Error("Microphone permission was denied. Allow microphone access and try again.");
  }
  if (name === "NotFoundError") return new Error("No microphone was found on this device.");
  if (name === "NotReadableError") return new Error("The microphone is busy or unavailable.");
  return new Error("Could not access the microphone on this device.");
}

/** Downsamples any recorded audio blob to 16 kHz mono Float32 samples for Whisper. */
export async function blobTo16kMono(blob: Blob): Promise<Float32Array> {
  const arrayBuffer = await blob.arrayBuffer();
  const decodeContext = new AudioContext();
  let decoded: AudioBuffer;
  try {
    decoded = await decodeContext.decodeAudioData(arrayBuffer);
  } finally {
    await decodeContext.close().catch(() => undefined);
  }

  const frames = decoded.length;
  const mono = new Float32Array(frames);
  for (let channel = 0; channel < decoded.numberOfChannels; channel += 1) {
    const data = decoded.getChannelData(channel);
    for (let i = 0; i < frames; i += 1) mono[i] += data[i] / decoded.numberOfChannels;
  }

  const targetRate = 16000;
  const targetFrames = Math.max(1, Math.ceil((frames / decoded.sampleRate) * targetRate));
  const offline = new OfflineAudioContext(1, targetFrames, targetRate);
  const buffer = offline.createBuffer(1, frames, decoded.sampleRate);
  buffer.copyToChannel(mono, 0);
  const source = offline.createBufferSource();
  source.buffer = buffer;
  source.connect(offline.destination);
  source.start(0);
  const rendered = await offline.startRendering();
  return new Float32Array(rendered.getChannelData(0));
}

export async function startRecording(): Promise<ActiveRecording> {
  if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
    throw new Error("Microphone recording isn't available in this environment.");
  }

  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    });
  } catch (error) {
    throw microphoneError(error);
  }

  const mimeType = pickMimeType();
  const recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
  const chunks: Blob[] = [];
  recorder.ondataavailable = (event) => {
    if (event.data.size > 0) chunks.push(event.data);
  };

  // Audio meter for the live waveform while recording.
  const audioContext = new AudioContext();
  const analyser = audioContext.createAnalyser();
  analyser.fftSize = 256;
  analyser.smoothingTimeConstant = 0.7;
  audioContext.createMediaStreamSource(stream).connect(analyser);
  const bins = new Uint8Array(analyser.frequencyBinCount);
  let level = 0;
  const levelTimer = window.setInterval(() => {
    analyser.getByteFrequencyData(bins);
    let sum = 0;
    for (const value of bins) sum += value;
    const average = sum / Math.max(1, bins.length) / 160;
    level = Math.min(1, Math.max(0, average));
  }, 66);

  const cleanup = async () => {
    window.clearInterval(levelTimer);
    stream.getTracks().forEach((track) => track.stop());
    await audioContext.close().catch(() => undefined);
  };

  recorder.start(250);

  return {
    getLevel: () => level,
    cancel: () => {
      try {
        if (recorder.state !== "inactive") recorder.stop();
      } catch {
        // The recorder may already have stopped.
      }
      void cleanup();
    },
    stop: () =>
      new Promise<Float32Array>((resolve, reject) => {
        const fail = (error: Error) => {
          void cleanup();
          reject(error);
        };
        recorder.onerror = () => fail(new Error("The recording failed. Please try again."));
        recorder.onstop = async () => {
          try {
            const blob = new Blob(chunks, { type: recorder.mimeType || mimeType || "audio/webm" });
            await cleanup();
            if (blob.size < 800) {
              reject(new Error("That recording was too short — hold the mic a little longer."));
              return;
            }
            resolve(await blobTo16kMono(blob));
          } catch (error) {
            reject(error instanceof Error ? error : new Error("Could not process that recording."));
          }
        };
        try {
          if (recorder.state === "inactive") fail(new Error("The recorder stopped unexpectedly."));
          else recorder.stop();
        } catch {
          fail(new Error("The recorder stopped unexpectedly."));
        }
      }),
  };
}
