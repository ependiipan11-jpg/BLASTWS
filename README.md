# BLASTWS LITE — Versi Simpel, Ringan & Anti-Gagal

Arsitektur **1 Proses Node.js Tunggal** (`blastws-lite`) tanpa kompilasi Next.js berat, tanpa Prisma/MySQL error, dan memakan RAM sangat kecil (~65 MB total), namun tetap mempertahankan **seluruh fitur, logo BLASTWS, dan tampilan modern** Anda.

## Fitur Utama
1. **Multi-Perangkat WhatsApp (QR Code & Pairing Code):**
   - Otomatis mendeteksi nomor WhatsApp asli (`628xxx`) dari pemetaan `@lid` sehingga tidak lagi muncul angka kode internal.
   - Kartu perangkat real-time menampilkan status, jumlah `SUKSES`, `GAGAL`, dan komisi `RP`.
2. **Kampanye & Live Preview WhatsApp:**
   - Upload gambar promo, atur teks pesan dengan sapaan acak `{name}`, teks tombol (`DAFTAR VVIP`), dan URL tujuan sambil melihat tampilan **Live Preview WhatsApp** secara langsung.
   - Tersedia **Mode Aman** (Gambar + Teks + Link rapi yang 100% masuk ke penerima) dan **Mode Tombol Interaktif (`cta_url`)**.
3. **Antrean Nomor Target & Kontrol Blast:**
   - Import massal nomor tujuan (format `08xxx` otomatis diubah ke `628xxx`), pengaturan jeda aman (`15 detik`, `10 detik`, `5 detik`), serta sinkronisasi stok dan saldo `RP` otomatis.
4. **Branding BLASTWS & Bantuan Telegram:**
   - Logo resmi **BLASTWS** dapat langsung diganti kapan saja dari menu **Pengaturan & Logo**.
   - Tombol bantuan melayang terhubung langsung ke **Admin `@Vanzgood`** (`https://t.me/Vanzgood`) dan **Channel `https://t.me/blastws7`**.

## Cara Pasang di VPS (`143.198.112.45`)
1. Unggah `BLASTWS_Lite_Website.zip` ke folder `/root` di VPS Anda.
2. Jalankan perintah berikut di Termius:
   ```bash
   cd /root
   unzip -o BLASTWS_Lite_Website.zip -d blastws_lite_src
   cd blastws_lite_src
   chmod +x install.sh
   ./install.sh
   ```
3. Login menggunakan akun bawaan (**Username:** `admin` | **Password:** `blastws123`), lalu segera ubah password di tab **Pengaturan & Logo**.
