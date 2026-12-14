<p align="center">
  <img src="./assets/readme/hero.svg" width="100%" alt="Kirim: transfer file utuh antar perangkat langsung dari peramban ke peramban, tanpa akun">
</p>

<p align="center">
  <a href="https://transferfiledevice.netlify.app"><b>Coba langsung →</b></a>
  &nbsp;·&nbsp; <a href="#cara-pakai">Cara pakai</a>
  &nbsp;·&nbsp; <a href="#cara-kerja">Cara kerja</a>
  &nbsp;·&nbsp; <a href="#teknologi">Teknologi</a>
</p>

<p align="center">
  <img src="./assets/readme/proof.png" width="100%" alt="Tangkapan layar aplikasi: Android Sari mengirim 3 file ke iPhone Rina di ruang U8G3AK; iPhone menampilkan Diterima utuh, checksum CRC-32 cocok, dengan tombol Simpan per file">
</p>

**Kirim** memindahkan foto, video, dan dokumen antar PC/laptop, Android, iPhone, dan iPad cukup lewat peramban. Buka link yang sama, masukkan kode ruang yang sama, lalu kirim. Tanpa akun, tanpa aplikasi, dan file tidak disimpan di server mana pun.

## Kenapa berbeda

- **File langsung antar perangkat.** Isi file lewat WebRTC DataChannel dari peramban ke peramban, tidak diunggah ke server.
- **Terenkripsi.** Koneksi memakai DTLS; bahkan saat lewat relay TURN, relay tidak bisa membaca isi file.
- **Terbukti utuh.** Setiap file diberi checksum CRC-32. Jika satu byte saja berbeda, file tidak disimpan dan kedua sisi diminta kirim ulang.
- **Ramah iPhone.** Di iOS, tombol Simpan membuka Share Sheet (Simpan Video, Simpan Gambar, atau ke File). Video dengan audio yang tidak bisa diputar iPhone diberi peringatan sebelum dikirim.

## Cara pakai

1. Buka situsnya di kedua perangkat.
2. Samakan **kode ruang**: ketuk **Salin link** di satu perangkat dan buka link itu di perangkat lain, atau ketik kode 6 hurufnya.
3. Di tab **Pengirim**, pilih perangkat tujuan, pilih satu atau beberapa file, lalu ketuk **Kirim**.
4. Di tab **Penerima**, ketuk **Terima**. Setelah muncul "Diterima utuh · checksum CRC-32 cocok", ketuk **Simpan**.

Kedua perangkat tidak harus di Wi-Fi yang sama; jarak jauh juga bisa.

## Cara kerja

<p align="center">
  <img src="./assets/readme/how-it-works.svg" width="100%" alt="Empat tahap: gabung ruang lewat MQTT, offer dan answer, ICE memilih jalur lokal, P2P, atau TURN, lalu kirim per potongan lewat DataChannel dan cek CRC-32">
</p>

Ada dua jalur terpisah. **Jalur sinyal** hanya membawa pesan kecil (nama perangkat, kode ruang, data koneksi) lewat broker MQTT publik. **Jalur data** membawa isi file langsung antar peramban lewat WebRTC. Jika jaringan berganti di tengah transfer (mis. Wi-Fi ⇄ data seluler), pengirim melakukan ICE restart tanpa memutus transfer.

<details>
<summary><b>Diagram urutan lengkap</b></summary>

```mermaid
sequenceDiagram
    autonumber
    actor UA as Pengguna A
    participant A as Peramban A (pengirim)
    participant M as Broker MQTT
    participant B as Peramban B (penerima)
    actor UB as Pengguna B

    A->>M: presence (tiap 3 dtk)
    B->>M: presence (tiap 3 dtk)
    M-->>A: daftar perangkat di ruang
    M-->>B: daftar perangkat di ruang

    UA->>A: pilih perangkat B + file
    Note over A: Cek format video (media-check.js):<br/>peringatan jika audio MP3/Opus/Vorbis
    A->>A: buat RTCPeerConnection + DataChannel "file"
    A->>M: offer {sdp, daftar file}
    M->>B: offer
    A->>M: kandidat ICE (trickle)
    M->>B: kandidat ICE (disimpan dulu)
    B->>UB: kartu "Permintaan masuk"

    alt Pengguna B menolak
        UB->>B: Tolak
        B->>M: reject
        M->>A: reject → "menolak file ini"
    else Pengguna B menerima
        UB->>B: Terima
        B->>M: answer {sdp}
        M->>A: answer
        B->>M: kandidat ICE
        M->>A: kandidat ICE
        Note over A,B: ICE memilih jalur: jaringan lokal,<br/>P2P lewat internet (STUN), atau relay TURN
        A-->>B: DataChannel terbuka (DTLS)

        loop untuk setiap file
            A->>B: header JSON {name, size, type}
            loop potongan maks 64 KB
                A->>B: data biner (ArrayBuffer)
            end
            A->>B: penutup JSON {crc}
            Note over B: hitung CRC-32 sendiri,<br/>bandingkan dengan {crc}
        end
        A->>B: "end"
        alt semua file lengkap dan CRC cocok
            B->>A: "ack"
            Note over A,B: Pengirim: "Terkirim" · Penerima: "Diterima utuh"
        else CRC tidak cocok
            B->>A: "corrupt"
            Note over A,B: File tidak disimpan, kedua sisi diminta kirim ulang
        end
    end

    UB->>B: Simpan
    Note over B: iPhone/iPad: Share Sheet (Simpan Video / ke File)<br/>Lainnya: unduhan biasa
```

</details>

<details>
<summary><b>Topik MQTT</b></summary>

`NS` = `kirimfileapp-v1`. Setiap pesan `to/…` juga membawa `from` dan `fromName`. QoS 1 membuat broker mengulang pesan sampai diterima.

| Topik | Isi | QoS |
|---|---|---|
| `NS/<ruang>/presence/<idPerangkat>` | `{ id, name, type }`, atau kosong saat keluar | 0 |
| `NS/<ruang>/to/<idTujuan>/offer` | `{ id, sdp, files: [{ name, size, type }] }` | 1 |
| `NS/<ruang>/to/<idTujuan>/answer` | `{ id, sdp }` | 1 |
| `NS/<ruang>/to/<idTujuan>/ice` | `{ id, candidate }` | 1 |
| `NS/<ruang>/to/<idTujuan>/reject` | `{ id }` | 1 |
| `NS/<ruang>/to/<idTujuan>/restart` | `{ id, sdp }` (ICE restart) | 1 |

Perangkat mengumumkan diri setiap 3 detik dan dianggap offline setelah 12 detik tanpa kabar.

</details>

<details>
<summary><b>Protokol di dalam DataChannel</b></summary>

Satu transfer memakai satu koneksi WebRTC dan satu DataChannel bernama `file`; beberapa file dikirim berurutan.

| Urutan | Arah | Pesan | Keterangan |
|---|---|---|---|
| 1 | A → B | `{"name","size","type"}` (teks JSON) | Header file. `type` sudah dinormalkan oleh `mime.js` |
| 2 | A → B | potongan biner | Ukuran `min(maxMessageSize, 64 KB)`. Antrean kirim dibatasi 4 MB agar memori dan jalur relay tidak penuh |
| 3 | A → B | `{"crc": <angka>}` (teks JSON) | CRC-32 seluruh isi file |
| 4 | A → B | `end` | Setelah file terakhir |
| 5 | B → A | `ack` atau `corrupt` | `ack` hanya jika jumlah byte dan CRC semua file cocok |

Penerima menolak transfer jika byte kurang atau lebih dari `size`, header baru datang sebelum file sebelumnya lengkap, atau CRC tidak cocok. Pengirim versi lama (tanpa CRC) tetap diterima, hanya tanpa tanda "checksum cocok".

</details>

<details>
<summary><b>Batas waktu</b></summary>

| Tahap | Batas | Jika terlewati |
|---|---|---|
| Menunggu penerima menekan Terima | 60 detik | "tidak menjawab" |
| Menyambungkan setelah diterima | 30 detik | "gagal tersambung" |
| Koneksi putus di tengah transfer | 15 detik | "gagal" (setelah ICE restart) |

</details>

## Teknologi

| Bagian | Teknologi | Dipakai untuk |
|---|---|---|
| Tampilan | HTML, CSS (nesting, `:has()`), `<template>` | Halaman, kartu perangkat, kartu transfer |
| Logika | JavaScript ES Modules (tanpa framework, tanpa build step) | Semua logika di `js/` |
| Penemuan perangkat & sinyal | **MQTT over WebSocket** ([mqtt.js](https://github.com/mqttjs/MQTT.js) 5.10.1) ke broker publik **HiveMQ** (`wss://broker.hivemq.com:8884/mqtt`) | Daftar perangkat di ruang, pesan offer/answer/ICE |
| Koneksi antar perangkat | **WebRTC** `RTCPeerConnection` + **ICE** (trickle ICE, ICE restart) | Membuka jalur langsung antar peramban |
| Mencari alamat publik | **STUN** (Google, Cloudflare) | Koneksi langsung lewat internet (P2P) |
| Relay cadangan | **TURN** (Open Relay static-auth, opsional metered.ca) | Saat koneksi langsung diblokir NAT/CGNAT |
| Pengiriman file | **WebRTC DataChannel** (SCTP di atas DTLS) | Mengirim isi file, terenkripsi ujung ke ujung |
| Kredensial TURN | Web Crypto API (**HMAC-SHA1**) | Membuat username/password TURN sementara |
| Cek keutuhan | **CRC-32** (`js/checksum.js`) | Memastikan file sama persis byte demi byte |
| Cek format video | Pembaca kotak MP4/MOV (`js/media-check.js`) | Peringatan audio MP3/Opus/Vorbis yang tidak didukung iPhone |
| Menyimpan file | Blob + `<a download>`, **Web Share API** (`navigator.share`) di iOS | Simpan ke Unduhan, atau ke Foto/File lewat Share Sheet |
| Hosting | Situs statis (mis. Netlify, GitHub Pages) | Hanya menyajikan file HTML/CSS/JS |

## Jalankan sendiri

Tanpa build step: semua file adalah ES module biasa. Modul JavaScript tidak bisa dibuka lewat `file://`, jadi jalankan server statis:

```bash
python3 -m http.server 8000
# buka http://localhost:8000
```

Untuk online, unggah folder ini ke hosting statis mana pun (Netlify, GitHub Pages, Cloudflare Pages).

<details>
<summary><b>Struktur folder</b></summary>

```
index.html          Markup, ikon SVG, dan template kartu
css/style.css       Tampilan
js/main.js          Titik masuk: keadaan halaman dan event UI
js/device.js        Deteksi jenis dan nama perangkat
js/room.js          Kode ruang dan link ruang (#KODE)
js/signaling.js     Kehadiran perangkat dan pesan offer/answer/ICE lewat MQTT
js/ice-servers.js   Server STUN/TURN untuk koneksi jarak jauh
js/transfer.js      Kirim dan terima file lewat WebRTC DataChannel
js/checksum.js      CRC-32 bertahap untuk cek keutuhan file
js/mime.js          Penentuan MIME type dan deteksi iOS
js/media-check.js   Cek codec audio video (peringatan audio MP3/Opus/Vorbis di iPhone)
js/ui.js            Menggambar daftar perangkat, permintaan, progres, dan tombol Simpan
assets/readme/      Gambar README (hero, tangkapan layar, diagram)
```

</details>

## Pengaturan

- **Relay TURN lebih stabil:** relay bawaan memakai layanan static-auth Open Relay tanpa akun, tanpa jaminan uptime. Untuk kuota sendiri (gratis 20 GB/bulan), buat akun di [metered.ca](https://www.metered.ca/), lalu isi `METERED` di `js/ice-servers.js`.
- **Integrity (SRI) untuk mqtt.js:** buat hash dari file yang dipercaya, lalu tambahkan ke tag `<script>` di `index.html`:
  ```bash
  curl -s https://unpkg.com/mqtt@5.10.1/dist/mqtt.min.js | openssl dgst -sha384 -binary | openssl base64 -A
  # integrity="sha384-<hasil>"
  ```

## Keamanan dan privasi

- Isi file hanya lewat DataChannel WebRTC yang terenkripsi DTLS, termasuk saat lewat relay TURN.
- Broker MQTT hanya melihat nama perangkat, kode ruang, dan data koneksi (SDP/ICE), bukan isi file.
- Siapa pun yang tahu kode ruang bisa melihat nama perangkatmu, tetapi setiap kiriman harus diterima dulu.
- Teks dari perangkat lain selalu ditampilkan lewat `textContent`, tidak pernah `innerHTML`.

## Batasan

- **Video tanpa suara di iPhone:** iPhone tidak bisa memutar audio MP3, Opus, atau Vorbis di dalam MP4 (mis. ekspor CapCut Android memakai MP3; unduhan YouTube atau rekaman browser memakai Opus). Ikon speaker di app Foto tampil abu-abu. File tetap terkirim utuh dan aplikasi menampilkan peringatan. Ubah audionya ke AAC tanpa encode ulang video:
  ```bash
  ffmpeg -i input.mp4 -map 0:v:0 -map 0:a:0 -c:v copy -c:a aac -ar 44100 -ac 2 -b:a 160k -movflags +faststart output.mp4
  ```
- File yang diterima ditampung di memori sampai selesai; file sangat besar (lebih dari ~1–2 GB) bisa gagal di ponsel.
- Broker MQTT dan relay TURN bawaan adalah layanan publik gratis tanpa jaminan uptime.
