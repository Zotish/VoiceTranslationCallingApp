// Keep the start of soft words and enough trailing silence for the server to finalize.
export function gateSilence(send) {
  const lead = [];
  let tail = 0;
  return data => {
    const audio = new Int16Array(data);
    let energy = 0;
    for (const sample of audio) energy += sample * sample;
    if (energy > audio.length * 100 ** 2) {
      for (const part of lead) send(part);
      lead.length = 0;
      tail = 22;
    } else if (tail > 0) {
      tail--;
    } else {
      lead.push(data);
      if (lead.length > 5) lead.shift();
      return;
    }
    send(data);
  };
}

// Send one small Socket.IO text packet per 40 ms instead of a header and a PCM attachment.
export function speechEncoder(send) {
  let encoder;
  let timestamp = 0;
  let closed = false;
  const pending = [];
  function usePcm() {
    if (encoder && encoder.state !== 'closed') encoder.close();
    encoder = null;
    for (const frame of pending.splice(0)) {
      if (!closed) send(frame);
    }
  }
  if (window.AudioEncoder && window.AudioData) {
    try {
      encoder = new window.AudioEncoder({
        output(packet) {
          if (!encoder || closed) return;
          if (packet.duration !== 40000 || packet.byteLength > 1275) return usePcm();
          const data = new Uint8Array(packet.byteLength);
          packet.copyTo(data);
          pending.shift();
          send(btoa(String.fromCharCode(...data)), true);
        },
        error: usePcm
      });
      encoder.configure({
        codec: 'opus', sampleRate: 16000, numberOfChannels: 1, bitrate: 32000,
        opus: { format: 'opus', frameDuration: 40000 }
      });
    } catch {
      usePcm();
    }
  }
  return {
    write(frame) {
      if (closed) return;
      if (!encoder) return send(frame);
      pending.push(frame);
      if (pending.length > 10 || frame.byteLength !== 1280) return usePcm();
      let audio;
      try {
        audio = new window.AudioData({
          format: 's16', sampleRate: 16000, numberOfFrames: 640,
          numberOfChannels: 1, timestamp, data: frame
        });
        encoder.encode(audio);
        timestamp += 40000;
      } catch {
        usePcm();
      } finally {
        audio?.close();
      }
    },
    usePcm,
    close() { closed = true; usePcm(); }
  };
}

export function createCaptionCapture(stream, onFrame, { continuous = false } = {}) {
  const Audio = window.AudioContext || window.webkitAudioContext;
  if (!Audio) throw new Error('This browser cannot share live captions.');
  const track = stream?.getAudioTracks()[0];
  if (!track || track.readyState !== 'live') throw new Error('Your microphone is unavailable.');
  let context;
  try {
    context = new Audio({ sampleRate: 16000 });
  } catch {
    context = new Audio();
  }
  let closed = false;
  let source;
  let processor;
  let codec;
  let deadline;
  const ready = (async () => {
    if (!context.audioWorklet) throw new Error('This browser cannot share live captions.');
    try {
      await Promise.race([
        Promise.all([context.resume(), context.audioWorklet.addModule(import.meta.env.BASE_URL + 'caption-worklet.js')]),
        new Promise((resolve, reject) => {
          deadline = window.setTimeout(() => reject(new Error('Could not start captions. Try again.')), 5000);
        })
      ]);
    } finally {
      window.clearTimeout(deadline);
    }
    if (closed) throw new Error('Captions were stopped.');
    source = context.createMediaStreamSource(stream);
    processor = new AudioWorkletNode(context, 'caption-processor', {
      channelCount: 1,
      channelCountMode: 'explicit'
    });
    const forward = gateSilence(data => {
      if (codec) codec.write(data);
      else onFrame(data);
    });
    processor.port.onmessage = ({ data }) => {
      if (!track.enabled || closed) return;
      if (continuous) onFrame(data);
      else forward(data);
    };
    source.connect(processor);
    // The worklet emits silence to keep the graph active without monitoring the mic.
    processor.connect(context.destination);
    return context.sampleRate;
  })();
  return {
    ready,
    enableOpus() { if (!closed && !codec) codec = speechEncoder(onFrame); },
    usePcm() { codec?.usePcm(); },
    close() {
      if (closed) return;
      closed = true;
      codec?.close();
      source?.disconnect();
      if (processor) {
        processor.port.onmessage = null;
        processor.port.close();
        processor.disconnect();
      }
      context.close().catch(() => {});
    }
  };
}
