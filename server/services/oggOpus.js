// Ogg uses an unreflected CRC with an initial value of zero (RFC 3533).
const table = Uint32Array.from({ length: 256 }, (_, n) => {
  let word = n << 24;
  for (let bit = 0; bit < 8; bit++) {
    word = (word << 1) ^ (word < 0 ? 0x04c11db7 : 0);
  }
  return word;
});

function page(packets, sequence, flags, samples) {
  const segments = [];
  for (const packet of packets) {
    let size = packet.length;
    while (size >= 255) {
      segments.push(255);
      size -= 255;
    }
    segments.push(size);
  }
  const header = Buffer.alloc(27 + segments.length);
  header.write('OggS');
  header[5] = flags;
  header.writeUInt32LE(samples, 6);
  header.writeUInt32LE(1, 14);
  header.writeUInt32LE(sequence, 18);
  header[26] = segments.length;
  header.set(segments, 27);
  const data = Buffer.concat([header, ...packets]);
  let crc = 0;
  for (const byte of data) crc = (crc << 8) ^ table[(crc >>> 24) ^ byte];
  data.writeUInt32LE(crc >>> 0, 22);
  return data;
}

const head = Buffer.alloc(19);
head.write('OpusHead');
head[8] = head[9] = 1; // version 1, mono
head.writeUInt32LE(16000, 12);
const tags = Buffer.alloc(16);
tags.write('OpusTags');
const headers = [page([head], 0, 2, 0), page([tags], 1, 0, 0)];

// Signaling has already decoded and verified each 40 ms Opus packet.
// Ogg Opus counts granules at 48 kHz regardless of the input sample rate.
function oggOpus(packets) {
  const pages = [...headers];
  for (let i = 0; i < packets.length; i += 32) {
    const end = Math.min(i + 32, packets.length);
    pages.push(page(packets.slice(i, end), pages.length, end === packets.length ? 4 : 0, end * 1920));
  }
  return Buffer.concat(pages);
}

module.exports = { oggOpus };
