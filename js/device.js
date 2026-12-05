// Identitas perangkat ini: jenis dan nama awal yang ditebak dari user agent.

export const TYPE_LABEL = { laptop: 'Laptop', desktop: 'Desktop', phone: 'Ponsel', tablet: 'Tablet' };

export function detectType() {
  const ua = navigator.userAgent;
  const touch = navigator.maxTouchPoints > 1;
  if (/iPad/.test(ua) || (/Macintosh/.test(ua) && touch)) return 'tablet';
  if (/iPhone/.test(ua)) return 'phone';
  if (/Android/.test(ua)) return Math.min(screen.width, screen.height) > 500 ? 'tablet' : 'phone';
  return touch ? 'tablet' : 'laptop';
}

export function defaultName(type) {
  const os = ['Windows', 'iPhone', 'iPad', 'Android', 'Linux'].find(name => navigator.userAgent.includes(name))
    ?? (navigator.userAgent.includes('Macintosh') ? 'Mac' : 'Perangkat');
  return os.startsWith('iP') ? os : `${os} ${TYPE_LABEL[type]}`;
}
