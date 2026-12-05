// Semua penggambaran ke DOM. Teks dari pengguna lain selalu lewat textContent, tidak pernah innerHTML.

import { TYPE_LABEL } from './device.js';
import { isFinal } from './transfer.js';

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
  },
  receive: {
    connecting: 'Menyambungkan ke %s…',
    receiving: 'Menerima dari %s',
    done: 'Diterima utuh dari %s',
    failed: 'Koneksi dengan %s terputus. Minta pengirim mengirim ulang.',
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
  card.querySelector('.note').textContent = NOTES[t.role][t.status].replace('%s', peerName)
    + (busy ? ` · file ${t.index + 1} dari ${t.files.length}: ${t.files[t.index].name}` : '');
  card.querySelector('.route').textContent = t.route ?? '';
  if (t.status === 'done' && t.received && !card.querySelector('.saves').childElementCount) showSaves(card, t.received);
}

function showSaves(card, received) {
  const links = received.map(({ name, blob }) => {
    const li = fileItem(name, blob.size);
    const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: name, textContent: 'Simpan' });
    a.ariaLabel = `Simpan ${name}`;
    li.querySelector('.size').after(a);
    return li;
  });
  card.querySelector('.saves').replaceChildren(...links);
  const all = card.querySelector('.save-all');
  all.hidden = received.length < 2;
  // Unduhan dijeda sebentar: sebagian peramban menolak banyak unduhan sekaligus.
  all.addEventListener('click', async () => {
    for (const li of links) {
      li.querySelector('a').click();
      await new Promise(resolve => setTimeout(resolve, 400));
    }
  });
}
