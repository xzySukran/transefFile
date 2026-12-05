// Server ICE agar WebRTC bisa tersambung jarak jauh.
// - STUN: mencari alamat publik; cukup untuk sebagian besar jaringan rumah/kantor.
// - TURN: relay saat koneksi langsung diblokir NAT (umum di data seluler/CGNAT).
//   Isi file tetap terenkripsi ujung ke ujung (DTLS); relay tidak bisa membacanya.

// Opsional: akun gratis metered.ca (20 GB/bulan) untuk relay yang lebih stabil.
// Contoh: { app: 'namaapp', apiKey: 'xxxx' }. Kosong = pakai relay static-auth tanpa akun.
const METERED = { app: '', apiKey: '' };
const STATIC_TURN = { host: 'staticauth.openrelay.metered.ca', secret: 'openrelayprojectsecret' };
const STUN = [
  { urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] },
  { urls: 'stun:stun.cloudflare.com:3478' },
];

// Kredensial TURN sementara (TURN REST API): username = "kedaluwarsa:nama", password = HMAC-SHA1.
async function staticTurn() {
  const username = `${Math.floor(Date.now() / 1000) + 6 * 3600}:kirim`;
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', enc.encode(STATIC_TURN.secret), { name: 'HMAC', hash: 'SHA-1' }, false, ['sign']);
  const credential = btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.sign('HMAC', key, enc.encode(username)))));
  const host = STATIC_TURN.host;
  return [{
    urls: [`turn:${host}:80`, `turn:${host}:80?transport=tcp`, `turn:${host}:443`, `turns:${host}:443?transport=tcp`],
    username,
    credential,
  }];
}

async function meteredTurn() {
  const url = `https://${METERED.app}.metered.live/api/v1/turn/credentials?apiKey=${encodeURIComponent(METERED.apiKey)}`;
  const res = await fetch(url, { signal: AbortSignal.timeout(8000) });
  if (!res.ok) throw new Error(`Metered HTTP ${res.status}`);
  return res.json();
}

let cached;
export function rtcConfig() {
  cached ??= (METERED.apiKey ? meteredTurn() : staticTurn())
    .then(turn => ({ iceServers: [...STUN, ...turn] }))
    .catch(() => { cached = undefined; return { iceServers: STUN }; });
  return cached;
}
