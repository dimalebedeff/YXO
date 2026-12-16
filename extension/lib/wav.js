const CHANNELS = 2;

/** Два канала float -> чередующийся PCM 24 бит little-endian, всё за пределами [-1, 1] срезается. */
export function encodePcm24(left, right) {
  const out = new Uint8Array(left.length * CHANNELS * 3);
  let o = 0;
  const put = (x) => {
    const v = Math.max(-0x800000, Math.min(0x7fffff, Math.round(x * 0x800000)));
    out[o++] = v & 0xff;
    out[o++] = (v >> 8) & 0xff;
    out[o++] = (v >> 16) & 0xff;
  };
  for (let i = 0; i < left.length; i++) {
    put(left[i]);
    put(right[i]);
  }
  return out;
}

export function wavHeader(dataBytes, sampleRate) {
  const view = new DataView(new ArrayBuffer(44));
  const ascii = (at, s) => [...s].forEach((c, i) => view.setUint8(at + i, c.charCodeAt(0)));
  const bits = 24;
  const frame = (CHANNELS * bits) / 8;
  ascii(0, 'RIFF');
  view.setUint32(4, 36 + dataBytes, true);
  ascii(8, 'WAVEfmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, CHANNELS, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * frame, true);
  view.setUint16(32, frame, true);
  view.setUint16(34, bits, true);
  ascii(36, 'data');
  view.setUint32(40, dataBytes, true);
  return view.buffer;
}
