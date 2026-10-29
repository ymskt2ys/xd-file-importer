// ZIP リーダー (必要なエントリだけを Blob.slice で読む)
// .xd は数百 MB になるので、ファイル全体をメモリに載せない。
(function (g) {
  async function bytes(blob, start, end) {
    return new Uint8Array(await blob.slice(start, end).arrayBuffer());
  }

  async function open(blob) {
    const size = blob.size;
    const tailLen = Math.min(size, 65557 + 20);
    const tail = await bytes(blob, size - tailLen, size);
    const dv = new DataView(tail.buffer);

    let eocd = -1;
    for (let i = tail.length - 22; i >= 0; i--) {
      if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
    }
    if (eocd < 0) throw new Error('ZIP 形式ではありません (.xd ではない可能性)');

    let count = dv.getUint16(eocd + 10, true);
    let cdSize = dv.getUint32(eocd + 12, true);
    let cdOff = dv.getUint32(eocd + 16, true);

    // ZIP64
    if (cdOff === 0xffffffff || count === 0xffff || cdSize === 0xffffffff) {
      const loc = eocd - 20;
      if (loc >= 0 && dv.getUint32(loc, true) === 0x07064b50) {
        const z64 = Number(dv.getBigUint64(loc + 8, true));
        const zb = await bytes(blob, z64, z64 + 56);
        const zv = new DataView(zb.buffer);
        count = Number(zv.getBigUint64(32, true));
        cdSize = Number(zv.getBigUint64(40, true));
        cdOff = Number(zv.getBigUint64(48, true));
      }
    }

    const cd = await bytes(blob, cdOff, cdOff + cdSize);
    const cv = new DataView(cd.buffer);
    const dec = new TextDecoder();
    const entries = new Map();
    let p = 0;
    for (let i = 0; i < count && p + 46 <= cd.length; i++) {
      if (cv.getUint32(p, true) !== 0x02014b50) break;
      const method = cv.getUint16(p + 10, true);
      let csize = cv.getUint32(p + 20, true);
      let usize = cv.getUint32(p + 24, true);
      const nlen = cv.getUint16(p + 28, true);
      const elen = cv.getUint16(p + 30, true);
      const clen = cv.getUint16(p + 32, true);
      let off = cv.getUint32(p + 42, true);
      const name = dec.decode(cd.subarray(p + 46, p + 46 + nlen));

      if (csize === 0xffffffff || usize === 0xffffffff || off === 0xffffffff) {
        let q = p + 46 + nlen;
        const qe = q + elen;
        while (q + 4 <= qe) {
          const id = cv.getUint16(q, true);
          const sz = cv.getUint16(q + 2, true);
          if (id === 1) {
            let r = q + 4;
            if (usize === 0xffffffff) { usize = Number(cv.getBigUint64(r, true)); r += 8; }
            if (csize === 0xffffffff) { csize = Number(cv.getBigUint64(r, true)); r += 8; }
            if (off === 0xffffffff) { off = Number(cv.getBigUint64(r, true)); r += 8; }
          }
          q += 4 + sz;
        }
      }
      entries.set(name, { method, csize, usize, off });
      p += 46 + nlen + elen + clen;
    }

    async function read(name) {
      const e = entries.get(name);
      if (!e) throw new Error('ZIP 内に見つかりません: ' + name);
      const h = await bytes(blob, e.off, e.off + 30);
      const hv = new DataView(h.buffer);
      const start = e.off + 30 + hv.getUint16(26, true) + hv.getUint16(28, true);
      const part = blob.slice(start, start + e.csize);
      if (e.method === 0) return new Uint8Array(await part.arrayBuffer());
      if (e.method === 8) {
        const stream = part.stream().pipeThrough(new DecompressionStream('deflate-raw'));
        return new Uint8Array(await new Response(stream).arrayBuffer());
      }
      throw new Error('未対応の圧縮形式 (' + e.method + '): ' + name);
    }

    return {
      entries,
      has: (name) => entries.has(name),
      read,
      readText: async (name) => dec.decode(await read(name)),
      readJSON: async (name) => JSON.parse(dec.decode(await read(name))),
    };
  }

  g.XDZip = { open };
})(globalThis);
