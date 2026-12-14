# Kirim

Kirim satu atau banyak file utuh antar perangkat langsung dari peramban, di jaringan yang sama maupun jarak jauh. Tanpa akun, tanpa database, dan file tidak disimpan di server mana pun.

## Cara kerja

1. Perangkat yang membuka **kode ruang** yang sama saling menemukan lewat broker MQTT publik (`signaling.js`). Broker hanya membawa pesan kecil: nama perangkat dan data koneksi.
2. File dikirim langsung antar peramban lewat **WebRTC DataChannel** (`transfer.js`), terenkripsi DTLS. Beberapa file dikirim berurutan lewat satu koneksi.
   - **Trickle ICE:** jalur koneksi dikirim satu per satu begitu ditemukan, jadi permintaan muncul di penerima dalam hitungan milidetik, bukan menunggu semua jalur terkumpul.
   - **ICE restart:** jika jalur putus (mis. pindah Wi-Fi ⇄ data seluler), pengirim mencari jalur baru tanpa memutus transfer.
   - Pesan sinyal dikirim dengan MQTT QoS 1 agar tidak hilang di jalan.
   - **Cek keutuhan:** tiap file diberi checksum CRC-32 oleh pengirim dan dihitung ulang oleh penerima. Jika tidak cocok, file tidak disimpan dan kedua sisi menampilkan pesan "checksum tidak cocok".
3. Jika koneksi langsung diblokir (umum di data seluler), data lewat **relay TURN** (`ice-servers.js`). Relay tidak bisa membaca isi file.

## Struktur

```
index.html          Markup, ikon SVG, dan template kartu
css/style.css       Tampilan
js/main.js          Titik masuk: keadaan halaman dan event UI
js/device.js        Deteksi jenis dan nama perangkat
js/room.js          Kode ruang dan link ruang (#KODE)
js/signaling.js     Kehadiran perangkat dan pesan offer/answer lewat MQTT
js/ice-servers.js   Server STUN/TURN untuk koneksi jarak jauh
js/transfer.js      Kirim dan terima file lewat WebRTC
js/checksum.js      CRC-32 bertahap untuk cek keutuhan file
js/mime.js          Penentuan MIME type dan deteksi iOS
js/media-check.js   Cek codec audio video (peringatan audio Opus/Vorbis di iPhone)
js/ui.js            Menggambar daftar perangkat, permintaan, dan progres
```

Tanpa build step: semua file adalah ES module biasa. Untuk mencoba di komputer, jalankan server statis (modul JavaScript tidak bisa dibuka lewat `file://`):

```bash
python3 -m http.server 8000
```

## Pengaturan

- **Relay TURN lebih stabil:** relay bawaan memakai layanan static-auth Open Relay tanpa akun, tanpa jaminan uptime. Untuk kuota sendiri (gratis 20 GB/bulan), buat akun di [metered.ca](https://www.metered.ca/), lalu isi `METERED` di `js/ice-servers.js`.
- **Integrity (SRI) untuk mqtt.js:** buat hash dari file yang dipercaya, lalu tambahkan ke tag `<script>` di `index.html`:
  ```bash
  curl -s https://unpkg.com/mqtt@5.10.1/dist/mqtt.min.js | openssl dgst -sha384 -binary | openssl base64 -A
  # integrity="sha384-<hasil>"
  ```

## Batasan

- **Video tanpa suara di iPhone:** iPhone tidak bisa memutar audio MP3, Opus, atau Vorbis di dalam MP4 (mis. ekspor CapCut Android memakai MP3; unduhan YouTube atau rekaman browser memakai Opus). File tetap terkirim utuh; aplikasi menampilkan peringatan. Ubah audionya ke AAC tanpa encode ulang video:
  ```bash
  ffmpeg -i input.mp4 -c:v copy -c:a aac -b:a 160k -movflags +faststart output.mp4
  ```

- File yang diterima ditampung di memori sampai selesai; file sangat besar (lebih dari ~1–2 GB) bisa gagal di ponsel.
- Siapa pun yang tahu kode ruang bisa melihat nama perangkat, tetapi setiap kiriman harus diterima dulu.
