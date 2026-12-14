// CRC-32 (IEEE 802.3) yang bisa dihitung bertahap per potongan.
// Pengirim dan penerima menghitungnya sambil mengirim/menerima, lalu dibandingkan.
// Jika cocok, isi file di penerima dipastikan sama persis byte demi byte dengan aslinya.

const TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

// crc32(potongan, crcSebelumnya) -> crc baru (angka 32-bit tanpa tanda).
export function crc32(buffer, crc = 0) {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  let c = ~crc;
  for (let i = 0; i < bytes.length; i++) c = TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return ~c >>> 0;
}

export const crcHex = crc => crc.toString(16).padStart(8, '0');
