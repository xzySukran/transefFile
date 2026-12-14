// Titik masuk: menyimpan keadaan halaman dan menghubungkan modul lain dengan elemen UI.

import { detectType, defaultName } from './device.js';
import { cleanCode, codeFromUrl, randomCode, roomLink, saveToUrl } from './room.js';
import { rtcConfig } from './ice-servers.js';
import { createSignaling } from './signaling.js';
import { createTransfers, isFinal } from './transfer.js';
import { iosAudioWarning } from './media-check.js';
import { $, fmtSize, initTabs, notify, renderDevices, renderRequests, renderTransfer, setIcon, totalSize } from './ui.js';

const PRESENCE_EVERY = 3_000;
const OFFLINE_AFTER = 12_000;

const me = { type: detectType() };
me.name = defaultName(me.type);
let room = null;
let target = null;
const devices = new Map(); // id -> { id, name, type, seen }
const offers = [];         // permintaan masuk yang belum dijawab

const peerName = peer => devices.get(peer.id)?.name ?? peer.name;
const showDevices = () => renderDevices([...devices.values()], target, selectTarget);

const signaling = createSignaling({
  id: crypto.randomUUID().replaceAll('-', '').slice(0, 12),
  profile: () => me,
  onReconnect: () => notify('Menghubungkan ulang…'),
  onPresence(id, profile) {
    // Waktu dicatat dari jam perangkat ini: jam perangkat jarak jauh bisa selisih.
    if (profile) devices.set(id, { ...profile, id, seen: Date.now() });
    else devices.delete(id);
    if (target && !devices.has(target)) selectTarget(null);
    else if (target) $('targetName').textContent = devices.get(target).name;
    showDevices();
  },
  onSignal: (kind, data) => transfers.handle(kind, data).catch(() => {}),
});

const transfers = createTransfers({
  signal: signaling.send,
  onChange(t) {
    renderTransfer(t, peerName(t.peer));
    if (t.role !== 'send' || t.peer.id !== target || !isFinal(t)) return;
    if (t.status === 'done') return resetFile();
    $('sendBtn').disabled = false;
    $('sendBtn').textContent = 'Kirim ulang';
  },
  onOffer(offer) {
    if (offers.some(o => o.id === offer.id)) return;
    offers.push(offer);
    renderRequests(offers, answer);
    notify(`Permintaan ${offer.files?.length ?? 0} file dari ${offer.fromName}`);
  },
});

function answer(offer, accepted) {
  const i = offers.indexOf(offer);
  if (i < 0) return;
  offers.splice(i, 1);
  renderRequests(offers, answer);
  if (accepted) transfers.accept(offer).catch(() => notify('Koneksi tidak bisa disiapkan di peramban ini'));
  else transfers.decline(offer);
}

// ---------- identitas ----------
function updateIdentity() {
  setIcon($('myIcon'), me.type);
  signaling.announce();
}
$('nameInput').value = me.name;
$('typeSelect').value = me.type;
setIcon($('myIcon'), me.type);
let nameTimer;
$('nameInput').addEventListener('input', ({ target: input }) => {
  me.name = input.value.trim() || 'Perangkat';
  clearTimeout(nameTimer);
  nameTimer = setTimeout(updateIdentity, 400);
});
$('typeSelect').addEventListener('change', ({ target: select }) => {
  me.type = select.value;
  updateIdentity();
});

// ---------- ruang ----------
function join(code) {
  if (code === room) return;
  room = code;
  devices.clear();
  selectTarget(null);
  signaling.join(room);
  saveToUrl(room);
  $('roomInput').value = $('emptyRoom').textContent = room;
  showDevices();
}
$('roomInput').addEventListener('change', ({ target: input }) => {
  join(cleanCode(input.value) || randomCode());
  notify(`Bergabung ke ruang ${room}`);
});
$('newRoomBtn').addEventListener('click', () => {
  join(randomCode());
  notify(`Ruang baru ${room}`);
});
addEventListener('hashchange', () => codeFromUrl() && join(codeFromUrl()));
$('shareBtn').addEventListener('click', async () => {
  const url = roomLink(room);
  if (navigator.share && matchMedia('(pointer: coarse)').matches) {
    try { return await navigator.share({ title: 'Kirim file', text: `Buka link ini untuk bertukar file (ruang ${room})`, url }); }
    catch (err) { if (err.name === 'AbortError') return; }
  }
  try {
    await navigator.clipboard.writeText(url);
    notify(`Link ruang ${room} disalin`);
  } catch {
    notify(`Kode ruang: ${room}`);
  }
});

// ---------- kirim ----------
let warnRun = 0;
function showFileWarnings(files) {
  const run = ++warnRun; // pilihan file bisa berganti sebelum pengecekan lama selesai
  $('fileWarn').hidden = true;
  Promise.all(files.map(f => iosAudioWarning(f))).then(warnings => {
    if (run !== warnRun) return;
    const text = warnings.filter(Boolean).join('\n');
    $('fileWarn').textContent = text && `${text}\nAndroid dan PC tetap bisa memutar suaranya.`;
    $('fileWarn').hidden = !text;
  });
}

function resetFile() {
  showFileWarnings([]);
  $('sendForm').reset();
  $('fileName').textContent = 'Ketuk untuk memilih file (bisa lebih dari satu)';
  $('fileSize').textContent = '';
  $('sendBtn').disabled = true;
  $('sendBtn').textContent = 'Pilih file dahulu';
}
function selectTarget(id) {
  target = id;
  $('sendForm').hidden = !id;
  if (id) $('targetName').textContent = devices.get(id).name;
  resetFile();
  showDevices();
}
$('fileInput').addEventListener('change', ({ target: input }) => {
  const files = [...input.files];
  if (!files.length) return resetFile();
  $('fileName').textContent = files.length === 1 ? files[0].name : `${files.length} file dipilih`;
  $('fileSize').textContent = fmtSize(totalSize(files));
  $('sendBtn').disabled = false;
  $('sendBtn').textContent = files.length === 1 ? 'Kirim file' : `Kirim ${files.length} file`;
  showFileWarnings(files);
});
$('sendForm').addEventListener('submit', event => {
  event.preventDefault();
  const peer = devices.get(target);
  const files = [...$('fileInput').files];
  if (!peer || !files.length) return;
  $('sendBtn').disabled = true;
  $('sendBtn').textContent = 'Mengirim…';
  transfers.send({ id: peer.id, name: peer.name }, files).catch(() => {
    notify('Koneksi tidak bisa disiapkan di peramban ini');
    $('sendBtn').disabled = false;
    $('sendBtn').textContent = 'Kirim ulang';
  });
});

// ---------- mulai ----------
initTabs();
rtcConfig(); // siapkan kredensial TURN lebih awal
join(codeFromUrl() || randomCode());
setInterval(signaling.announce, PRESENCE_EVERY);
setInterval(() => {
  const before = devices.size;
  for (const [id, d] of devices) if (Date.now() - d.seen > OFFLINE_AFTER) devices.delete(id);
  if (devices.size === before) return;
  if (target && !devices.has(target)) selectTarget(null);
  showDevices();
}, 2_000);
addEventListener('pagehide', signaling.leave);
