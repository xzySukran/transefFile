// Cek codec audio di video MP4/MOV tanpa library: baca kotak (box) "moov" lalu "stsd" tiap track audio.
// Transfer file sudah utuh byte demi byte (lihat checksum.js), tetapi iPhone (Foto, Safari, File)
// tidak bisa memutar audio MP3, Opus, atau Vorbis di dalam MP4. Videonya tampil, suaranya hilang
// (ikon speaker di app Foto abu-abu). Contoh: ekspor CapCut Android (file "lv_0_….mp4") memakai
// audio MP3; unduhan YouTube/yt-dlp dan rekaman browser memakai Opus. Android memutarnya normal.

const VIDEO_EXT = /\.(mp4|m4v|mov|3gp)$/i;
const MAX_MOOV = 64 << 20; // moov lebih dari 64 MB tidak wajar: lewati saja

// Codec audio yang TIDAK bisa diputar iPhone di dalam MP4/MOV.
const IOS_UNSUPPORTED = { mp3: 'MP3', opus: 'Opus', vorbis: 'Vorbis' };

const fourcc = (v, at) => String.fromCharCode(v.getUint8(at), v.getUint8(at + 1), v.getUint8(at + 2), v.getUint8(at + 3));

// Ukuran kotak: 32-bit, atau 64-bit jika size == 1, atau "sampai akhir" jika size == 0.
function boxSize(v, at, end) {
  const size = v.getUint32(at);
  if (size === 1) return { size: Number(v.getBigUint64(at + 8)), header: 16 };
  if (size === 0) return { size: end - at, header: 8 };
  return { size, header: 8 };
}

// Cari kotak top-level "moov" langsung dari File (bisa di awal atau di akhir file).
async function readMoov(file) {
  let at = 0;
  while (at + 8 <= file.size) {
    const v = new DataView(await file.slice(at, at + 16).arrayBuffer());
    if (v.byteLength < 8) return null;
    const type = fourcc(v, 4);
    const size = v.getUint32(0) === 1 ? Number(v.getBigUint64(8)) : v.getUint32(0) || file.size - at;
    if (size < 8) return null;
    if (type === 'moov') {
      if (size > MAX_MOOV) return null;
      return new DataView(await file.slice(at, at + size).arrayBuffer());
    }
    at += size;
  }
  return null;
}

function* children(v, start, end) {
  let at = start;
  while (at + 8 <= end) {
    const { size, header } = boxSize(v, at, end);
    if (size < header || at + size > end) return;
    yield { type: fourcc(v, at + 4), start: at + header, end: at + size };
    at += size;
  }
}
const child = (v, box, type) => [...children(v, box.start, box.end)].find(b => b.type === type);

// Panjang deskriptor MPEG-4: 1–4 byte, bit tertinggi = masih ada lanjutan.
function descLen(v, at) {
  let len = 0, i = 0, b;
  do { b = v.getUint8(at + i++); len = (len << 7) | (b & 0x7f); } while (b & 0x80 && i < 4);
  return { len, next: at + i };
}

// "mp4a" bisa berisi AAC, MP3, atau Vorbis: lihat objectTypeIndication di kotak esds.
function mp4aCodec(v, entry) {
  for (let at = entry.start; at + 4 < entry.end; at++) {
    if (fourcc(v, at) !== 'esds') continue;
    let p = at + 4 + 4; // lewati tipe "esds" + version/flags
    if (v.getUint8(p) !== 0x03) return 'mp4a';
    p = descLen(v, p + 1).next;
    const flags = v.getUint8(p + 2);
    p += 3;
    if (flags & 0x80) p += 2;
    if (flags & 0x40) p += 1 + v.getUint8(p);
    if (flags & 0x20) p += 2;
    if (v.getUint8(p) !== 0x04) return 'mp4a';
    const oti = v.getUint8(descLen(v, p + 1).next);
    if (oti === 0x40 || (oti >= 0x66 && oti <= 0x68)) return 'aac';
    if (oti === 0x69 || oti === 0x6b) return 'mp3';
    if (oti === 0xdd) return 'vorbis';
    if (oti === 0xad) return 'opus';
    return `mp4a/0x${oti.toString(16)}`;
  }
  return 'mp4a';
}

// Daftar codec audio di file, mis. ['aac'] atau ['opus']. [] = tanpa audio. null = bukan MP4/tidak terbaca.
export async function audioCodecs(file) {
  try {
    const v = await readMoov(file);
    if (!v) return null;
    const moov = { start: 8, end: v.byteLength };
    const codecs = [];
    for (const trak of children(v, moov.start, moov.end)) {
      if (trak.type !== 'trak') continue;
      const mdia = child(v, trak, 'mdia');
      const hdlr = mdia && child(v, mdia, 'hdlr');
      if (!hdlr || fourcc(v, hdlr.start + 8) !== 'soun') continue;
      const stsd = child(v, child(v, child(v, mdia, 'minf') ?? {}, 'stbl') ?? {}, 'stsd');
      if (!stsd) continue;
      const [entry] = children(v, stsd.start + 8, stsd.end); // lewati version/flags + entry_count
      if (!entry) continue;
      const type = entry.type.trim().toLowerCase();
      codecs.push(type === 'mp4a' ? mp4aCodec(v, entry) : type === '.mp3' ? 'mp3' : type);
    }
    return codecs;
  } catch {
    return null;
  }
}

// Pesan peringatan bila audio video ini tidak akan terdengar di iPhone; null bila aman/tidak diketahui.
export async function iosAudioWarning(file, name = file.name) {
  if (!VIDEO_EXT.test(name)) return null;
  const codecs = await audioCodecs(file);
  const bad = codecs?.map(c => IOS_UNSUPPORTED[c]).find(Boolean);
  if (!bad) return null;
  return `${name}: audio ${bad} di dalam video tidak didukung iPhone (video tampil tanpa suara). Ubah audionya ke AAC dulu.`;
}
