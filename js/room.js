// Kode ruang: perangkat dengan kode yang sama saling terlihat. Disimpan di URL (#KODE)
// agar link ruang bisa dibagikan ke perangkat jarak jauh.

const CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export const cleanCode = value => String(value ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);

// 6 karakter (~1 miliar kombinasi): ruang dipakai lintas internet, jadi jangan mudah ditebak.
export const randomCode = () => Array.from(crypto.getRandomValues(new Uint8Array(6)), b => CHARS[b % CHARS.length]).join('');

export const codeFromUrl = () => cleanCode(location.hash.slice(1));
export const roomLink = code => `${location.origin}${location.pathname}#${code}`;
export const saveToUrl = code => history.replaceState(null, '', `#${code}`);
