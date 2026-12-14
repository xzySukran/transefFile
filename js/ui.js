// Semua penggambaran ke DOM. Teks dari pengguna lain selalu lewat textContent, tidak pernah innerHTML.

import { TYPE_LABEL } from './device.js';
import { isFinal } from './transfer.js';
import { isIOS, mimeOf } from './mime.js';
import { iosAudioWarning } from './media-check.js';

export const $ = id => document.getElementById(id);
const clone = id => $(id).content.firstElementChild.cloneNode(true);
const UNITS = ['byte', 'kilobyte', 'megabyte', 'gigabyte'];

export function fmtSize(bytes) {
  const i = Math.min(UNITS.length - 1, Math.floor(Math.log(bytes || 1) / Math.log(1024)));
  return new Intl.NumberFormat('id', { style: 'unit', unit: UNITS[i], unitDisplay: 'short', maximumFractionDigits: 1 }).format(bytes / 1024 ** i);
}

export const setIcon = (use, type) => use.setAttribute('href', `#i-${type in TYPE_LABEL ? type : 'laptop'}`);

let toastTimer;
export function notify(message) {
  $('toast').textContent = message;
  $('toast').classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => $('toast').classList.remove('show'), 2600);
}

export function initTabs() {
  const tabs = [...document.querySelectorAll('[role="tab"]')];
  const select = tab => tabs.forEach(t => {
    t.ariaSelected = String(t === tab);
    t.tabIndex = t === tab ? 0 : -1;
    $(t.id.replace('tab', 'panel')).hidden = t !== tab;
  });
  for (const tab of tabs) {
    tab.addEventListener('click', () => select(tab));
    tab.addEventListener('keydown', ({ key }) => {
      const step = { ArrowRight: 1, ArrowLeft: -1 }[key];
      if (!step) return;
      const next = tabs.at((tabs.indexOf(tab) + step) % tabs.length);
      next.focus();
      select(next);
    });
  }
}

// Daftar perangkat diperbarui per item (bukan digambar ulang) agar fokus keyboard tidak hilang.
const deviceItems = new Map();
export function renderDevices(devices, selectedId, onSelect) {
  $('deviceCount').value = `${devices.length} online`;
  for (const [id, li] of deviceItems) {
    if (devices.some(d => d.id === id)) continue;
    li.remove();
    deviceItems.delete(id);
  }
  for (const d of devices) {
    let li = deviceItems.get(d.id);
    if (!li) {
      li = clone('deviceTpl');
      li.firstElementChild.addEventListener('click', () => onSelect(d.id));
      deviceItems.set(d.id, li);
      $('deviceList').append(li);
    }
    setIcon(li.querySelector('use'), d.type);
    li.querySelector('.name').textContent = d.name;
    li.querySelector('.type').textContent = TYPE_LABEL[d.type] ?? 'Perangkat';
    li.firstElementChild.ariaPressed = String(d.id === selectedId);
  }
}

export const totalSize = files => files.reduce((sum, f) => sum + f.size, 0);

// Satu baris daftar file: nama dan ukuran.
function fileItem(name, size) {
  const li = clone('fileTpl');
  li.querySelector('.name').textContent = name;
  li.querySelector('.size').textContent = fmtSize(size);
  return li;
}

const MAX_LISTED = 5;
export function renderRequests(offers, onAnswer) {
  $('requestBadge').hidden = !offers.length;
  $('requestList').replaceChildren(...offers.map(offer => {
    const card = clone('requestTpl');
    const files = offer.files ?? [];
    card.querySelector('.from b').textContent = offer.fromName;
    card.querySelector('.total').textContent = `${files.length} file, ${fmtSize(totalSize(files))}`;
    const items = files.slice(0, MAX_LISTED).map(f => fileItem(f.name, f.size));
    if (files.length > MAX_LISTED) items.push(Object.assign(document.createElement('li'), { textContent: `…dan ${files.length - MAX_LISTED} file lainnya` }));
    card.querySelector('.files').replaceChildren(...items);
    card.addEventListener('click', ({ target }) => {
      const answer = target.closest('[data-answer]')?.dataset.answer;
      if (answer) onAnswer(offer, answer === 'yes');
    });
    return card;
  }));
}

const NOTES = {
  send: {
    preparing: 'Menyiapkan koneksi…',
    waiting: 'Menunggu %s menerima file…',
    connecting: 'Menyambungkan ke %s…',
    sending: 'Mengirim ke %s',
    done: 'Terkirim ke %s',
    rejected: '%s menolak file ini',
    noanswer: '%s tidak menjawab. Pastikan tab Penerima di perangkat itu terbuka, lalu kirim ulang.',
    failed: 'Gagal tersambung ke %s. Coba jaringan lain (mis. Wi-Fi ⇄ data seluler), lalu kirim ulang.',
    corrupt: 'File rusak di perjalanan ke %s (checksum tidak cocok). Kirim ulang.',
  },
  receive: {
    connecting: 'Menyambungkan ke %s…',
    receiving: 'Menerima dari %s',
    done: 'Diterima utuh dari %s',
    failed: 'Koneksi dengan %s terputus. Minta pengirim mengirim ulang.',
    corrupt: 'File dari %s berbeda dari aslinya (checksum tidak cocok) dan tidak disimpan. Minta pengirim mengirim ulang.',
  },
};

const cards = new Map();
const queued = new Set();

// Progres bisa ratusan kali per detik: gambar paling banyak sekali per frame.
// Status selain progres digambar langsung (requestAnimationFrame berhenti di tab latar).
export function renderTransfer(t, peerName) {
  if (t.status !== 'sending' && t.status !== 'receiving') return draw(t, peerName);
  if (queued.has(t.id)) return;
  queued.add(t.id);
  requestAnimationFrame(() => { queued.delete(t.id); draw(t, peerName); });
}

function draw(t, peerName) {
  let card = cards.get(t.id);
  if (!card) {
    card = clone('transferTpl');
    cards.set(t.id, card);
    $(`${t.role}List`).prepend(card);
  }
  const bad = isFinal(t) && t.status !== 'done';
  const many = t.files.length > 1;
  card.dataset.state = bad ? 'bad' : t.status === 'done' ? 'done' : '';
  card.querySelector('.name').textContent = many ? `${t.name} · ${fmtSize(totalSize(t.files))}` : t.name;
  card.querySelector('.pct').textContent = `${Math.round(t.progress * 100)}%`;
  Object.assign(card.querySelector('progress'), { value: bad ? 1 : t.progress, ariaLabel: t.name });
  const busy = many && (t.status === 'sending' || t.status === 'receiving');
  const verified = t.status === 'done' && t.received?.length && t.received.every(f => f.verified);
  card.querySelector('.note').textContent = (NOTES[t.role][t.status] ?? NOTES[t.role].failed).replace('%s', peerName)
    + (busy ? ` · file ${t.index + 1} dari ${t.files.length}: ${t.files[t.index].name}` : '')
    + (verified ? ' · checksum CRC-32 cocok' : '');
  card.querySelector('.route').textContent = t.route ?? '';
  if (t.status === 'done' && t.received && !card.querySelector('.saves').childElementCount) showSaves(card, t.received);
}

// Unduhan lewat <a download> dari blob: URL tidak andal di iOS Safari (file bisa terbuka di tab
// baru, tersimpan tanpa tipe yang benar, dan unduhan beruntun diblokir karena tidak lagi dalam
// gestur sentuhan). Di iOS, penyimpanan lewat Share Sheet: pengguna memilih "Simpan Gambar",
// "Simpan Video", atau "Simpan ke File", dan iOS menerima file dengan tipe yang benar.
const toFile = ({ name, blob }) => new File([blob], name, { type: mimeOf(name, blob.type) });

function download({ name, blob }) {
  const url = URL.createObjectURL(blob);
  const a = Object.assign(document.createElement('a'), { href: url, download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

// Cadangan bila Share Sheet tidak bisa dipakai: tombol diganti link unduhan biasa.
// Unduhan harus terjadi langsung dari ketukan pengguna; setelah "await" Safari memblokirnya diam-diam,
// jadi pengguna diminta mengetuk sekali lagi pada link ini (disimpan ke app File › Unduhan).
function toLink(item, button) {
  const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(item.blob), download: item.name, textContent: 'Unduh' });
  a.ariaLabel = `Unduh ${item.name}`;
  button.replaceWith(a);
  a.focus();
}

let sharing = false; // Safari menolak share() kedua selama Share Sheet masih terbuka
async function shareFiles(items, button) {
  if (sharing) return;
  const files = items.map(toFile);
  if (!navigator.canShare?.({ files })) {
    // Masih di dalam ketukan (belum ada await), jadi unduhan langsung masih diizinkan.
    if (items.length === 1) return download(items[0]);
    return notify('Perangkat ini tidak bisa menyimpan banyak file sekaligus. Simpan satu per satu.');
  }
  sharing = true;
  try {
    await navigator.share({ files });
  } catch (err) {
    if (err.name === 'AbortError') return; // pengguna menutup Share Sheet
    if (items.length === 1 && button) {
      toLink(items[0], button);
      return notify('Share Sheet tidak bisa dibuka. Ketuk "Unduh" untuk menyimpan ke app File.');
    }
    notify('Share Sheet tidak bisa dibuka. Simpan file satu per satu.');
  } finally {
    sharing = false;
  }
}

function showSaves(card, received) {
  const viaShare = isIOS() && typeof navigator.share === 'function';
  const links = received.map(item => {
    const li = fileItem(item.name, item.blob.size);
    const action = viaShare
      ? Object.assign(document.createElement('button'), { type: 'button', className: 'save', textContent: 'Simpan' })
      : Object.assign(document.createElement('a'), { href: URL.createObjectURL(item.blob), download: item.name, textContent: 'Simpan' });
    action.ariaLabel = `Simpan ${item.name}`;
    if (viaShare) action.addEventListener('click', () => shareFiles([item], action));
    li.querySelector('.size').after(action);
    return li;
  });
  card.querySelector('.saves').replaceChildren(...links);
  // Di iPhone: beri tahu kenapa video bisa tampil tetapi tanpa suara (bukan kesalahan transfer).
  if (isIOS()) Promise.all(received.map(r => iosAudioWarning(r.blob, r.name))).then(warnings => {
    const text = warnings.filter(Boolean).join('\n');
    if (!text) return;
    const warn = card.querySelector('.warn');
    warn.textContent = `${text}\nFile diterima utuh; minta pengirim mengubah audionya ke AAC lalu kirim ulang.`;
    warn.hidden = false;
  });
  const all = card.querySelector('.save-all');
  all.hidden = received.length < 2;
  all.addEventListener('click', async () => {
    // iOS: satu panggilan Share Sheet untuk semua file 
    if (viaShare) return shareFiles(received);
    // Peramban lain: unduhan dijeda sebentar karena sebagian menolak banyak unduhan sekaligus.
    for (const li of links) {
      li.querySelector('a').click();
      await new Promise(resolve => setTimeout(resolve, 400));
    }
  });
}
