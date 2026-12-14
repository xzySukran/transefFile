// Transfer file lewat WebRTC DataChannel. Sinyal (offer/answer/ice) lewat signaling.js.
// Satu transfer = satu koneksi yang membawa satu atau beberapa file berurutan.
// Setiap transfer adalah objek biasa; onChange(t) dipanggil tiap kali isinya berubah.

import { rtcConfig } from './ice-servers.js';
import { mimeOf } from './mime.js';
import { crc32 } from './checksum.js';

// grace: waktu menunggu koneksi pulih (termasuk ICE restart) sebelum dinyatakan gagal.
const TIMEOUT = { answer: 60_000, connect: 30_000, grace: 15_000 };
const HIGH_WATER = 4 << 20; // antrean kirim maks 4 MB: cukup untuk jalur relay yang lambat
const FINAL = new Set(['done', 'rejected', 'failed', 'noanswer', 'corrupt']);
export const isFinal = t => FINAL.has(t.status);

// Jalur yang terpakai: jaringan lokal, langsung lewat internet, atau lewat relay TURN.
async function routeOf(pc) {
  const stats = await pc.getStats();
  const all = [...stats.values()];
  const transport = all.find(r => r.type === 'transport' && r.selectedCandidatePairId);
  // Firefox tidak punya statistik "transport"; ia menandai pasangan terpilih dengan "selected".
  const pair = transport ? stats.get(transport.selectedCandidatePairId)
    : all.find(r => r.type === 'candidate-pair' && r.selected);
  if (!pair) return '';
  const types = [stats.get(pair.localCandidateId)?.candidateType, stats.get(pair.remoteCandidateId)?.candidateType];
  if (types.includes('relay')) return 'Lewat relay TURN (terenkripsi)';
  return types.every(type => type === 'host') ? 'Jaringan lokal' : 'Langsung lewat internet (P2P)';
}

const label = files => files.length === 1 ? files[0].name : `${files.length} file`;

export function createTransfers({ signal, onChange, onOffer }) {
  const transfers = new Map();
  // Trickle ICE: kandidat koneksi dikirim satu per satu begitu ditemukan, jadi kedua sisi
  // tidak perlu menunggu pengumpulan selesai. Kandidat yang datang sebelum SDP lawan
  // dipasang (atau sebelum penerima menekan Terima) disimpan dulu di sini.
  const early = new Map();

  const update = (t, patch) => { Object.assign(t, patch); onChange(t); };
  const finish = (t, status) => {
    if (isFinal(t)) return;
    clearTimeout(t.timer);
    clearTimeout(t.grace);
    if (status !== 'done') t.pc?.close();
    update(t, { status });
  };
  const deadline = (t, ms, status) => {
    clearTimeout(t.timer);
    t.timer = setTimeout(() => finish(t, status), ms);
  };

  async function addIce(id, candidate) {
    const pc = transfers.get(id)?.pc;
    if (pc?.remoteDescription) return pc.addIceCandidate(candidate).catch(() => {});
    if (!early.has(id)) early.set(id, []);
    if (early.get(id).length < 50) early.get(id).push(candidate);
  }
  async function setRemote(t, description) {
    await t.pc.setRemoteDescription(description);
    for (const candidate of early.get(t.id) ?? []) await t.pc.addIceCandidate(candidate).catch(() => {});
    early.delete(t.id);
  }

  async function open(t) {
    transfers.set(t.id, t);
    onChange(t);
    const pc = t.pc = new RTCPeerConnection({ ...await rtcConfig(), iceCandidatePoolSize: 4 });
    pc.onicecandidate = ({ candidate }) => candidate && signal(t.peer.id, 'ice', { id: t.id, candidate });
    pc.addEventListener('connectionstatechange', () => {
      clearTimeout(t.grace);
      if (isFinal(t) || !['disconnected', 'failed'].includes(pc.connectionState)) return;
      if (pc.connectionState === 'failed') restart(t).catch(() => {});
      t.grace = setTimeout(() => finish(t, 'failed'), TIMEOUT.grace);
    });
    return pc;
  }

  // Jaringan berganti (Wi-Fi ⇄ data seluler) atau jalur putus: cari jalur baru tanpa
  // memutus DataChannel. Hanya pengirim yang memulai, sekali per transfer.
  async function restart(t) {
    if (t.role !== 'send' || t.restarted || !t.pc.remoteDescription) return;
    t.restarted = true;
    t.pc.restartIce();
    await t.pc.setLocalDescription();
    signal(t.peer.id, 'restart', { id: t.id, sdp: t.pc.localDescription.sdp });
  }

  async function send(peer, files) {
    const list = files.map(({ name, size, type }) => ({ name, size, type: mimeOf(name, type) }));
    const t = { id: crypto.randomUUID(), role: 'send', peer, files: list, name: label(list), status: 'preparing', progress: 0 };
    const pc = await open(t);
    const dc = pc.createDataChannel('file');
    dc.onopen = async () => {
      clearTimeout(t.timer);
      update(t, { status: 'sending', route: await routeOf(pc) });
      pump(t, dc, files);
    };
    dc.onmessage = ({ data }) => {
      if (data === 'corrupt') return finish(t, 'corrupt'); // penerima menolak: checksum tidak cocok
      if (data !== 'ack') return;
      finish(t, 'done');
      pc.close();
    };
    dc.onclose = () => finish(t, 'failed');
    await pc.setLocalDescription();
    signal(peer.id, 'offer', { id: t.id, sdp: pc.localDescription.sdp, files: list });
    update(t, { status: 'waiting' });
    deadline(t, TIMEOUT.answer, 'noanswer');
  }

  // Protokol: untuk tiap file kirim header JSON {name,size,type} lalu potongan biner sebanyak size,
  // lalu penutup JSON {crc} berisi CRC-32 seluruh isi file. Setelah file terakhir kirim "end";
  // penerima membalas "ack" hanya jika semua file lengkap dan CRC-nya cocok.
  async function pump(t, dc, files) {
    const chunk = Math.min(t.pc.sctp?.maxMessageSize || 16_384, 65_536);
    const total = files.reduce((sum, f) => sum + f.size, 0) || 1;
    dc.bufferedAmountLowThreshold = HIGH_WATER / 4;
    let sent = 0;
    for (const [index, file] of files.entries()) {
      update(t, { index });
      dc.send(JSON.stringify(t.files[index]));
      let crc = 0;
      for (let offset = 0; offset < file.size; offset += chunk) {
        if (dc.bufferedAmount > HIGH_WATER) await new Promise(resolve => dc.addEventListener('bufferedamountlow', resolve, { once: true }));
        if (dc.readyState !== 'open') return finish(t, 'failed');
        const data = await file.slice(offset, offset + chunk).arrayBuffer();
        // File yang berubah/terpotong saat dibaca (mis. file cloud di Android) jangan dikirim diam-diam.
        if (!data.byteLength) return finish(t, 'failed');
        crc = crc32(data, crc);
        dc.send(data);
        sent += data.byteLength;
        update(t, { progress: sent / total });
      }
      dc.send(JSON.stringify({ crc }));
    }
    dc.send('end');
  }

  async function accept(offer) {
    const files = offer.files ?? [];
    const t = { id: offer.id, role: 'receive', peer: { id: offer.from, name: offer.fromName }, files, name: label(files), status: 'connecting', progress: 0, received: [] };
    const pc = await open(t);
    deadline(t, TIMEOUT.connect, 'failed');
    pc.ondatachannel = ({ channel }) => {
      clearTimeout(t.timer);
      receive(t, channel);
      routeOf(pc).then(route => update(t, { route }));
    };
    await setRemote(t, { type: 'offer', sdp: offer.sdp });
    await pc.setLocalDescription();
    signal(offer.from, 'answer', { id: t.id, sdp: pc.localDescription.sdp });
  }

  function receive(t, dc) {
    dc.binaryType = 'arraybuffer';
    const total = t.files.reduce((sum, f) => sum + f.size, 0) || 1;
    let file = null, chunks = [], got = 0, all = 0, crc = 0, withCrc = false;
    // Jumlah byte harus persis sama dengan ukuran di header. Kalau tidak, file dianggap rusak
    // dan penerima tidak mengirim "ack", sehingga tidak ada file korup yang tampak "diterima utuh".
    const save = () => {
      const type = mimeOf(file.name, file.type);
      t.received.push({ name: file.name, blob: new Blob(chunks, { type }), crc, verified: false });
      file = null;
      chunks = [];
    };
    dc.onclose = () => finish(t, 'failed');
    const corrupt = () => {
      if (dc.readyState === 'open') dc.send('corrupt'); // beri tahu pengirim agar tidak menunggu
      finish(t, 'corrupt');
    };
    dc.onmessage = ({ data }) => {
      if (isFinal(t)) return; // sudah gagal/selesai: abaikan sisa pesan di antrean
      if (data === 'end') {
        // Pengirim lama (tanpa penutup CRC) tetap diterima; dari pengirim baru semua harus terverifikasi.
        const complete = !file && t.received.length === t.files.length;
        if (!complete) return finish(t, 'failed');
        if (withCrc && !t.received.every(f => f.verified)) return corrupt();
        dc.send('ack');
        update(t, { progress: 1 });
        return finish(t, 'done');
      }
      if (typeof data === 'string') {
        const msg = JSON.parse(data);
        if ('crc' in msg) {
          withCrc = true;
          const last = t.received.at(-1);
          if (file || !last || last.verified) return finish(t, 'failed');
          if (last.crc !== msg.crc) return corrupt(); // isi berbeda dari aslinya
          last.verified = true;
          return;
        }
        if (file) return finish(t, 'failed'); // file sebelumnya belum lengkap
        file = msg;
        got = 0;
        crc = 0;
        update(t, { index: t.received.length });
        if (!file.size) save();
        return;
      }
      // Jaga-jaga: data biner harus ArrayBuffer. Blob (binaryType tidak didukung) = tidak bisa diproses.
      if (!file || !(data instanceof ArrayBuffer)) return finish(t, 'failed');
      chunks.push(data);
      got += data.byteLength;
      all += data.byteLength;
      if (got > file.size) return finish(t, 'failed'); // kelebihan byte
      crc = crc32(data, crc);
      if (got === file.size) save();
      update(t, { status: 'receiving', progress: all / total });
    };
  }

  return {
    send,
    accept,
    decline(offer) {
      early.delete(offer.id);
      signal(offer.from, 'reject', { id: offer.id });
    },
    async handle(kind, data) {
      if (kind === 'ice') return addIce(data.id, data.candidate);
      if (kind === 'offer') return transfers.has(data.id) || onOffer(data);
      const t = transfers.get(data.id);
      if (!t || isFinal(t)) return;
      if (kind === 'restart' && t.role === 'receive') {
        await t.pc.setRemoteDescription({ type: 'offer', sdp: data.sdp });
        await t.pc.setLocalDescription();
        return signal(t.peer.id, 'answer', { id: t.id, sdp: t.pc.localDescription.sdp });
      }
      if (t.role !== 'send') return;
      if (kind === 'reject') return finish(t, 'rejected');
      if (kind === 'answer' && t.pc.signalingState === 'have-local-offer') {
        if (t.status === 'waiting') {
          update(t, { status: 'connecting' });
          deadline(t, TIMEOUT.connect, 'failed');
        }
        await setRemote(t, { type: 'answer', sdp: data.sdp }).catch(() => finish(t, 'failed'));
      }
    },
  };
}
