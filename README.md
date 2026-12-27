# Panel Admin TABENA

Panel admin/verifikator **TABENA — Tanggap Bencana Nasional** (judul store:
*TABENA: Tanggap Bencana*, applicationId `id.tabena.bencana`).
HTML/JS statis tanpa build step, siap GitHub Pages (keputusan pemilik
26 Des 2026; database tetap di Firebase).

## Berkas

| Berkas | Isi |
|---|---|
| `index.html` | Struktur halaman (login, dashboard, antrean, laporan, kontributor) |
| `styles.css` | Gaya nuansa TeraSubnet: indigo `#4F46E5`, amber `#F59E0B`, mode gelap |
| `app.js` | Semua logika: mode demo, Firebase Auth/Firestore, peta OSM manual, grafik, CSV |
| `config.js` | Template konfigurasi Firebase (kosong = mode demo) |
| `.nojekyll` | Penanda GitHub Pages: sajikan berkas apa adanya, tanpa Jekyll |
| `oauth-callback.html` | Halaman perantara HTTPS untuk login Google/Facebook di aplikasi Android: meneruskan hasil OAuth ke `tabena://oauth` (Google/Meta menolak redirect skema kustom). Daftarkan `https://<username>.github.io/<repo>/oauth-callback.html` sebagai redirect URI di Google Cloud + Meta |

## Menjalankan

- **Mode demo (tanpa Firebase, tanpa jaringan):** buka `index.html` langsung di
  peramban, atau sajikan folder ini dengan server statis apa pun, lalu klik
  **“Masuk mode demo”**. Data contoh (18 laporan, 7 kontributor) tersimpan di
  `localStorage` peramban; tombol **Reset data demo** mengembalikannya ke awal.
  Semua fitur berfungsi: dashboard + peta, antrean verifikasi, kelola laporan,
  kontributor, ekspor CSV.
- **Mode Firebase nyata:** isi `config.js` dengan `firebaseConfig` aplikasi Web
  dari Firebase Console (panduan lengkap di `../README.md`), lalu login sebagai admin dengan
  email/kata sandi, Google (Gmail), atau Facebook — hanya akun yang emailnya
  terdaftar sebagai admin di Security Rules yang bisa mengakses data admin
  (login Instagram tidak didukung; Google paling aman karena emailnya selalu
  terbaca). Data dibaca realtime dari koleksi Firestore
  `reports` dan `users`; ubah status/hapus/nonaktifkan menulis kembali ke
  Firestore (dibatasi Security Rules untuk email admin). SDK Firebase modular
  dimuat dari CDN `gstatic.com` hanya pada mode ini.

## Deploy ke GitHub Pages

1. Buat repository GitHub (mis. `tabena-admin`; **public** untuk Pages
   gratis — isinya hanya panel statis, apiKey Firebase bukan rahasia,
   jangan taruh secret apa pun di repo).
2. Unggah **isi** folder ini ke root repository (`index.html` di root,
   bukan di subfolder).
3. *Settings → Pages → Deploy from a branch*, branch `main`, folder
   `/ (root)`. URL: `https://<username>.github.io/<repo>/`.
4. Di Firebase Console → *Authentication → Settings → Authorized
   domains*, tambahkan `<username>.github.io` agar login Google/Facebook
   di panel tidak ditolak.
5. Panduan lengkap (Firebase, OAuth Google, Meta): `../README.md`.
