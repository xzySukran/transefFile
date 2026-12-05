// Transfer file lewat WebRTC DataChannel. Sinyal (offer/answer) lewat signaling.js.
// Setiap transfer adalah objek biasa; onChange(t) dipanggil tiap kali isinya berubah.

import { rtcConfig } from './ice-servers.js';

const TIMEOUT = { answer: 60_000, connect: 30_000, grace: 8_000, gather: 8_000 };
const HIGH_WATER = 1 << 20;
const FINAL = new Set(['done', 'rejected', 'failed', 'noanswer']);
export const isFinal = t => FINAL.has(t.status);

// Kandidat relay TURN bisa butuh beberapa detik; jangan kirim SDP sebelum sempat terkumpul.
const gathered = pc => pc.iceGatheringState === 'complete' ? null : new Promise(resolve => {
  pc.addEventListener('icegatheringstatechange', () => pc.iceGatheringState === 'complete' && resolve());
  setTimeout(resolve, TIMEOUT.gather);
});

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

export function createTransfers({ signal, onChange, onOffer }) {
  const transfers = new Map();
  const update = (t, patch) => { Object.assign(t, patch); onChange(t); };
  const finish = (t, status) => {
    if (isFinal(t)) return;
    clearTimeout(t.timer);
    if (status !== 'done') t.pc?.close();
    update(t, { status });
  };
  const deadline = (t, ms, status) => {
    clearTimeout(t.timer);
    t.timer = setTimeout(() => finish(t, status), ms);
  };

  async function open(t) {
    transfers.set(t.id, t);
    onChange(t);
    const pc = t.pc = new RTCPeerConnection(await rtcConfig());
    let grace;
    // "disconnected" di internet sering pulih sendiri; hanya "failed" yang langsung gagal.
    pc.addEventListener('connectionstatechange', () => {
      clearTimeout(grace);
      if (pc.connectionState === 'failed') finish(t, 'failed');
      if (pc.connectionState === 'disconnected') grace = setTimeout(() => finish(t, 'failed'), TIMEOUT.grace);
    });
    return pc;
  }

  async function send(peer, file) {
    const t = { id: crypto.randomUUID(), role: 'send', peer, name: file.name, size: file.size, status: 'preparing', progress: 0 };
    const pc = await open(t);
    const dc = pc.createDataChannel('file');
    dc.onopen = async () => {
      clearTimeout(t.timer);
      update(t, { status: 'sending', route: await routeOf(pc) });
      pump(t, dc, file);
    };
    dc.onmessage = ({ data }) => {
      if (data !== 'ack') return;
      finish(t, 'done');
      pc.close();
    };
    dc.onclose = () => finish(t, 'failed');
    await pc.setLocalDescription();
    await gathered(pc);
    signal(peer.id, 'offer', { id: t.id, sdp: pc.localDescription.sdp, fileName: file.name, fileSize: file.size });
    update(t, { status: 'waiting' });
    deadline(t, TIMEOUT.answer, 'noanswer');
  }

  async function pump(t, dc, file) {
    const size = Math.min(t.pc.sctp?.maxMessageSize || 16_384, 65_536);
    dc.bufferedAmountLowThreshold = HIGH_WATER / 4;
    dc.send(JSON.stringify({ name: file.name, size: file.size, mime: file.type }));
    for (let offset = 0; offset < file.size; offset += size) {
      if (dc.bufferedAmount > HIGH_WATER) await new Promise(resolve => dc.addEventListener('bufferedamountlow', resolve, { once: true }));
      if (dc.readyState !== 'open') return finish(t, 'failed');
      dc.send(await file.slice(offset, offset + size).arrayBuffer());
      update(t, { progress: Math.min(1, (offset + size) / file.size) });
    }
    dc.send('eof'); // penerima membalas "ack" setelah file utuh; baru dianggap selesai
  }

  async function accept(offer) {
    const t = { id: offer.id, role: 'receive', peer: { id: offer.from, name: offer.fromName }, name: offer.fileName, size: offer.fileSize, status: 'connecting', progress: 0 };
    const pc = await open(t);
    deadline(t, TIMEOUT.connect, 'failed');
    pc.ondatachannel = ({ channel }) => {
      clearTimeout(t.timer);
      receive(t, channel);
      routeOf(pc).then(route => update(t, { route }));
    };
    await pc.setRemoteDescription({ type: 'offer', sdp: offer.sdp });
    await pc.setLocalDescription();
    await gathered(pc);
    signal(offer.from, 'answer', { id: t.id, sdp: pc.localDescription.sdp });
  }

  function receive(t, dc) {
    dc.binaryType = 'arraybuffer';
    const chunks = [];
    let meta = {}, received = 0;
    dc.onclose = () => finish(t, 'failed');
    dc.onmessage = ({ data }) => {
      if (data instanceof ArrayBuffer) {
        chunks.push(data);
        received += data.byteLength;
        return update(t, { status: 'receiving', progress: received / (meta.size || 1) });
      }
      if (data !== 'eof') return void (meta = JSON.parse(data));
      dc.send('ack');
      update(t, { name: meta.name, progress: 1, blob: new Blob(chunks, { type: meta.mime || 'application/octet-stream' }) });
      finish(t, 'done');
    };
  }

  return {
    send,
    accept,
    decline: offer => signal(offer.from, 'reject', { id: offer.id }),
    handle(kind, data) {
      if (kind === 'offer') return transfers.has(data.id) || onOffer(data);
      const t = transfers.get(data.id);
      if (t?.role !== 'send' || isFinal(t)) return;
      if (kind === 'reject') finish(t, 'rejected');
      if (kind === 'answer' && t.status === 'waiting') {
        update(t, { status: 'connecting' });
        deadline(t, TIMEOUT.connect, 'failed');
        t.pc.setRemoteDescription({ type: 'answer', sdp: data.sdp }).catch(() => finish(t, 'failed'));
      }
    },
  };
}
