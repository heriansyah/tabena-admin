"use strict";
/* ============================================================
   TABENA — Panel Admin (Tanggap Bencana Nasional)
   HTML/JS statis tanpa build step.
   - Config Firebase kosong  -> MODE DEMO (data contoh, localStorage,
     berfungsi penuh tanpa jaringan).
   - Config Firebase terisi  -> Firebase Auth (email/kata sandi) +
     Firestore koleksi "reports", "reports_private" & "users" via SDK
     modular dari gstatic CDN (dimuat dinamis hanya saat dibutuhkan).
   Skema field laporan sama dengan aplikasi Android, terpisah dua koleksi:
   - "reports/{id}" (publik): id, type, typeOther, severity, description,
     affectedCount, urgentNeeds, photoUrl, reporterId, reporterName,
     objectLat, objectLon, distanceM, bearingDeg, status, region,
     createdAt (millis). TIDAK memuat posisi/kontak pelapor.
   - "reports_private/{id}" (khusus admin; id dokumen == id laporan):
     reporterId, reporterLat, reporterLon, contact, createdAt.
     Panel menggabungkan (merge) dokumen privat ini ke laporan berdasarkan
     id, sehingga UI admin tetap menampilkan posisi pelapor + kontak.
   Mode demo tetap satu struktur lokal (localStorage), tanpa pemisahan.
   Users: id, name, email, provider, disabled, createdAt.
   ============================================================ */

var TYPES = [
  "Banjir", "Tanah Longsor", "Gempa Bumi", "Kebakaran", "Pohon Tumbang",
  "Jalan Rusak/Putus", "Jembatan Rusak", "Angin Puting Beliung",
  "Erupsi Gunung Api", "Tsunami", "Kekeringan", "Lainnya"
];
var STATUSES = ["Menunggu", "Terverifikasi", "Ditangani", "Selesai"];
var SEVERITIES = ["Ringan", "Sedang", "Berat"];
var SEVERITY_COLORS = { "Ringan": "#2E7D32", "Sedang": "#F59E0B", "Berat": "#C62828" };
var TYPE_COLORS = ["#4F46E5", "#F59E0B", "#00838F", "#C62828", "#2E7D32", "#6A1B9A",
                   "#AD1457", "#1565C0", "#EF6C00", "#00695C", "#795548", "#5B5B7A"];
var DEMO_KEY = "tabena-demo-v1";
var FIREBASE_SDK = "https://www.gstatic.com/firebasejs/10.12.5/";

var state = {
  mode: null,            // "demo" | "firebase"
  reports: [],
  privateById: {},       // mode Firebase: id laporan -> data reports_private
  users: [],
  adminLabel: "",
  page: "dashboard",
  timeDays: 7,
  detailId: null,
  fb: null,              // { db, auth, fns... } saat mode Firebase
  unsub: []
};
var mapState = { lat: -2.6, lon: 117.5, zoom: 5 };

/* ---------------- utilitas ---------------- */
function $(id) { return document.getElementById(id); }
function esc(s) {
  return String(s == null ? "" : s)
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}
function fmtDate(ms) {
  if (!ms) return "-";
  var d = new Date(Number(ms));
  if (isNaN(d.getTime())) return "-";
  return d.toLocaleString("id-ID", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
}
function fmtAgo(ms) {
  var diff = Date.now() - Number(ms || 0);
  var m = Math.floor(diff / 60000);
  if (m < 1) return "baru saja";
  if (m < 60) return m + " menit lalu";
  var h = Math.floor(m / 60);
  if (h < 24) return h + " jam lalu";
  var d = Math.floor(h / 24);
  if (d < 30) return d + " hari lalu";
  return fmtDate(ms);
}
function typeLabel(r) {
  if (r.type === "Lainnya" && r.typeOther) return "Lainnya: " + r.typeOther;
  return r.type || "-";
}
function provinceOf(region) {
  var s = String(region || "").trim();
  if (!s) return "Tidak diketahui";
  var parts = s.split(",");
  return parts[parts.length - 1].trim() || s;
}
function isVerified(r) { return r.status && r.status !== "Menunggu"; }
function levelOf(verifiedCount) {
  if (verifiedCount >= 25) return "Penjaga Nusantara";
  if (verifiedCount >= 10) return "Tanggap";
  if (verifiedCount >= 3) return "Sigap";
  return "Pemula";
}
function statusChip(status) {
  var cls = { "Menunggu": "chip-menunggu", "Terverifikasi": "chip-terverifikasi",
              "Ditangani": "chip-ditangani", "Selesai": "chip-selesai" }[status] || "chip-terverifikasi";
  return '<span class="chip ' + cls + '">' + esc(status || "-") + "</span>";
}
function severityChip(sev) {
  var cls = { "Ringan": "chip-ringan", "Sedang": "chip-sedang", "Berat": "chip-berat" }[sev] || "chip-sedang";
  return '<span class="chip ' + cls + '">' + esc(sev || "-") + "</span>";
}
function typeColor(type) {
  var i = TYPES.indexOf(type);
  return TYPE_COLORS[i >= 0 ? i : TYPE_COLORS.length - 1];
}
function photoHtml(r, cls) {
  if (r.photoUrl) {
    return '<img class="' + cls + '" src="' + esc(r.photoUrl) + '" alt="Foto laporan ' + esc(typeLabel(r)) + '" loading="lazy">';
  }
  var initial = esc((r.type || "?").charAt(0));
  return '<div class="' + cls + '" style="background:' + typeColor(r.type) + '" aria-hidden="true">' + initial + "</div>";
}
var toastTimer = null;
function toast(msg) {
  var t = $("toast");
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(function () { t.hidden = true; }, 3400);
}
var confirmResolve = null;
function askConfirm(title, text, okLabel) {
  $("confirmTitle").textContent = title;
  $("confirmText").textContent = text;
  $("confirmOkBtn").textContent = okLabel || "Ya, lanjutkan";
  $("confirmModal").hidden = false;
  return new Promise(function (resolve) { confirmResolve = resolve; });
}
function closeConfirm(result) {
  $("confirmModal").hidden = true;
  if (confirmResolve) { confirmResolve(result); confirmResolve = null; }
}

/* ---------------- data demo ---------------- */
function seedDemo() {
  var now = Date.now();
  var H = 3600000, D = 86400000;
  var users = [
    { id: "u1", name: "Sari Wulandari", email: "sari.wulandari@contoh.id", provider: "google", disabled: false, createdAt: now - 210 * D },
    { id: "u2", name: "Budi Santoso", email: "budi.santoso@contoh.id", provider: "facebook", disabled: false, createdAt: now - 180 * D },
    { id: "u3", name: "Andi Pratama", email: "andi.pratama@contoh.id", provider: "email", disabled: false, createdAt: now - 150 * D },
    { id: "u4", name: "Dewi Lestari", email: "dewi.lestari@contoh.id", provider: "google", disabled: false, createdAt: now - 120 * D },
    { id: "u5", name: "Rizky Ramadhan", email: "rizky.ramadhan@contoh.id", provider: "google", disabled: false, createdAt: now - 90 * D },
    { id: "u6", name: "Fitri Handayani", email: "fitri.handayani@contoh.id", provider: "facebook", disabled: false, createdAt: now - 60 * D },
    { id: "u7", name: "Joko Prasetyo", email: "joko.prasetyo@contoh.id", provider: "email", disabled: true, createdAt: now - 45 * D }
  ];
  function rep(id, type, typeOther, severity, description, affected, needs, contact,
               uid, rLat, rLon, oLat, oLon, dist, bearing, status, region, agoMs) {
    var u = users.filter(function (x) { return x.id === uid; })[0];
    return {
      id: id, type: type, typeOther: typeOther || "", severity: severity,
      description: description, affectedCount: affected, urgentNeeds: needs || "",
      contact: contact || "", photoUrl: "", reporterId: uid,
      reporterName: u ? u.name : uid, reporterLat: rLat, reporterLon: rLon,
      objectLat: oLat, objectLon: oLon, distanceM: dist, bearingDeg: bearing,
      status: status, region: region, createdAt: now - agoMs
    };
  }
  var reports = [
    rep("r01", "Banjir", "", "Berat", "Banjir setinggi lutut orang dewasa merendam permukiman di bantaran sungai, air masih naik sejak subuh.", 340, "Perahu karet, makanan siap saji, air bersih", "0812-3456-7801", "u1", -6.9175, 107.6191, -6.9189, 107.6210, 260, 128, "Menunggu", "Bandung, Jawa Barat", 2 * H),
    rep("r02", "Tanah Longsor", "", "Berat", "Longsor menutup jalan kabupaten dan menimbun dua rumah di lereng bukit, warga mengungsi ke balai desa.", 86, "Alat berat, tenda pengungsian", "0813-3456-7802", "u2", -7.7956, 110.3695, -7.8012, 110.3740, 820, 141, "Menunggu", "Sleman, DI Yogyakarta", 5 * H),
    rep("r03", "Pohon Tumbang", "", "Sedang", "Pohon besar tumbang menimpa kabel listrik dan menutup separuh badan jalan, lalu lintas tersendat.", 0, "Petugas PLN dan BPBD untuk evakuasi pohon", "", "u3", -6.2088, 106.8456, -6.2096, 106.8464, 140, 135, "Menunggu", "Jakarta Pusat, DKI Jakarta", 8 * H),
    rep("r04", "Kebakaran", "", "Berat", "Kebakaran melanda deretan kios pasar, api merambat cepat karena angin kencang, damkar sudah di lokasi.", 57, "Air tambahan, posko bantuan pedagang", "0815-3456-7804", "u4", -7.2575, 112.7521, -7.2584, 112.7535, 190, 122, "Terverifikasi", "Surabaya, Jawa Timur", 1 * D + 3 * H),
    rep("r05", "Gempa Bumi", "", "Sedang", "Gempa terasa kuat sekitar 10 detik, beberapa rumah retak di bagian dinding, warga berhamburan keluar.", 120, "Pemeriksaan struktur bangunan", "", "u5", -8.6705, 115.2126, -8.6718, 115.2140, 210, 133, "Terverifikasi", "Denpasar, Bali", 1 * D + 7 * H),
    rep("r06", "Banjir", "", "Sedang", "Genangan 40 cm di jalan utama dan gang permukiman setelah hujan deras tiga jam, motor mogok.", 210, "Pompa penyedot air", "0817-3456-7806", "u1", -6.9667, 110.4167, -6.9680, 110.4182, 230, 131, "Ditangani", "Semarang, Jawa Tengah", 2 * D),
    rep("r07", "Jalan Rusak/Putus", "", "Berat", "Badan jalan ambles sepanjang 15 meter akibat gorong-gorong jebol, kendaraan roda empat tidak bisa lewat.", 0, "Rambu peringatan dan jalur alternatif", "", "u6", -5.1477, 119.4327, -5.1490, 119.4341, 240, 137, "Menunggu", "Makassar, Sulawesi Selatan", 2 * D + 5 * H),
    rep("r08", "Angin Puting Beliung", "", "Sedang", "Puting beliung merusak atap belasan rumah dan merobohkan tiang listrik, tidak ada korban jiwa.", 64, "Terpal, material atap sementara", "0819-3456-7808", "u2", -7.9666, 112.6326, -7.9681, 112.6342, 280, 134, "Terverifikasi", "Malang, Jawa Timur", 3 * D),
    rep("r09", "Banjir", "", "Ringan", "Genangan semata kaki di perumahan setelah hujan sore, air surut perlahan, warga membersihkan selokan.", 45, "", "", "u3", 3.5952, 98.6722, 3.5940, 98.6734, 190, 135, "Selesai", "Medan, Sumatera Utara", 4 * D),
    rep("r10", "Erupsi Gunung Api", "", "Berat", "Awan panas guguran meluncur ke arah sungai berhulu puncak, warga di zona rawan diminta menjauh.", 980, "Masker, posko pengungsian, logistik", "0821-3456-7810", "u4", -7.5407, 110.4457, -7.5280, 110.4400, 1550, 336, "Ditangani", "Magelang, Jawa Tengah", 5 * D),
    rep("r11", "Jembatan Rusak", "", "Sedang", "Papan dan balok jembatan gantung lapuk, satu sisi miring, warga menyeberang bergantian dengan hati-hati.", 300, "Perbaikan darurat jembatan", "", "u5", -3.3194, 114.5908, -3.3206, 114.5921, 220, 133, "Menunggu", "Banjarmasin, Kalimantan Selatan", 6 * D),
    rep("r12", "Kebakaran", "", "Ringan", "Kebakaran lahan kosong dekat permukiman, api berhasil dipadamkan warga sebelum merambat ke rumah.", 0, "", "", "u1", -6.2383, 106.9756, -6.2395, 106.9770, 210, 131, "Selesai", "Bekasi, Jawa Barat", 7 * D),
    rep("r13", "Tanah Longsor", "", "Sedang", "Material longsor menutup satu lajur jalan provinsi, antrean kendaraan mengular, alat berat dalam perjalanan.", 0, "Alat berat", "0823-3456-7813", "u6", -6.5950, 106.8166, -6.5963, 106.8180, 240, 134, "Terverifikasi", "Bogor, Jawa Barat", 9 * D),
    rep("r14", "Kekeringan", "", "Sedang", "Sumur warga mengering sejak sebulan, warga antre air bersih dari tangki bantuan dua hari sekali.", 420, "Air bersih, tandon penampungan", "", "u2", -10.1772, 123.6070, -10.1785, 123.6084, 220, 133, "Ditangani", "Kupang, Nusa Tenggara Timur", 12 * D),
    rep("r15", "Gempa Bumi", "", "Ringan", "Guncangan ringan terasa beberapa detik, tidak ada kerusakan yang terlihat di lingkungan sekitar.", 0, "", "", "u3", 5.5483, 95.3238, 5.5470, 95.3252, 220, 133, "Selesai", "Banda Aceh, Aceh", 15 * D),
    rep("r16", "Lainnya", "Abrasi pantai", "Sedang", "Abrasi menggerus garis pantai dan merusak tanggul penahan ombak, air laut masuk ke tambak warga.", 75, "Karung pasir, perbaikan tanggul", "0825-3456-7816", "u4", -6.9667, 110.4200, -6.9653, 110.4215, 230, 47, "Terverifikasi", "Demak, Jawa Tengah", 18 * D),
    rep("r17", "Banjir", "", "Berat", "Sungai meluap membanjiri tiga dusun, ketinggian air mencapai pinggang, lansia dievakuasi dengan rakit.", 560, "Perahu evakuasi, dapur umum, obat-obatan", "0827-3456-7817", "u1", -7.2504, 112.7688, -7.2518, 112.7703, 260, 134, "Selesai", "Sidoarjo, Jawa Timur", 22 * D),
    rep("r18", "Pohon Tumbang", "", "Ringan", "Dahan pohon patah menimpa trotoar dan pagar sekolah, sudah dibersihkan petugas kebersihan.", 0, "", "", "u7", -2.5489, 140.7017, -2.5501, 140.7030, 210, 134, "Selesai", "Jayapura, Papua", 26 * D)
  ];
  return { users: users, reports: reports };
}
function loadDemo() {
  try {
    var raw = localStorage.getItem(DEMO_KEY);
    if (raw) {
      var parsed = JSON.parse(raw);
      if (parsed && Array.isArray(parsed.reports) && Array.isArray(parsed.users)) return parsed;
    }
  } catch (e) { /* localStorage tidak tersedia: pakai seed di memori */ }
  var seed = seedDemo();
  saveDemo(seed);
  return seed;
}
function saveDemo(data) {
  try { localStorage.setItem(DEMO_KEY, JSON.stringify(data || { reports: state.reports, users: state.users })); }
  catch (e) { /* abaikan: mode demo tetap jalan di memori */ }
}

/* ---------------- operasi data (demo / Firebase) ---------------- */
function firebaseConfigured() {
  var c = window.TABENA_CONFIG || {};
  return Boolean(c.apiKey && c.projectId);
}
async function updateReportStatus(id, status) {
  if (state.mode === "firebase") {
    await state.fb.updateDoc(state.fb.doc(state.fb.db, "reports", id), { status: status });
    var local = state.reports.filter(function (x) { return x.id === id; })[0];
    if (local) local.status = status; // onSnapshot menyusul dengan data yang sama
    renderAll();
  } else {
    var r = state.reports.filter(function (x) { return x.id === id; })[0];
    if (r) r.status = status;
    saveDemo();
    renderAll();
  }
  toast("Status laporan diubah menjadi " + status + ".");
}
async function deleteReport(id) {
  if (state.mode === "firebase") {
    await state.fb.deleteDoc(state.fb.doc(state.fb.db, "reports", id));
    // Dokumen privat pasangannya ikut dihapus; abaikan error (mis. tidak
    // ada / sudah terhapus) — laporan utama di atas sudah terhapus.
    try {
      await state.fb.deleteDoc(state.fb.doc(state.fb.db, "reports_private", id));
    } catch (e) { /* abaikan: jangan gagalkan penghapusan laporan utama */ }
    delete state.privateById[id];
    state.reports = state.reports.filter(function (x) { return x.id !== id; });
    renderAll();
  } else {
    state.reports = state.reports.filter(function (x) { return x.id !== id; });
    saveDemo();
    renderAll();
  }
  toast("Laporan dihapus.");
}
async function setUserDisabled(id, disabled) {
  if (state.mode === "firebase") {
    await state.fb.updateDoc(state.fb.doc(state.fb.db, "users", id), { disabled: disabled });
    var localUser = state.users.filter(function (x) { return x.id === id; })[0];
    if (localUser) localUser.disabled = disabled;
    renderAll();
  } else {
    var u = state.users.filter(function (x) { return x.id === id; })[0];
    if (u) u.disabled = disabled;
    saveDemo();
    renderAll();
  }
  toast(disabled ? "Kontributor dinonaktifkan." : "Kontributor diaktifkan kembali.");
}
function guard(promise) {
  Promise.resolve(promise).catch(function (err) {
    console.error(err);
    toast("Gagal: " + friendlyError(err));
  });
}
function friendlyError(err) {
  var code = (err && err.code) || "";
  var map = {
    "auth/invalid-credential": "email atau kata sandi salah.",
    "auth/user-not-found": "akun admin tidak ditemukan.",
    "auth/wrong-password": "kata sandi salah.",
    "auth/invalid-email": "format email tidak valid.",
    "auth/too-many-requests": "terlalu banyak percobaan, coba lagi nanti.",
    "auth/network-request-failed": "tidak ada koneksi jaringan.",
    "auth/popup-closed-by-user": "jendela login ditutup sebelum selesai.",
    "auth/cancelled-popup-request": "login dibatalkan.",
    "auth/account-exists-with-different-credential": "email ini sudah terdaftar dengan cara login lain — masuk memakai cara yang pertama dipakai.",
    "auth/operation-not-allowed": "cara login ini belum diaktifkan di Firebase Authentication → Sign-in method.",
    "auth/unauthorized-domain": "domain ini belum diizinkan di Firebase Authentication → Settings → Authorized domains.",
    "permission-denied": "izin ditolak oleh Security Rules — pastikan email Anda terdaftar sebagai admin di rules Firestore."
  };
  return map[code] || (err && err.message) || "terjadi kesalahan.";
}

/* ---------------- Firebase (SDK modular, dimuat dinamis) ---------------- */
async function initFirebase() {
  if (state.fb) return state.fb;
  var appMod = await import(FIREBASE_SDK + "firebase-app.js");
  var authMod = await import(FIREBASE_SDK + "firebase-auth.js");
  var fsMod = await import(FIREBASE_SDK + "firebase-firestore.js");
  var app = appMod.initializeApp(window.TABENA_CONFIG);
  state.fb = {
    app: app,
    auth: authMod.getAuth(app),
    db: fsMod.getFirestore(app),
    signIn: authMod.signInWithEmailAndPassword,
    signInPopup: authMod.signInWithPopup,
    GoogleAuthProvider: authMod.GoogleAuthProvider,
    FacebookAuthProvider: authMod.FacebookAuthProvider,
    signOut: authMod.signOut,
    onAuth: authMod.onAuthStateChanged,
    collection: fsMod.collection,
    doc: fsMod.doc,
    onSnapshot: fsMod.onSnapshot,
    updateDoc: fsMod.updateDoc,
    deleteDoc: fsMod.deleteDoc,
    query: fsMod.query,
    orderBy: fsMod.orderBy
  };
  return state.fb;
}
function normalizeReport(id, d) {
  // Dokumen publik "reports": TANPA contact/reporterLat/reporterLon.
  // Field privat itu diisi belakangan oleh mergePrivate() dari koleksi
  // "reports_private" (khusus admin); kosong bila dokumen privat tidak ada.
  d = d || {};
  return {
    id: id, type: d.type || "", typeOther: d.typeOther || "",
    severity: d.severity || "Sedang", description: d.description || "",
    affectedCount: Number(d.affectedCount || 0), urgentNeeds: d.urgentNeeds || "",
    contact: "", photoUrl: d.photoUrl || "",
    reporterId: d.reporterId || "", reporterName: d.reporterName || "",
    reporterLat: undefined, reporterLon: undefined,
    objectLat: d.objectLat, objectLon: d.objectLon,
    distanceM: d.distanceM, bearingDeg: d.bearingDeg,
    status: d.status || "Menunggu", region: d.region || "",
    createdAt: toMillis(d.createdAt)
  };
}
function normalizePrivate(id, d) {
  d = d || {};
  return {
    id: id, reporterId: d.reporterId || "",
    reporterLat: d.reporterLat, reporterLon: d.reporterLon,
    contact: d.contact || "", createdAt: toMillis(d.createdAt)
  };
}
// Gabungkan data privat (bila ada) ke satu laporan; aman dipanggil ulang
// dan untuk laporan tanpa dokumen privat (field privat dikosongkan).
function mergePrivate(report) {
  var p = state.privateById[report.id];
  report.contact = p ? p.contact : "";
  report.reporterLat = p ? p.reporterLat : undefined;
  report.reporterLon = p ? p.reporterLon : undefined;
  return report;
}
function normalizeUser(id, d) {
  d = d || {};
  return {
    id: id, name: d.name || "", email: d.email || "",
    provider: d.provider || "", disabled: Boolean(d.disabled),
    createdAt: toMillis(d.createdAt)
  };
}
function toMillis(v) {
  if (v == null) return 0;
  if (typeof v === "number") return v;
  if (typeof v.toMillis === "function") return v.toMillis();
  if (v.seconds) return v.seconds * 1000;
  var n = Number(v);
  return isNaN(n) ? 0 : n;
}
function subscribeFirestore() {
  var fb = state.fb;
  state.unsub.forEach(function (fn) { try { fn(); } catch (e) {} });
  state.unsub = [];
  $("loadingBar").hidden = false;
  var done = { reports: false, privateReports: false, users: false };
  function maybeDone() {
    if (done.reports && done.privateReports && done.users) $("loadingBar").hidden = true;
  }
  var qReports = fb.query(fb.collection(fb.db, "reports"), fb.orderBy("createdAt", "desc"));
  state.unsub.push(fb.onSnapshot(qReports, function (snap) {
    // mergePrivate memakai state.privateById saat ini; bila snapshot privat
    // belum tiba, field privat kosong dulu lalu terisi saat snapshot itu datang.
    state.reports = snap.docs.map(function (d) { return mergePrivate(normalizeReport(d.id, d.data())); });
    done.reports = true; maybeDone(); renderAll();
  }, function (err) {
    done.reports = true; maybeDone();
    showAppBanner("Gagal membaca koleksi reports: " + friendlyError(err));
  }));
  // Data privat pelapor (khusus admin), id dokumen == id laporan.
  state.unsub.push(fb.onSnapshot(fb.collection(fb.db, "reports_private"), function (snap) {
    state.privateById = {};
    snap.docs.forEach(function (d) { state.privateById[d.id] = normalizePrivate(d.id, d.data()); });
    // Terapkan ke laporan yang sudah ada (bila snapshot reports tiba duluan);
    // laporan tanpa dokumen privat tetap tampil dengan field privat kosong.
    state.reports.forEach(mergePrivate);
    done.privateReports = true; maybeDone(); renderAll();
  }, function (err) {
    done.privateReports = true; maybeDone();
    showAppBanner("Gagal membaca koleksi reports_private: " + friendlyError(err));
  }));
  state.unsub.push(fb.onSnapshot(fb.collection(fb.db, "users"), function (snap) {
    state.users = snap.docs.map(function (d) { return normalizeUser(d.id, d.data()); });
    done.users = true; maybeDone(); renderAll();
  }, function (err) {
    done.users = true; maybeDone();
    showAppBanner("Gagal membaca koleksi users: " + friendlyError(err));
  }));
}
function showAppBanner(msg) {
  var b = $("appBanner");
  b.textContent = msg;
  b.hidden = !msg;
}

/* ---------------- masuk / keluar ---------------- */
function enterApp(mode, label) {
  state.mode = mode;
  state.adminLabel = label;
  $("loginView").hidden = true;
  $("appView").hidden = false;
  $("adminName").textContent = label;
  $("adminAvatar").textContent = (label || "A").charAt(0).toUpperCase();
  $("adminMode").textContent = mode === "demo" ? "Mode demo (data contoh)" : "Firebase";
  $("resetDemoBtn").hidden = mode !== "demo";
  if (mode === "demo") {
    showAppBanner("Mode demo — isi config.js untuk menghubungkan Firebase. Perubahan hanya tersimpan di peramban ini.");
  } else {
    showAppBanner("");
  }
  renderAll();
  // peta perlu ukuran kontainer final
  requestAnimationFrame(renderMap);
}
function enterDemo() {
  var data = loadDemo();
  state.reports = data.reports;
  state.users = data.users;
  enterApp("demo", "Admin Demo");
}
async function handleLogin(ev) {
  ev.preventDefault();
  var errBox = $("loginError");
  errBox.hidden = true;
  if (!firebaseConfigured()) {
    errBox.textContent = "Firebase belum dikonfigurasi. Isi config.js, atau gunakan mode demo.";
    errBox.hidden = false;
    return;
  }
  var email = $("loginEmail").value.trim();
  var password = $("loginPassword").value;
  if (!email || !password) {
    errBox.textContent = "Isi email dan kata sandi admin.";
    errBox.hidden = false;
    return;
  }
  var btn = $("loginSubmit");
  btn.disabled = true;
  btn.textContent = "Memeriksa…";
  try {
    var fb = await initFirebase();
    var cred = await fb.signIn(fb.auth, email, password);
    enterApp("firebase", cred.user.email || email);
    subscribeFirestore();
  } catch (err) {
    errBox.textContent = "Gagal masuk: " + friendlyError(err);
    errBox.hidden = false;
  } finally {
    btn.disabled = false;
    btn.textContent = "Masuk sebagai admin";
  }
}
async function handleSocialLogin(providerName) {
  var errBox = $("loginError");
  errBox.hidden = true;
  if (!firebaseConfigured()) {
    errBox.textContent = "Firebase belum dikonfigurasi. Isi config.js, atau gunakan mode demo.";
    errBox.hidden = false;
    return;
  }
  var btns = [$("googleLoginBtn"), $("facebookLoginBtn")];
  btns.forEach(function (b) { b.disabled = true; });
  try {
    var fb = await initFirebase();
    var provider;
    if (providerName === "facebook") {
      provider = new fb.FacebookAuthProvider();
      provider.addScope("email");
      provider.addScope("public_profile");
    } else {
      provider = new fb.GoogleAuthProvider();
      provider.setCustomParameters({ prompt: "select_account" });
    }
    var cred = await fb.signInPopup(fb.auth, provider);
    if (!cred.user.email) {
      // Security Rules mengenali admin dari email; tanpa email panel tidak
      // bisa memastikan hak admin, jadi sesi langsung ditutup lagi.
      try { await fb.signOut(fb.auth); } catch (e) { /* abaikan */ }
      errBox.textContent = "Login berhasil, tetapi email akun tidak terbaca sehingga hak admin tidak bisa diperiksa. " +
        "Gunakan login Google (Gmail) atau email/kata sandi, dan pastikan emailnya terdaftar sebagai admin di Security Rules.";
      errBox.hidden = false;
      return;
    }
    enterApp("firebase", cred.user.email);
    subscribeFirestore();
  } catch (err) {
    errBox.textContent = "Gagal masuk: " + friendlyError(err);
    errBox.hidden = false;
  } finally {
    btns.forEach(function (b) { b.disabled = false; });
  }
}
async function handleLogout() {
  state.unsub.forEach(function (fn) { try { fn(); } catch (e) {} });
  state.unsub = [];
  if (state.mode === "firebase" && state.fb) {
    try { await state.fb.signOut(state.fb.auth); } catch (e) { /* tetap keluar lokal */ }
  }
  state.mode = null;
  state.reports = [];
  state.privateById = {};
  state.users = [];
  $("appView").hidden = true;
  $("loginView").hidden = false;
  toast("Anda sudah keluar.");
}

/* ---------------- navigasi & render utama ---------------- */
var PAGE_META = {
  dashboard: ["Dashboard", "Ringkasan laporan bencana se-Indonesia"],
  antrean: ["Antrean Verifikasi", "Laporan yang menunggu pemeriksaan admin"],
  laporan: ["Kelola Laporan", "Semua laporan, filter, dan ubah status"],
  kontributor: ["Kontributor", "Level, jumlah laporan, dan status akun kontributor"]
};
function showPage(page) {
  state.page = page;
  ["dashboard", "antrean", "laporan", "kontributor"].forEach(function (p) {
    $("page-" + p).hidden = p !== page;
  });
  document.querySelectorAll(".nav-item").forEach(function (btn) {
    btn.classList.toggle("is-active", btn.getAttribute("data-page") === page);
  });
  $("pageTitle").textContent = PAGE_META[page][0];
  $("pageSubtitle").textContent = PAGE_META[page][1];
  closeSidebar();
  if (page === "dashboard") requestAnimationFrame(renderMap);
}
function closeSidebar() {
  $("sidebar").classList.remove("open");
  $("sidebarScrim").hidden = true;
}
function sortedReports() {
  return state.reports.slice().sort(function (a, b) { return (b.createdAt || 0) - (a.createdAt || 0); });
}
function renderAll() {
  if (!state.mode) return;
  renderDashboard();
  renderQueue();
  renderReports();
  renderContributors();
  var queue = state.reports.filter(function (r) { return r.status === "Menunggu"; }).length;
  var badge = $("queueBadge");
  badge.textContent = queue;
  badge.hidden = queue === 0;
}

/* ---------------- dashboard ---------------- */
function renderDashboard() {
  var reports = state.reports;
  var byStatus = {};
  STATUSES.forEach(function (s) { byStatus[s] = 0; });
  reports.forEach(function (r) { if (byStatus[r.status] != null) byStatus[r.status]++; });
  var berat = reports.filter(function (r) { return r.severity === "Berat"; }).length;
  var cards = [
    { label: "Total Laporan", value: reports.length, hint: "semua status", dot: "dot-indigo", action: "all" },
    { label: "Menunggu Verifikasi", value: byStatus["Menunggu"], hint: "perlu diperiksa admin", dot: "dot-sedang", action: "antrean" },
    { label: "Terverifikasi", value: byStatus["Terverifikasi"], hint: "sudah lolos verifikasi", dot: "dot-indigo", action: "Terverifikasi" },
    { label: "Ditangani", value: byStatus["Ditangani"], hint: "sedang ditindaklanjuti", dot: "dot-teal", action: "Ditangani" },
    { label: "Selesai", value: byStatus["Selesai"], hint: "penanganan selesai", dot: "dot-ringan", action: "Selesai" },
    { label: "Keparahan Berat", value: berat, hint: "prioritas tertinggi", dot: "dot-berat", action: "berat" }
  ];
  $("statGrid").innerHTML = cards.map(function (c) {
    return '<button type="button" class="stat-card" data-stat-action="' + esc(c.action) + '">' +
      '<span class="stat-label"><i class="dot ' + c.dot + '"></i>' + esc(c.label) + "</span>" +
      '<span class="stat-value" style="display:block">' + c.value + "</span>" +
      '<span class="stat-hint">' + esc(c.hint) + "</span></button>";
  }).join("");
  document.querySelectorAll("[data-stat-action]").forEach(function (btn) {
    btn.addEventListener("click", function () {
      var a = btn.getAttribute("data-stat-action");
      if (a === "antrean") { showPage("antrean"); return; }
      $("filterStatus").value = STATUSES.indexOf(a) >= 0 ? a : "";
      $("filterSearch").value = a === "berat" ? "" : $("filterSearch").value;
      if (a === "berat") { $("filterSearch").value = ""; }
      showPage("laporan");
      renderReports(a === "berat" ? "Berat" : null);
    });
  });
  renderTypeChart();
  renderTimeChart();
  renderRegionTable();
  renderMap();
}
function renderTypeChart() {
  var counts = {};
  state.reports.forEach(function (r) { counts[r.type] = (counts[r.type] || 0) + 1; });
  var rows = Object.keys(counts).map(function (t) { return { type: t, n: counts[t] }; })
    .sort(function (a, b) { return b.n - a.n; });
  if (!rows.length) { $("typeChart").innerHTML = '<p class="muted">Belum ada data.</p>'; return; }
  var max = rows[0].n;
  $("typeChart").innerHTML = rows.map(function (row, i) {
    var pct = Math.round(row.n / max * 100);
    return '<div class="bar-row"><span class="bar-label" title="' + esc(row.type) + '">' + esc(row.type) + "</span>" +
      '<span class="bar-track"><span class="bar-fill' + (i % 2 ? " amber" : "") +
      '" style="display:block;width:' + pct + '%"></span></span>' +
      '<span class="bar-count">' + row.n + "</span></div>";
  }).join("");
}
function renderTimeChart() {
  var days = state.timeDays;
  var buckets = [];
  var today = new Date(); today.setHours(0, 0, 0, 0);
  for (var i = days - 1; i >= 0; i--) {
    var d = new Date(today.getTime() - i * 86400000);
    buckets.push({ date: d, n: 0 });
  }
  var start = buckets[0].date.getTime();
  state.reports.forEach(function (r) {
    var t = Number(r.createdAt || 0);
    if (t >= start) {
      var idx = Math.floor((new Date(t).setHours(0, 0, 0, 0) - start) / 86400000);
      if (buckets[idx]) buckets[idx].n++;
    }
  });
  var max = Math.max(1, Math.max.apply(null, buckets.map(function (b) { return b.n; })));
  var W = 640, H = 210, padB = 30, padT = 18, padX = 8;
  var chartH = H - padB - padT;
  var slot = (W - padX * 2) / days;
  var barW = Math.max(4, Math.min(44, slot * 0.62));
  var labelEvery = days <= 7 ? 1 : 5;
  var svg = '<svg viewBox="0 0 ' + W + " " + H + '" width="100%" role="img" aria-label="Grafik laporan ' + days + ' hari terakhir">';
  [0.25, 0.5, 0.75, 1].forEach(function (f) {
    var y = padT + chartH * (1 - f);
    svg += '<line x1="' + padX + '" y1="' + y + '" x2="' + (W - padX) + '" y2="' + y +
      '" stroke="currentColor" stroke-opacity="0.12" stroke-width="1"/>';
  });
  buckets.forEach(function (b, i) {
    var h = b.n / max * chartH;
    var x = padX + slot * i + (slot - barW) / 2;
    var y = padT + chartH - h;
    var isToday = i === buckets.length - 1;
    svg += '<rect x="' + x.toFixed(1) + '" y="' + y.toFixed(1) + '" width="' + barW.toFixed(1) +
      '" height="' + Math.max(h, b.n ? 3 : 0).toFixed(1) + '" rx="4" fill="' +
      (isToday ? "#F59E0B" : "#4F46E5") + '"><title>' +
      esc(b.date.toLocaleDateString("id-ID", { day: "numeric", month: "short", year: "numeric" })) +
      ": " + b.n + " laporan</title></rect>";
    if (days <= 7 || b.n > 0) {
      svg += '<text x="' + (x + barW / 2).toFixed(1) + '" y="' + (y - 5).toFixed(1) +
        '" text-anchor="middle" font-size="12" font-weight="700" fill="currentColor">' + b.n + "</text>";
    }
    if (i % labelEvery === 0 || i === buckets.length - 1) {
      svg += '<text x="' + (x + barW / 2).toFixed(1) + '" y="' + (H - 8) +
        '" text-anchor="middle" font-size="11" fill="currentColor" opacity="0.65">' +
        esc(b.date.toLocaleDateString("id-ID", { day: "numeric", month: "short" })) + "</text>";
    }
  });
  svg += "</svg>";
  $("timeChart").innerHTML = svg;
  var total = buckets.reduce(function (s, b) { return s + b.n; }, 0);
  $("timeChartNote").textContent = total + " laporan dalam " + days + " hari terakhir (batang amber = hari ini).";
}
function renderRegionTable() {
  var map = {};
  state.reports.forEach(function (r) {
    var p = provinceOf(r.region);
    if (!map[p]) map[p] = { region: p, total: 0, waiting: 0, berat: 0 };
    map[p].total++;
    if (r.status === "Menunggu") map[p].waiting++;
    if (r.severity === "Berat") map[p].berat++;
  });
  var rows = Object.keys(map).map(function (k) { return map[k]; })
    .sort(function (a, b) { return b.total - a.total; });
  var total = state.reports.length || 1;
  $("regionTable").querySelector("tbody").innerHTML = rows.length ? rows.map(function (row) {
    return "<tr><td><strong>" + esc(row.region) + '</strong></td><td class="num">' + row.total +
      '</td><td class="num">' + row.waiting + '</td><td class="num">' + row.berat +
      '</td><td class="num">' + Math.round(row.total / total * 100) + "%</td></tr>";
  }).join("") : '<tr><td colspan="5" class="empty">Belum ada data wilayah.</td></tr>';
}

/* ---------------- peta OSM manual ---------------- */
function project(lat, lon, zoom) {
  var size = 256 * Math.pow(2, zoom);
  var x = (lon + 180) / 360 * size;
  var sin = Math.sin(lat * Math.PI / 180);
  sin = Math.max(-0.9999, Math.min(0.9999, sin));
  var y = (0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)) * size;
  return { x: x, y: y };
}
function unproject(x, y, zoom) {
  var size = 256 * Math.pow(2, zoom);
  var lon = x / size * 360 - 180;
  var n = Math.PI - 2 * Math.PI * y / size;
  var lat = 180 / Math.PI * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n)));
  return { lat: lat, lon: lon };
}
function pinSvg(color) {
  return '<svg viewBox="0 0 30 38" width="30" height="38" aria-hidden="true">' +
    '<path d="M15 37C15 37 2 21 2 13a13 13 0 1 1 26 0c0 8-13 24-13 24z" fill="' + color +
    '" stroke="#fff" stroke-width="2"/><circle cx="15" cy="13" r="5.5" fill="#fff"/></svg>';
}
function renderMap() {
  var wrap = $("mapWrap");
  if (!wrap || $("page-dashboard").hidden) return;
  var w = wrap.clientWidth, h = wrap.clientHeight;
  if (!w || !h) return;
  var z = mapState.zoom;
  var center = project(mapState.lat, mapState.lon, z);
  var left = center.x - w / 2, top = center.y - h / 2;
  var maxTile = Math.pow(2, z);
  var tx0 = Math.floor(left / 256), tx1 = Math.floor((left + w) / 256);
  var ty0 = Math.floor(top / 256), ty1 = Math.floor((top + h) / 256);
  var tiles = "";
  for (var tx = tx0; tx <= tx1; tx++) {
    for (var ty = ty0; ty <= ty1; ty++) {
      if (ty < 0 || ty >= maxTile) continue;
      var wrappedX = ((tx % maxTile) + maxTile) % maxTile;
      tiles += '<img alt="" draggable="false" src="https://tile.openstreetmap.org/' + z + "/" +
        wrappedX + "/" + ty + '.png" style="left:' + Math.round(tx * 256 - left) +
        "px;top:" + Math.round(ty * 256 - top) + 'px">';
    }
  }
  $("mapTiles").innerHTML = tiles;
  var pins = "";
  state.reports.forEach(function (r) {
    var lat = Number(r.objectLat), lon = Number(r.objectLon);
    if (!isFinite(lat) || !isFinite(lon)) return;
    var p = project(lat, lon, z);
    var px = p.x - left, py = p.y - top;
    if (px < -40 || px > w + 40 || py < -50 || py > h + 20) return;
    pins += '<button type="button" class="map-pin" data-pin-id="' + esc(r.id) +
      '" title="' + esc(typeLabel(r) + " — " + (r.region || "")) +
      '" aria-label="Detail laporan ' + esc(typeLabel(r)) + " di " + esc(r.region || "") +
      '" style="left:' + Math.round(px) + "px;top:" + Math.round(py) + 'px">' +
      pinSvg(SEVERITY_COLORS[r.severity] || "#F59E0B") + "</button>";
  });
  $("mapPins").innerHTML = pins;
  document.querySelectorAll("[data-pin-id]").forEach(function (btn) {
    btn.addEventListener("pointerdown", function (ev) { ev.stopPropagation(); });
    btn.addEventListener("click", function () { openDetail(btn.getAttribute("data-pin-id")); });
  });
}
function initMapPan() {
  var wrap = $("mapWrap");
  var dragging = null;
  wrap.addEventListener("pointerdown", function (ev) {
    if (ev.target.closest(".map-controls") || ev.target.closest(".map-attrib")) return;
    dragging = { x: ev.clientX, y: ev.clientY, lat: mapState.lat, lon: mapState.lon };
    wrap.classList.add("dragging");
    wrap.setPointerCapture(ev.pointerId);
  });
  wrap.addEventListener("pointermove", function (ev) {
    if (!dragging) return;
    var start = project(dragging.lat, dragging.lon, mapState.zoom);
    var next = unproject(start.x - (ev.clientX - dragging.x), start.y - (ev.clientY - dragging.y), mapState.zoom);
    mapState.lat = Math.max(-60, Math.min(75, next.lat));
    mapState.lon = next.lon;
    renderMap();
  });
  ["pointerup", "pointercancel"].forEach(function (name) {
    wrap.addEventListener(name, function () {
      dragging = null;
      wrap.classList.remove("dragging");
    });
  });
  $("zoomInBtn").addEventListener("click", function () {
    mapState.zoom = Math.min(14, mapState.zoom + 1); renderMap();
  });
  $("zoomOutBtn").addEventListener("click", function () {
    mapState.zoom = Math.max(4, mapState.zoom - 1); renderMap();
  });
  $("mapResetBtn").addEventListener("click", function () {
    mapState = { lat: -2.6, lon: 117.5, zoom: 5 }; renderMap();
  });
}

/* ---------------- antrean verifikasi ---------------- */
function coordText(lat, lon) {
  var a = Number(lat), b = Number(lon);
  if (!isFinite(a) || !isFinite(b)) return "-";
  return a.toFixed(5) + ", " + b.toFixed(5);
}
function renderQueue() {
  var queue = sortedReports().filter(function (r) { return r.status === "Menunggu"; });
  $("queueCount").textContent = queue.length + " laporan menunggu";
  if (!queue.length) {
    $("queueList").innerHTML = '<div class="empty">Antrean kosong — semua laporan sudah diverifikasi. 🎉</div>';
    return;
  }
  $("queueList").innerHTML = queue.map(function (r) {
    return '<article class="queue-item">' + photoHtml(r, "queue-photo") +
      '<div class="queue-main">' +
        '<div class="queue-title"><strong>' + esc(typeLabel(r)) + "</strong>" +
          severityChip(r.severity) + statusChip(r.status) + "</div>" +
        '<p class="queue-desc">' + esc(r.description || "-") + "</p>" +
        '<div class="queue-meta">' +
          "<span>📍 " + esc(r.region || "-") + " · objek (estimasi): " + coordText(r.objectLat, r.objectLon) + "</span>" +
          "<span>👤 Pelapor: " + esc(r.reporterName || "-") + " · posisi pelapor (khusus admin): " +
            coordText(r.reporterLat, r.reporterLon) + "</span>" +
          "<span>🕒 " + esc(fmtDate(r.createdAt)) + " (" + esc(fmtAgo(r.createdAt)) + ")" +
            (r.affectedCount ? " · terdampak: ±" + esc(r.affectedCount) + " orang" : "") + "</span>" +
          (r.urgentNeeds ? "<span>🆘 Kebutuhan mendesak: " + esc(r.urgentNeeds) + "</span>" : "") +
        "</div>" +
        '<div class="queue-actions">' +
          '<button type="button" class="btn btn-green btn-sm" data-verify-id="' + esc(r.id) + '">✓ Verifikasi</button>' +
          '<button type="button" class="btn btn-outline btn-sm" data-detail-id="' + esc(r.id) + '">Lihat detail</button>' +
          '<button type="button" class="btn btn-danger btn-sm" data-reject-id="' + esc(r.id) + '">Tolak &amp; hapus</button>' +
        "</div>" +
      "</div></article>";
  }).join("");
  bindReportButtons($("queueList"));
}
function bindReportButtons(root) {
  root.querySelectorAll("[data-verify-id]").forEach(function (btn) {
    btn.addEventListener("click", function () {
      guard(updateReportStatus(btn.getAttribute("data-verify-id"), "Terverifikasi"));
    });
  });
  root.querySelectorAll("[data-detail-id]").forEach(function (btn) {
    btn.addEventListener("click", function () { openDetail(btn.getAttribute("data-detail-id")); });
  });
  root.querySelectorAll("[data-reject-id]").forEach(function (btn) {
    btn.addEventListener("click", async function () {
      var id = btn.getAttribute("data-reject-id");
      var ok = await askConfirm("Tolak & hapus laporan?",
        "Laporan ini akan dihapus permanen dan tidak tampil lagi di aplikasi. Tindakan ini tidak bisa dibatalkan.",
        "Ya, tolak & hapus");
      if (ok) guard(deleteReport(id));
    });
  });
  root.querySelectorAll("[data-delete-id]").forEach(function (btn) {
    btn.addEventListener("click", async function () {
      var id = btn.getAttribute("data-delete-id");
      var ok = await askConfirm("Hapus laporan?",
        "Laporan ini akan dihapus permanen. Tindakan ini tidak bisa dibatalkan.", "Ya, hapus");
      if (ok) { closeDetail(); guard(deleteReport(id)); }
    });
  });
}

/* ---------------- kelola laporan ---------------- */
function fillFilterOptions() {
  var typeSel = $("filterType"), statusSel = $("filterStatus"), regionSel = $("filterRegion");
  var curType = typeSel.value, curStatus = statusSel.value, curRegion = regionSel.value;
  typeSel.innerHTML = '<option value="">Semua jenis</option>' + TYPES.map(function (t) {
    return '<option value="' + esc(t) + '">' + esc(t) + "</option>";
  }).join("");
  statusSel.innerHTML = '<option value="">Semua status</option>' + STATUSES.map(function (s) {
    return '<option value="' + esc(s) + '">' + esc(s) + "</option>";
  }).join("");
  var regions = [];
  state.reports.forEach(function (r) {
    var p = provinceOf(r.region);
    if (regions.indexOf(p) < 0) regions.push(p);
  });
  regions.sort();
  regionSel.innerHTML = '<option value="">Semua wilayah</option>' + regions.map(function (p) {
    return '<option value="' + esc(p) + '">' + esc(p) + "</option>";
  }).join("");
  typeSel.value = curType; statusSel.value = curStatus; regionSel.value = curRegion;
}
function renderReports(severityFilter) {
  fillFilterOptions();
  var q = $("filterSearch").value.trim().toLowerCase();
  var type = $("filterType").value;
  var status = $("filterStatus").value;
  var region = $("filterRegion").value;
  var rows = sortedReports().filter(function (r) {
    if (type && r.type !== type) return false;
    if (status && r.status !== status) return false;
    if (region && provinceOf(r.region) !== region) return false;
    if (severityFilter && r.severity !== severityFilter) return false;
    if (q) {
      var hay = [r.description, r.reporterName, r.region, r.type, r.typeOther, r.urgentNeeds]
        .join(" ").toLowerCase();
      if (hay.indexOf(q) < 0) return false;
    }
    return true;
  });
  $("reportCount").textContent = "Menampilkan " + rows.length + " dari " + state.reports.length + " laporan" +
    (severityFilter ? " (keparahan " + severityFilter + ")" : "") + ".";
  $("reportEmpty").hidden = rows.length > 0;
  $("reportTable").querySelector("tbody").innerHTML = rows.map(function (r) {
    var options = STATUSES.map(function (s) {
      return '<option value="' + esc(s) + '"' + (s === r.status ? " selected" : "") + ">" + esc(s) + "</option>";
    }).join("");
    return "<tr>" +
      '<td><div class="report-cell">' + photoHtml(r, "report-thumb") +
        '<div><div class="report-desc">' + esc(r.description || "-") + "</div>" +
        '<div class="muted small">' + esc(r.id) + "</div></div></div></td>" +
      "<td>" + esc(typeLabel(r)) + "</td>" +
      "<td>" + severityChip(r.severity) + "</td>" +
      "<td>" + esc(r.region || "-") + "</td>" +
      "<td>" + esc(r.reporterName || "-") + "</td>" +
      '<td><div>' + esc(fmtAgo(r.createdAt)) + '</div><div class="muted small">' + esc(fmtDate(r.createdAt)) + "</div></td>" +
      '<td><select class="status-select" data-status-id="' + esc(r.id) +
        '" aria-label="Ubah status laporan">' + options + "</select></td>" +
      '<td class="num"><div class="row-actions">' +
        '<button type="button" class="btn btn-outline btn-sm" data-detail-id="' + esc(r.id) + '">Detail</button>' +
        '<button type="button" class="btn btn-danger btn-sm" data-delete-id="' + esc(r.id) + '">Hapus</button>' +
      "</div></td></tr>";
  }).join("");
  var tbody = $("reportTable").querySelector("tbody");
  bindReportButtons(tbody);
  tbody.querySelectorAll("[data-status-id]").forEach(function (sel) {
    sel.addEventListener("change", function () {
      guard(updateReportStatus(sel.getAttribute("data-status-id"), sel.value));
    });
  });
}

/* ---------------- kontributor ---------------- */
function contributorStats() {
  var stats = {};
  state.users.forEach(function (u) { stats[u.id] = { user: u, total: 0, verified: 0 }; });
  state.reports.forEach(function (r) {
    if (!stats[r.reporterId]) {
      stats[r.reporterId] = {
        user: { id: r.reporterId, name: r.reporterName || r.reporterId, email: "", provider: "", disabled: false },
        total: 0, verified: 0
      };
    }
    stats[r.reporterId].total++;
    if (isVerified(r)) stats[r.reporterId].verified++;
  });
  return Object.keys(stats).map(function (k) { return stats[k]; })
    .sort(function (a, b) { return b.verified - a.verified || b.total - a.total; });
}
function renderContributors() {
  var rows = contributorStats();
  $("contributorCount").textContent = rows.length + " kontributor";
  $("contributorEmpty").hidden = rows.length > 0;
  $("contributorTable").querySelector("tbody").innerHTML = rows.map(function (row) {
    var u = row.user;
    var known = state.users.some(function (x) { return x.id === u.id; });
    return "<tr>" +
      "<td><strong>" + esc(u.name || "-") + '</strong><div class="muted small">' + esc(u.email || u.id) + "</div></td>" +
      "<td>" + esc(u.provider || "-") + "</td>" +
      '<td class="num">' + row.total + "</td>" +
      '<td class="num">' + row.verified + "</td>" +
      '<td><span class="chip chip-level">' + esc(levelOf(row.verified)) + "</span></td>" +
      "<td>" + (u.disabled
        ? '<span class="chip chip-off">Nonaktif</span>'
        : '<span class="chip chip-on">Aktif</span>') + "</td>" +
      '<td class="num">' + (known
        ? '<button type="button" class="btn btn-sm ' + (u.disabled ? "btn-green" : "btn-outline") +
          '" data-toggle-user="' + esc(u.id) + '" data-disabled="' + (u.disabled ? "0" : "1") + '">' +
          (u.disabled ? "Aktifkan" : "Nonaktifkan") + "</button>"
        : '<span class="muted small">tanpa akun tercatat</span>') + "</td></tr>";
  }).join("");
  $("contributorTable").querySelectorAll("[data-toggle-user]").forEach(function (btn) {
    btn.addEventListener("click", async function () {
      var id = btn.getAttribute("data-toggle-user");
      var disable = btn.getAttribute("data-disabled") === "1";
      if (disable) {
        var ok = await askConfirm("Nonaktifkan kontributor?",
          "Kontributor ditandai nonaktif (disabled) pada datanya. Laporan lamanya tetap tampil; pengaktifan kembali bisa dilakukan kapan saja.",
          "Ya, nonaktifkan");
        if (!ok) return;
      }
      guard(setUserDisabled(id, disable));
    });
  });
}

/* ---------------- detail laporan ---------------- */
function openDetail(id) {
  var r = state.reports.filter(function (x) { return x.id === id; })[0];
  if (!r) { toast("Laporan tidak ditemukan (mungkin sudah dihapus)."); return; }
  state.detailId = id;
  $("detailTitle").textContent = typeLabel(r);
  var fields = [
    ["Status", statusChip(r.status)],
    ["Keparahan", severityChip(r.severity)],
    ["Wilayah", esc(r.region || "-")],
    ["Waktu laporan", esc(fmtDate(r.createdAt)) + " (" + esc(fmtAgo(r.createdAt)) + ")"],
    ["Pelapor", esc(r.reporterName || "-")],
    ["Kontak pelapor", esc(r.contact || "-")],
    ["Jumlah terdampak", r.affectedCount ? "±" + esc(r.affectedCount) + " orang" : "-"],
    ["Kebutuhan mendesak", esc(r.urgentNeeds || "-")],
    ["Posisi objek bencana (estimasi, publik)", coordText(r.objectLat, r.objectLon)],
    ["Posisi pelapor (khusus admin)", coordText(r.reporterLat, r.reporterLon)],
    ["Jarak pelapor → objek", r.distanceM != null && r.distanceM !== "" ? esc(r.distanceM) + " m" : "-"],
    ["Arah (bearing)", r.bearingDeg != null && r.bearingDeg !== "" ? esc(r.bearingDeg) + "°" : "-"],
    ["ID laporan", esc(r.id)]
  ];
  var mapsLink = isFinite(Number(r.objectLat)) && isFinite(Number(r.objectLon))
    ? '<a href="https://www.openstreetmap.org/?mlat=' + encodeURIComponent(r.objectLat) +
      "&mlon=" + encodeURIComponent(r.objectLon) + '#map=15/' + encodeURIComponent(r.objectLat) +
      "/" + encodeURIComponent(r.objectLon) + '" target="_blank" rel="noopener">Buka posisi objek di OpenStreetMap ↗</a>'
    : "";
  $("detailBody").innerHTML =
    (r.photoUrl
      ? '<img class="detail-photo" src="' + esc(r.photoUrl) + '" alt="Foto laporan ' + esc(typeLabel(r)) + '">'
      : '<div class="detail-photo-ph" style="background:' + typeColor(r.type) + '">' + esc(typeLabel(r)) +
        '<span style="display:block;font-size:.9rem;font-weight:600;opacity:.9">tidak ada foto</span></div>') +
    '<div class="chip-row">' + statusChip(r.status) + severityChip(r.severity) +
      '<span class="chip chip-terverifikasi">' + esc(typeLabel(r)) + "</span></div>" +
    '<p style="margin:1rem 0 0">' + esc(r.description || "-") + "</p>" +
    '<div class="detail-grid">' + fields.map(function (f) {
      return '<div class="detail-field"><div class="k">' + esc(f[0]) + '</div><div class="v">' + f[1] + "</div></div>";
    }).join("") + "</div>" +
    (mapsLink ? "<p>" + mapsLink + "</p>" : "") +
    '<div class="detail-note">Privasi: publik hanya melihat posisi objek bencana. Posisi persis pelapor di atas hanya untuk admin/verifikator — jangan dibagikan.</div>';
  var options = STATUSES.map(function (s) {
    return '<option value="' + esc(s) + '"' + (s === r.status ? " selected" : "") + ">" + esc(s) + "</option>";
  }).join("");
  $("detailFoot").innerHTML =
    '<label class="muted small" for="detailStatusSelect" style="margin-right:auto">Ubah status: ' +
      '<select id="detailStatusSelect" class="status-select">' + options + "</select></label>" +
    (r.status === "Menunggu"
      ? '<button type="button" class="btn btn-green" id="detailVerifyBtn">✓ Verifikasi</button>' : "") +
    '<button type="button" class="btn btn-danger" id="detailDeleteBtn">Hapus</button>' +
    '<button type="button" class="btn btn-outline" id="detailCloseBtn2">Tutup</button>';
  $("detailModal").hidden = false;
  $("detailStatusSelect").addEventListener("change", function () {
    guard(updateReportStatus(id, this.value).then(function () { openDetail(id); }));
  });
  var verifyBtn = $("detailVerifyBtn");
  if (verifyBtn) verifyBtn.addEventListener("click", function () {
    guard(updateReportStatus(id, "Terverifikasi").then(function () { openDetail(id); }));
  });
  $("detailDeleteBtn").addEventListener("click", async function () {
    var ok = await askConfirm("Hapus laporan?",
      "Laporan ini akan dihapus permanen. Tindakan ini tidak bisa dibatalkan.", "Ya, hapus");
    if (ok) { closeDetail(); guard(deleteReport(id)); }
  });
  $("detailCloseBtn2").addEventListener("click", closeDetail);
}
function closeDetail() {
  $("detailModal").hidden = true;
  state.detailId = null;
}

/* ---------------- ekspor CSV ---------------- */
function csvCell(v) {
  var s = String(v == null ? "" : v);
  return '"' + s.replace(/"/g, '""') + '"';
}
function exportCsv() {
  if (!state.reports.length) { toast("Tidak ada laporan untuk diekspor."); return; }
  var header = ["id", "jenis", "jenis_lainnya", "keparahan", "status", "keterangan",
    "jumlah_terdampak", "kebutuhan_mendesak", "kontak", "foto_url", "pelapor_id",
    "pelapor_nama", "pelapor_lat", "pelapor_lon", "objek_lat", "objek_lon",
    "jarak_m", "bearing_derajat", "wilayah", "dibuat_pada", "dibuat_millis"];
  var lines = [header.join(",")];
  sortedReports().forEach(function (r) {
    lines.push([r.id, r.type, r.typeOther, r.severity, r.status, r.description,
      r.affectedCount, r.urgentNeeds, r.contact, r.photoUrl, r.reporterId,
      r.reporterName, r.reporterLat, r.reporterLon, r.objectLat, r.objectLon,
      r.distanceM, r.bearingDeg, r.region,
      r.createdAt ? new Date(Number(r.createdAt)).toISOString() : "", r.createdAt
    ].map(csvCell).join(","));
  });
  var blob = new Blob(["\uFEFF" + lines.join("\r\n")], { type: "text/csv;charset=utf-8" });
  var url = URL.createObjectURL(blob);
  var a = document.createElement("a");
  var stamp = new Date().toISOString().slice(0, 10);
  a.href = url;
  a.download = "tabena-laporan-" + stamp + ".csv";
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(function () { URL.revokeObjectURL(url); }, 2000);
  toast(state.reports.length + " laporan diekspor ke CSV.");
}

/* ---------------- inisialisasi ---------------- */
function init() {
  // mode gelap (tersimpan)
  var dark = false;
  try { dark = localStorage.getItem("tabena-admin-dark") === "1"; } catch (e) {}
  document.body.classList.toggle("dark", dark);
  $("darkToggle").checked = dark;
  $("darkToggle").addEventListener("change", function () {
    document.body.classList.toggle("dark", this.checked);
    try { localStorage.setItem("tabena-admin-dark", this.checked ? "1" : "0"); } catch (e) {}
  });

  // tampilan login sesuai konfigurasi
  if (firebaseConfigured()) {
    $("demoBanner").hidden = true;
    $("loginNote").textContent = "Firebase terhubung ke proyek " + (window.TABENA_CONFIG.projectId || "") +
      ". Mode demo tetap tersedia untuk mencoba panel tanpa mengubah data asli.";
  } else {
    $("demoBanner").hidden = false;
    $("loginEmail").disabled = true;
    $("loginPassword").disabled = true;
    $("loginSubmit").disabled = true;
    $("googleLoginBtn").disabled = true;
    $("facebookLoginBtn").disabled = true;
    $("loginNote").textContent = "Login admin (email/kata sandi, Google, Facebook) aktif setelah config.js diisi dengan konfigurasi Firebase Anda.";
  }
  $("loginForm").addEventListener("submit", handleLogin);
  $("googleLoginBtn").addEventListener("click", function () { handleSocialLogin("google"); });
  $("facebookLoginBtn").addEventListener("click", function () { handleSocialLogin("facebook"); });
  $("demoLoginBtn").addEventListener("click", enterDemo);
  $("logoutBtn").addEventListener("click", function () { guard(handleLogout()); });
  $("resetDemoBtn").addEventListener("click", async function () {
    var ok = await askConfirm("Reset data demo?",
      "Semua perubahan pada data demo di peramban ini akan dikembalikan ke data contoh awal.",
      "Ya, reset");
    if (!ok) return;
    try { localStorage.removeItem(DEMO_KEY); } catch (e) {}
    var data = loadDemo();
    state.reports = data.reports;
    state.users = data.users;
    renderAll();
    toast("Data demo direset ke contoh awal.");
  });

  // navigasi
  document.querySelectorAll(".nav-item").forEach(function (btn) {
    btn.addEventListener("click", function () { showPage(btn.getAttribute("data-page")); });
  });
  $("menuBtn").addEventListener("click", function () {
    $("sidebar").classList.add("open");
    $("sidebarScrim").hidden = false;
  });
  $("sidebarScrim").addEventListener("click", closeSidebar);

  // dashboard: rentang waktu
  document.querySelectorAll(".seg-btn").forEach(function (btn) {
    btn.addEventListener("click", function () {
      state.timeDays = Number(btn.getAttribute("data-days")) || 7;
      document.querySelectorAll(".seg-btn").forEach(function (b) {
        b.classList.toggle("is-active", b === btn);
      });
      renderTimeChart();
    });
  });
  initMapPan();
  var resizeTimer = null;
  window.addEventListener("resize", function () {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(renderMap, 150);
  });

  // filter laporan
  ["filterSearch", "filterType", "filterStatus", "filterRegion"].forEach(function (id) {
    $(id).addEventListener("input", function () { renderReports(); });
    $(id).addEventListener("change", function () { renderReports(); });
  });
  $("filterResetBtn").addEventListener("click", function () {
    $("filterSearch").value = "";
    $("filterType").value = "";
    $("filterStatus").value = "";
    $("filterRegion").value = "";
    renderReports();
    toast("Filter direset.");
  });

  // ekspor & modal
  $("exportCsvBtn").addEventListener("click", exportCsv);
  $("detailCloseBtn").addEventListener("click", closeDetail);
  $("detailModal").addEventListener("click", function (ev) {
    if (ev.target === this) closeDetail();
  });
  $("confirmCancelBtn").addEventListener("click", function () { closeConfirm(false); });
  $("confirmOkBtn").addEventListener("click", function () { closeConfirm(true); });
  document.addEventListener("keydown", function (ev) {
    if (ev.key === "Escape") {
      if (!$("confirmModal").hidden) closeConfirm(false);
      else if (!$("detailModal").hidden) closeDetail();
      else closeSidebar();
    }
  });

  // bila Firebase terkonfigurasi dan sesi admin masih aktif, langsung masuk
  if (firebaseConfigured()) {
    initFirebase().then(function (fb) {
      fb.onAuth(fb.auth, function (user) {
        if (user && state.mode !== "firebase") {
          enterApp("firebase", user.email || "Admin");
          subscribeFirestore();
        }
      });
    }).catch(function (err) {
      console.error(err);
      var errBox = $("loginError");
      errBox.textContent = "Gagal memuat Firebase SDK: " + friendlyError(err) +
        " Periksa koneksi dan isi config.js, atau gunakan mode demo.";
      errBox.hidden = false;
    });
  }
}
document.addEventListener("DOMContentLoaded", init);
