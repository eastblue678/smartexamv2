/* Dipakai halaman login (index.html) dan dashboard guru (guru.html). */

// Kunci penyimpanan terpisah, supaya login guru tidak mengubah
// permintaan halaman siswa (anon) menjadi 'authenticated' di browser yang sama.
const guruDb = supabase.createClient(CONFIG.SUPABASE_URL, CONFIG.SUPABASE_ANON_KEY, {
    auth: { storageKey: 'smartexam-guru' }
});

// Sekolah masuk dengan NPSN. Supabase Auth mewajibkan email, jadi dibuatkan
// alamat dummy dari NPSN. Tidak ada email yang dikirim ke alamat ini.
// Jangan diubah setelah ada akun terdaftar.
const LOGIN_DOMAIN = 'smartexam.id';
const loginEmail = npsn => `${npsn}@${LOGIN_DOMAIN}`;

// Nomor layanan untuk tautan wa.me (format internasional, tanpa +).
const ADMIN_WHATSAPP = '6285604666992';
const waLink = lines =>
    `https://wa.me/${ADMIN_WHATSAPP}?text=${encodeURIComponent(lines.join('\n'))}`;

function friendlyError(error) {
    const text = String(error?.message || '');
    if (/invalid login credentials/i.test(text)) return 'NPSN atau password salah.';
    if (/fetch/i.test(text)) return 'Tidak bisa terhubung. Periksa koneksi.';
    return text || 'Terjadi kesalahan.';
}
