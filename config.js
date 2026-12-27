/*
 * Konfigurasi Firebase untuk Panel Admin TABENA.
 *
 * Cara mengisi (lihat README.md di folder proyek untuk panduan lengkap):
 * 1. Buka https://console.firebase.google.com → proyek Firebase Anda.
 * 2. Project settings (ikon gerigi) → General → "Your apps" → tambahkan aplikasi Web
 *    (ikon </>) bila belum ada, beri nama misalnya "TABENA Admin".
 * 3. Salin nilai firebaseConfig yang ditampilkan ke bawah ini.
 *
 * Selama apiKey / projectId masih kosong, panel berjalan dalam MODE DEMO:
 * data contoh di peramban (localStorage), tanpa jaringan dan tanpa Firebase.
 * Setelah diisi, login memakai Firebase Auth (email/kata sandi, Google, atau Facebook) dan data
 * dibaca dari koleksi Firestore "reports" dan "users".
 *
 * Catatan: apiKey Firebase untuk aplikasi web bukan kata sandi rahasia —
 * keamanan dijaga oleh Firebase Authentication + Firestore/Storage
 * Security Rules. Jangan pernah menaruh App Secret Facebook / kunci server
 * apa pun di berkas ini.
 */
window.TABENA_CONFIG = {
  apiKey: "AIzaSyDpLD8MC5J8ruD8oZqvzE9j2oUa1pLMVvU",
  authDomain: "tabena-bencana.firebaseapp.com",        // contoh: "tabena-xxxxx.firebaseapp.com"
  projectId: "tabena-bencana",         // contoh: "tabena-xxxxx"
  storageBucket: "tabena-bencana.firebasestorage.app",     // contoh: "tabena-xxxxx.firebasestorage.app"
  messagingSenderId: "155607470660",
  appId: "1:155607470660:web:be28705122af81920c2211"
};
