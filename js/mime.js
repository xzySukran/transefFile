// Penentuan MIME type. iOS (Safari, Photos, Files) menentukan cara membuka dan menyimpan file
// dari MIME type dan ekstensinya. Kalau tipe kosong atau "application/octet-stream", video dan
// foto tidak dikenali sebagai media. Android jauh lebih toleran, jadi bug ini tidak terlihat di sana.

const BY_EXT = {
  // video
  mp4: 'video/mp4', m4v: 'video/x-m4v', mov: 'video/quicktime', webm: 'video/webm',
  mkv: 'video/x-matroska', avi: 'video/x-msvideo', '3gp': 'video/3gpp', mpg: 'video/mpeg', mpeg: 'video/mpeg',
  // gambar
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp',
  heic: 'image/heic', heif: 'image/heif', bmp: 'image/bmp', svg: 'image/svg+xml', avif: 'image/avif',
  // audio
  mp3: 'audio/mpeg', m4a: 'audio/mp4', aac: 'audio/aac', wav: 'audio/wav', ogg: 'audio/ogg', flac: 'audio/flac',
  // dokumen umum
  pdf: 'application/pdf', txt: 'text/plain', zip: 'application/zip',
};

const GENERIC = new Set(['', 'application/octet-stream', 'binary/octet-stream']);

const extOf = name => (name.includes('.') ? name.split('.').pop().toLowerCase() : '');

// Pakai tipe dari pengirim bila spesifik; kalau tidak, tebak dari ekstensi.
export function mimeOf(name, type = '') {
  const given = String(type).toLowerCase().split(';')[0].trim();
  if (!GENERIC.has(given)) return given;
  return BY_EXT[extOf(name)] ?? 'application/octet-stream';
}

// iPhone, iPad, dan iPad yang menyamar sebagai Mac (iPadOS).
export const isIOS = () =>
  /iPhone|iPad|iPod/.test(navigator.userAgent) ||
  (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
