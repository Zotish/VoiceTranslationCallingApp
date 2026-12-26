export function createCaptionCapture(stream, onFrame) {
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
    processor.port.onmessage = ({ data }) => {
      if (track.enabled && !closed) onFrame(data);
    };
    source.connect(processor);
    // The worklet emits silence to keep the graph active without monitoring the mic.
    processor.connect(context.destination);
    return context.sampleRate;
  })();
  return {
    ready,
    close() {
      if (closed) return;
      closed = true;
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
