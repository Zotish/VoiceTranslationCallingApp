const path = require('node:path');
const { createHash } = require('node:crypto');
const { readFileSync } = require('node:fs');

const model = file => path.resolve(__dirname, '../models-bn', file);
const vocab = file => path.resolve(__dirname, '../../android/src/main/assets/speech', file);

function loadDecoder() {
  const { OnlineRecognizer } = require('sherpa-onnx-node');
  const hashes = {
    'encoder.int8.onnx': '8457d3a60b2baf0cf98079f3480ef7f192f62b0f7c6312dd181f9cf36869449a',
    'decoder.onnx': 'fc03e8ca154593b95748198a56de115d4e6048d97c41692f93dfefb05f3693b4',
    'joiner.int8.onnx': '2b2a22fbe5b79b0c900541f10cff1ac5518bd210e4c127cd647a31d8b286e25d',
    'tokens.txt': '6f3a4d64d7da07e7dd7f3fd679e07607be3ec149d1b807726dbb8bbcc80a9fe1'
  };
  for (const [file, digest] of Object.entries(hashes)) {
    if (createHash('sha256').update(readFileSync(model(file))).digest('hex') !== digest) {
      throw new Error('Invalid ASR model');
    }
  }
  const recognizer = new OnlineRecognizer({
    featConfig: { sampleRate: 16000, featureDim: 80 },
    modelConfig: {
      transducer: {
        encoder: model('encoder.int8.onnx'), decoder: model('decoder.onnx'), joiner: model('joiner.int8.onnx')
      },
      tokens: model('tokens.txt'), numThreads: 1, provider: 'cpu', modelType: 'zipformer2',
      modelingUnit: 'bpe', bpeVocab: vocab('bn.vocab')
    },
    decodingMethod: 'modified_beam_search', maxActivePaths: 12,
    enableEndpoint: false, hotwordsFile: vocab('domain.txt'), hotwordsScore: 2.2
  });
  return () => {
    const stream = recognizer.createStream();
    function push(samples) {
      stream.acceptWaveform({ samples, sampleRate: 16000 });
      while (recognizer.isReady(stream)) recognizer.decode(stream);
    }
    return (pcm, final) => {
      const samples = new Float32Array(pcm.length / 2);
      for (let i = 0; i < samples.length; i++) samples[i] = pcm.readInt16LE(i * 2) / 32768;
      if (samples.length) push(samples);
      if (!final) return;
      stream.acceptWaveform({ samples: new Float32Array(16640), sampleRate: 16000 });
      stream.inputFinished();
      while (recognizer.isReady(stream)) recognizer.decode(stream);
      return recognizer.getResult(stream).text.trim();
    };
  };
}

module.exports = { loadDecoder };

// One isolated native model, never on the signaling event loop. Only the
// server parent can supply frames. No transcript or audio is written to disk.
if (require.main === module) {
  const createStream = loadDecoder();
  const streams = new Map();
  createStream()(Buffer.alloc(16000), true);
  let completed = 0;
  function drop(id) {
    if (!streams.delete(id)) return;
    // Native stream memory is invisible to the V8 heap limit. Reclaim unused
    // handles in this isolated child, not in the Socket.IO process.
    if (++completed % 4 === 0) global.gc?.();
  }
  process.on('disconnect', () => process.exit(0));
  process.on('message', ({ id, type, pcm }) => {
    if (type === 'drop') return drop(id);
    try {
      if (!streams.has(id)) streams.set(id, createStream());
      const text = streams.get(id)(pcm, type === 'end');
      if (type === 'end') drop(id);
      process.send({ type, id, text });
      if (process.memoryUsage.rss() > 265 * 1024 * 1024) process.exit(1);
    } catch {
      drop(id);
      process.send({ type: 'failed', id });
    }
  });
  process.send({ type: 'ready' });
}
