// Parse only the disposable, one-utterance-per-file instrumentation run.
// Android's am command can exit zero after a timeout or a crashed test.
import { checkBanglaPhrase } from '../../client/src/services/checkBangla.js';
import { createInterface } from 'node:readline';

const samples = new Map();
let current, count, completed, isolated;
for await (const line of createInterface({ input: process.stdin })) {
  if (/Failed:|INSTRUMENTATION_(ABORTED|FAILED)|shortMsg=/.test(line)) throw Error('Device run failed.');
  const final = line.match(/(\S+\.pcm) final after (\d+) ms: (.+)/);
  if (final) {
    const [, name, ms, text] = final;
    if (samples.has(name)) throw Error('Unexpected split: ' + name);
    current = { name, finalMs: Number(ms), text };
    samples.set(name, current);
  }
  const translation = line.match(/Translation at (\d+) ms: (.+)/);
  if (translation && current) {
    current.translatedMs = Number(translation[1]);
    current.action = checkBanglaPhrase(current.text, translation[2]);
    delete current.text;
  }
  const audio = line.match(/Offline first nonzero audio: (-?\d+) ms/);
  if (audio && current) {
    current.audioMs = Number(audio[1]);
    if (!current.action || current.audioMs < current.translatedMs || current.translatedMs < current.finalMs)
      throw Error('Missing or invalid timestamps: ' + current.name);
    current = null;
  }
  const inputs = line.match(/Input files: (\d+)/);
  if (inputs) count = Number(inputs[1]);
  if (line.includes('Session isolation passed')) isolated = true;
  if (/^Complete\s*$/.test(line.trim())) completed = true;
}
if (!completed || !isolated || !count || count !== samples.size ||
    [...samples.values()].some(row => row.audioMs == null)) throw Error('Incomplete audio run.');
const rows = [...samples.values()];
console.table(rows);
function summarize(label, selected) {
  const values = selected.map(row => row.audioMs).sort((a, b) => a - b);
  if (!values.length) return;
  const mid = (values.length - 1) / 2;
  console.log(label, { n: values.length, min: values[0],
    median: (values[Math.floor(mid)] + values[Math.ceil(mid)]) / 2,
    p95: values[Math.ceil(values.length * .95) - 1], max: values.at(-1) });
}
summarize('Local synthesis ms, unfiltered', rows);
summarize('Eligible for automatic delivery, not a correctness score', rows.filter(r => r.action === 'send'));
