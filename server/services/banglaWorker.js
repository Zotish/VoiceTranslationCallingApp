const { fork } = require('node:child_process');

// Limited to two phrases in flight on the single free instance. Congestion
// or native failures leave regular calls and the existing cloud path intact.
function createBanglaWorker() {
  const streams = new Map();
  let child, ready = false, serial = 0, retryAt = 0, stopped = false;

  function start() {
    if (child || stopped || Date.now() < retryAt) return;
    const proc = fork(require.resolve('./banglaDecoder'), [], {
      stdio: ['ignore', 'ignore', 'ignore', 'ipc'], serialization: 'advanced',
      env: { PATH: process.env.PATH, OMP_NUM_THREADS: '1' },
      execArgv: ['--expose-gc', '--max-old-space-size=64']
    });
    child = proc;
    const timer = setTimeout(() => proc.kill('SIGKILL'), 45000);
    timer.unref();
    function lost() {
      clearTimeout(timer);
      if (child !== proc) return;
      if (proc.exitCode == null) proc.kill('SIGKILL');
      ready = false;
      child = null;
      retryAt = Date.now() + 60000;
      for (const stream of streams.values()) stream.done(null);
      if (!stopped) console.warn('Bengali speech worker unavailable; using cloud recognition');
    }
    proc.once('error', lost);
    proc.once('exit', lost);
    proc.on('message', ({ type, id, text }) => {
      if (child !== proc) return;
      if (type === 'ready') {
        clearTimeout(timer);
        ready = true;
        console.info('Bengali speech worker ready');
        return;
      }
      const stream = streams.get(id);
      if (!stream) return;
      if (type === 'more') stream.backlog--;
      else stream.done(text || null);
    });
  }

  function create() {
    if (!child) start();
    if (!ready || !child.connected || streams.size >= 2) return null;
    const id = ++serial;
    const proc = child;
    const batch = [];
    let bytes = 0, timeout, resolve;
    const result = new Promise(done => { resolve = done; });
    function post(type, pcm) {
      if (!proc.connected) return stream.done(null);
      try {
        proc.send({ id, type, pcm }, error => { if (error) stream.done(null); });
      } catch {
        stream.done(null);
      }
    }
    function send(type) {
      stream.backlog++;
      post(type, Buffer.concat(batch, bytes));
      batch.length = bytes = 0;
    }
    const stream = {
      backlog: 0,
      done(text) {
        if (!streams.delete(id)) return;
        clearTimeout(timeout);
        batch.length = 0;
        resolve(text);
      },
      write(frame) {
        if (!streams.has(id)) return;
        batch.push(frame);
        bytes += frame.length;
        if (bytes >= 10240) send('more');
        if (this.backlog > 6) this.close();
      },
      finish() {
        if (streams.has(id)) {
          send('end');
          timeout = setTimeout(() => this.close(), 1750);
        }
        return result;
      },
      close() {
        if (!streams.has(id)) return;
        this.done(null);
        if (proc.connected) post('drop');
      }
    };
    streams.set(id, stream);
    return stream;
  }
  return {
    start, create, get ready() { return ready; },
    stop() {
      stopped = true;
      ready = false;
      for (const stream of streams.values()) stream.done(null);
      child?.kill();
    }
  };
}
module.exports = { createBanglaWorker };
