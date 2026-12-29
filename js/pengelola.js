/* SMART EXAM V2 - PANEL PENGELOLA
   Hak akses diperiksa di database (db/004), bukan di halaman ini. */

const $ = id => document.getElementById(id);

const ownerDb = supabase.createClient(CONFIG.SUPABASE_URL, CONFIG.SUPABASE_ANON_KEY, {
    auth: { storageKey: 'smartexam-pengelola' }
});

const PLAN_NAME = { free: 'Free', plus: 'Plus', pro: 'Pro', ultra: 'Ultra' };
const PLAN_STYLE = { free: 'bg-slate-200 text-slate-700', plus: 'bg-sky-100 text-sky-700', pro: 'bg-amber-100 text-amber-700', ultra: 'bg-pink-100 text-pink-700' };
const CYCLE_NAME = { monthly: 'Bulanan', yearly: 'Tahunan' };

let schools = [];
const openCards = new Set();
let toastTimer = null;
let submitAction = null;

// Data sekolah diisi pendaftar, jadi selalu dipasang sebagai teks biasa.
function node(tag, className = '', text) {
    const el = document.createElement(tag);
    el.className = className;
    if (text !== undefined) el.textContent = text;
    return el;
}

const icon = name => node('i', `fas ${name}`);
const date = value => new Date(value).toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Jakarta' });
const dateTime = value => new Date(value).toLocaleString('id-ID', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Jakarta' });
const ymd = value => new Date(value).toLocaleDateString('en-CA', { timeZone: 'Asia/Jakarta' });

function toast(title, text, isError = false) {
    $('toastTitle').textContent = title;
    $('toastText').textContent = text;
    $('toastIcon').className = `w-10 h-10 shrink-0 rounded-full flex items-center justify-center text-white ${isError ? 'bg-rose-500' : 'bg-emerald-500'}`;
    $('toastIcon').firstElementChild.className = `fas ${isError ? 'fa-xmark' : 'fa-check'}`;
    $('toast').classList.remove('-translate-y-[250%]');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => $('toast').classList.add('-translate-y-[250%]'), 6000);
}

/* ---------- Status paket ---------- */
function planState(school) {
    if (school.plan === 'free') return { text: 'Tanpa batas waktu', tone: 'text-slate-500', expiring: false };
    if (!school.plan_expires_at) return { text: 'Masa aktif belum diatur', tone: 'text-amber-600', expiring: false };
    // plan_expires_at = awal hari sesudah hari terakhir.
    const end = new Date(school.plan_expires_at).getTime();
    const last = date(end - 1);
    const days = Math.ceil((end - Date.now()) / 86400000);
    if (days <= 0) return { text: `Berakhir ${last}, sekarang dihitung Free`, tone: 'text-rose-600', expiring: true };
    return {
        text: `Aktif sampai ${last} (${days} hari lagi)`,
        tone: days <= 7 ? 'text-amber-600' : 'text-emerald-600',
        expiring: days <= 7
    };
}

/* ---------- Dialog ---------- */
function openModal({ title, school, body, ok, danger, onSubmit }) {
    $('modalTitle').textContent = title;
    $('modalSchool').textContent = `${school.school_name} • ${school.npsn}`;
    $('modalBody').replaceChildren(...body);
    $('modalOk').textContent = ok;
    $('modalOk').className = `btn flex-1 ${danger ? 'bg-rose-600 text-white' : 'btn-main'}`;
    $('modalOk').disabled = false;
    submitAction = onSubmit;
    $('modal').classList.replace('hidden', 'flex');
}

function closeModal() {
    $('modal').classList.replace('flex', 'hidden');
    submitAction = null;
}

async function send(name, args, describe) {
    $('modalOk').disabled = true;
    const { data, error } = await ownerDb.rpc(name, args);
    if (error) {
        $('modalOk').disabled = false;
        toast('Gagal disimpan', error.message, true);
        return;
    }
    closeModal();
    const reloaded = await load();
    toast('Tersimpan di database', reloaded ? describe(data) : 'Muat ulang untuk melihat data terbaru.');
}

function askActive(school) {
    const active = !school.is_active;
    openModal({
        title: active ? 'Aktifkan sekolah' : 'Nonaktifkan sekolah',
        school,
        body: [node('p', '', active
            ? 'Guru bisa membuka dashboard, dan sekolah muncul di pilihan login siswa.'
            : 'Dashboard guru terkunci, dan sekolah hilang dari pilihan login siswa. Jangan lakukan saat ujian berlangsung.')],
        ok: active ? 'Aktifkan' : 'Nonaktifkan',
        danger: !active,
        onSubmit: () => send('owner_set_active', { p_npsn: school.npsn, p_active: active },
            () => `${school.school_name} ${active ? 'diaktifkan' : 'dinonaktifkan'}.`)
    });
}

// Hari terakhir periode baru. Perpanjangan paket yang sama menyambung sisa masa aktif.
function suggestedEnd(school, plan, cycle) {
    const running = school.plan === plan && school.plan_expires_at && new Date(school.plan_expires_at) > new Date();
    const [y, m, d] = ymd(running ? school.plan_expires_at : Date.now()).split('-').map(Number);
    const months = cycle === 'yearly' ? 12 : 1;
    const lastDayOfTarget = new Date(Date.UTC(y, m - 1 + months + 1, 0)).getUTCDate();
    const end = new Date(Date.UTC(y, m - 1 + months, Math.min(d, lastDayOfTarget)));
    end.setUTCDate(end.getUTCDate() - 1);
    return end.toISOString().slice(0, 10);
}

function field(label, control) {
    const wrap = node('label', 'block');
    wrap.append(node('span', 'label block mb-1', label), control);
    return wrap;
}

function choice(options, selected) {
    const select = node('select', 'field');
    Object.entries(options).forEach(([value, label]) => select.add(new Option(label, value, false, value === selected)));
    return select;
}

function askPlan(school) {
    const plan = choice(PLAN_NAME, school.plan);
    const cycle = choice(CYCLE_NAME, school.billing_cycle || 'monthly');
    const until = node('input', 'field');
    until.type = 'date';
    until.min = ymd(Date.now());
    const paid = node('div', 'space-y-3');
    paid.append(field('Periode', cycle), field('Berlaku sampai', until));
    const note = node('p', 'text-slate-500');

    const update = () => {
        const isPaid = plan.value !== 'free';
        paid.classList.toggle('hidden', !isPaid);
        until.required = isPaid;
        if (isPaid) until.value = suggestedEnd(school, plan.value, cycle.value);
        note.textContent = !isPaid ? 'Paket Free tidak punya masa aktif.'
            : school.plan === plan.value ? 'Perpanjangan dihitung dari akhir masa aktif yang masih berjalan. Tanggal bisa diubah.'
                : 'Paket baru dihitung mulai hari ini. Tanggal bisa diubah.';
    };
    plan.addEventListener('change', update);
    cycle.addEventListener('change', update);
    update();

    openModal({
        title: 'Atur paket',
        school,
        body: [field('Paket', plan), paid, note],
        ok: 'Simpan',
        onSubmit: () => send('owner_set_plan', {
            p_npsn: school.npsn,
            p_plan: plan.value,
            p_cycle: plan.value === 'free' ? null : cycle.value,
            p_until: plan.value === 'free' ? null : until.value
        }, () => `Paket ${PLAN_NAME[plan.value]} untuk ${school.school_name}.`)
    });
}

// Tanpa huruf/angka yang mirip (0 O 1 l I).
function randomPassword() {
    const chars = 'abcdefghjkmnpqrstuvwxyz23456789';
    return Array.from(crypto.getRandomValues(new Uint32Array(10)), n => chars[n % chars.length]).join('');
}

// Membuat akun login tanpa mengganti sesi pengelola.
async function createLogin(npsn, password) {
    const temp = supabase.createClient(CONFIG.SUPABASE_URL, CONFIG.SUPABASE_ANON_KEY, {
        auth: { persistSession: false, autoRefreshToken: false, storageKey: 'smartexam-buat-akun' }
    });
    const { error } = await temp.auth.signUp({ email: `${npsn}@smartexam.id`, password });
    return error;
}

function askPassword(school) {
    const input = node('input', 'field');
    input.value = randomPassword();
    input.minLength = 8;
    input.maxLength = 72;
    input.required = true;
    input.autocomplete = 'off';
    openModal({
        title: 'Atur password',
        school,
        body: [
            node('p', '', 'Password lama tidak bisa dilihat. Yang baru menggantikannya, dan guru masuk dengan NPSN serta password ini.'),
            field('Password baru', input),
            node('p', 'rounded-2xl bg-amber-50 text-amber-700 font-bold p-3', 'Salin dulu. Setelah disimpan, password tidak bisa ditampilkan lagi.')
        ],
        ok: 'Simpan',
        onSubmit: () => savePassword(school, input.value)
    });
}

async function savePassword(school, password) {
    $('modalOk').disabled = true;
    const args = { p_npsn: school.npsn, p_password: password };
    let { data, error } = await ownerDb.rpc('owner_set_password', args);
    if (!error && data === 'no_login') {
        error = await createLogin(school.npsn, password);
        if (!error) ({ data, error } = await ownerDb.rpc('owner_set_password', args));
    }
    if (error || data !== 'ok') {
        $('modalOk').disabled = false;
        toast('Gagal disimpan', error ? error.message : 'Akun login belum terbentuk.', true);
        return;
    }
    closeModal();
    await load();
    toast('Tersimpan di database', `Password ${school.school_name} sudah diganti.`);
}

const RESETS = {
    blocked: {
        title: 'Buka blokir', confirm: false,
        text: s => `${s.blocked} sesi terblokir dihapus beserta pelanggarannya, dan siswanya diaktifkan kembali. Sesi lain tidak berubah.`
    },
    sessions: {
        title: 'Reset semua sesi', confirm: true,
        text: s => `${s.sessions} sesi dihapus, termasuk yang sudah selesai. Siswa bisa mengerjakan ulang ujian, dan yang terblokir sistem diaktifkan kembali.`
    },
    violations: {
        title: 'Reset pelanggaran', confirm: true,
        text: s => `${s.violations} catatan pelanggaran dihapus permanen. Hitungan pelanggaran mulai dari nol. Blokir tidak dibuka.`
    }
};

function askReset(school, mode) {
    const reset = RESETS[mode];
    const body = [node('p', '', reset.text(school))];
    if (school.online > 0) {
        body.push(node('p', 'rounded-2xl bg-amber-50 text-amber-700 font-bold p-3', `${school.online} siswa sedang ujian. Reset bisa mengganggu mereka.`));
    }
    let typed = null;
    if (reset.confirm) {
        typed = node('input', 'field');
        typed.inputMode = 'numeric';
        typed.autocomplete = 'off';
        body.push(field(`Ketik ${school.npsn} untuk melanjutkan`, typed));
    }
    openModal({
        title: reset.title, school, body, ok: reset.title, danger: true,
        onSubmit: () => send('owner_reset', { p_npsn: school.npsn, p_mode: mode },
            r => `${r.sessions} sesi, ${r.violations} pelanggaran dihapus; ${r.students} siswa dipulihkan.`)
    });
    if (typed) {
        $('modalOk').disabled = true;
        typed.addEventListener('input', () => { $('modalOk').disabled = typed.value.trim() !== school.npsn; });
    }
}

/* ---------- Tampilan ---------- */
function button(label, iconName, className, onClick, disabled = false) {
    const el = node('button', `btn ${className}`);
    el.type = 'button';
    el.disabled = disabled;
    el.append(icon(iconName), ` ${label}`);
    el.addEventListener('click', onClick);
    return el;
}

function tile(label, value, tone = 'text-slate-800') {
    const el = node('div', 'rounded-2xl bg-white/80 border border-white p-3');
    el.append(node('div', 'label', label), node('div', `text-lg font-extrabold mt-1 ${tone}`, String(value)));
    return el;
}

function externalLink(label, href) {
    const a = node('a', 'btn btn-soft', label);
    a.href = href;
    a.target = '_blank';
    a.rel = 'noopener';
    return a;
}

function card(school, lastChange) {
    const state = planState(school);
    const box = node('details', 'glass rounded-3xl p-5');
    box.open = openCards.has(school.npsn);
    box.addEventListener('toggle', () => openCards[box.open ? 'add' : 'delete'](school.npsn));

    const head = node('summary', 'flex items-start gap-3 cursor-pointer list-none');
    const title = node('div', 'min-w-0 flex-1');
    title.append(
        node('div', 'font-extrabold text-slate-800', school.school_name),
        node('div', 'text-[11px] text-slate-500', `NPSN ${school.npsn} • ${school.students} siswa • ${school.accounts} akun`),
        node('div', `text-[11px] font-bold mt-1 ${state.tone}`, state.text)
    );
    const badges = node('div', 'flex flex-col items-end gap-1 shrink-0');
    const pill = 'px-3 py-1 rounded-full text-[10px] font-black uppercase tracking-widest';
    badges.append(
        node('span', `${pill} ${school.is_active ? 'bg-emerald-100 text-emerald-700' : 'bg-amber-100 text-amber-700'}`, school.is_active ? 'Aktif' : 'Belum aktif'),
        node('span', `${pill} ${PLAN_STYLE[school.plan] || PLAN_STYLE.free}`, `${PLAN_NAME[school.plan] || school.plan}${school.billing_cycle ? ' ' + CYCLE_NAME[school.billing_cycle] : ''}`)
    );
    head.append(title, badges, node('i', 'fas fa-chevron-down text-slate-400 text-xs mt-2'));

    const tiles = node('div', 'grid grid-cols-2 sm:grid-cols-4 gap-2 mt-4');
    tiles.append(
        tile('Siswa', school.students),
        tile('Siswa nonaktif', school.inactive_students, school.inactive_students ? 'text-rose-600' : undefined),
        tile('Jadwal ujian', school.exams),
        tile('Sedang ujian', school.online, school.online ? 'text-emerald-600' : undefined),
        tile('Total sesi', school.sessions),
        tile('Sesi terblokir', school.blocked, school.blocked ? 'text-rose-600' : undefined),
        tile('Pelanggaran', school.violations),
        tile('Akun bisa login', `${school.logins} / ${school.accounts}`, school.logins ? undefined : 'text-amber-600')
    );

    const info = node('p', 'text-xs text-slate-500 mt-4', `Admin: ${school.operator_name || 'belum tercatat'} • WhatsApp: ${school.whatsapp || '-'}`);
    const changed = node('p', 'text-[11px] text-slate-400 mt-1',
        lastChange ? `Perubahan terakhir: ${lastChange.action}, ${dateTime(lastChange.at)}` : 'Belum ada perubahan tercatat.');

    const main = node('div', 'flex flex-wrap gap-2 mt-4');
    main.append(
        button(school.is_active ? 'Nonaktifkan' : 'Aktifkan', 'fa-power-off', school.is_active ? 'btn-danger' : 'btn-main', () => askActive(school)),
        button('Atur paket', 'fa-gem', 'btn-main', () => askPlan(school)),
        button('Atur password', 'fa-key', 'btn-soft', () => askPassword(school), !/^\d{8}$/.test(school.npsn)),
        externalLink('Cek NPSN', `https://referensi.data.kemendikdasmen.go.id/satpen/cari?q=${encodeURIComponent(school.npsn)}`)
    );
    const digits = String(school.whatsapp || '').replace(/\D/g, '').replace(/^0/, '62');
    if (digits) main.append(externalLink('WhatsApp', `https://wa.me/${digits}`));

    const danger = node('div', 'flex flex-wrap gap-2 mt-3 pt-3 border-t border-slate-200/70');
    danger.append(
        button('Buka blokir', 'fa-lock-open', 'btn-soft', () => askReset(school, 'blocked'), !school.blocked),
        button('Reset sesi', 'fa-rotate-left', 'btn-danger', () => askReset(school, 'sessions'), !school.sessions),
        button('Reset pelanggaran', 'fa-eraser', 'btn-danger', () => askReset(school, 'violations'), !school.violations)
    );

    box.append(head, tiles, info, changed, main, danger);
    return box;
}

let history = [];

function renderList() {
    const keyword = $('search').value.trim().toLowerCase();
    const filter = $('filter').value;
    const shown = schools.filter(s =>
        `${s.school_name} ${s.npsn}`.toLowerCase().includes(keyword) && (
            filter === 'all'
            || (filter === 'pending' && !s.is_active)
            || (filter === 'paid' && s.plan !== 'free')
            || (filter === 'expiring' && planState(s).expiring)));
    $('list').replaceChildren(...(shown.length
        ? shown.map(s => card(s, history.find(h => h.npsn === s.npsn)))
        : [node('p', 'text-center text-xs text-slate-500 py-8', 'Tidak ada sekolah yang cocok.')]));
}

function render() {
    $('stats').replaceChildren(
        tile('Sekolah', schools.length),
        tile('Belum aktif', schools.filter(s => !s.is_active).length, 'text-amber-600'),
        tile('Berbayar', schools.filter(s => s.plan !== 'free' && !(new Date(s.plan_expires_at || '9999') < new Date())).length, 'text-purple-600'),
        tile('Segera / sudah habis', schools.filter(s => planState(s).expiring).length, 'text-rose-600')
    );
    $('history').replaceChildren(...(history.length ? history.map(h => {
        const li = node('li', 'py-2 text-xs flex gap-3');
        const what = node('div');
        what.append(node('b', 'text-slate-700', `${h.action} • ${h.school_name || h.npsn}`), node('div', 'text-slate-500', h.detail));
        li.append(node('span', 'w-24 shrink-0 text-slate-400', dateTime(h.at)), what);
        return li;
    }) : [node('li', 'py-2 text-xs text-slate-400', 'Belum ada perubahan.')]));
    renderList();
}

function showLogin() {
    closeModal();
    $('panel').classList.add('hidden');
    $('list').replaceChildren();
    $('history').replaceChildren();
    $('loginForm').classList.remove('hidden');
}

async function load() {
    const { data, error } = await ownerDb.rpc('owner_dashboard');
    if (error) {
        // Hanya keluar jika memang tidak berhak, bukan karena koneksi.
        if (/bukan pengelola|permission denied|jwt/i.test(error.message)) {
            await ownerDb.auth.signOut();
            showLogin();
        }
        toast('Gagal memuat', error.message, true);
        return false;
    }
    schools = data.schools;
    history = data.log;
    $('loadedAt').textContent = `data per ${dateTime(Date.now())}`;
    render();
    $('loginForm').classList.add('hidden');
    $('panel').classList.remove('hidden');
    return true;
}

$('loginForm').addEventListener('submit', async event => {
    event.preventDefault();
    $('loginBtn').disabled = true;
    const { error } = await ownerDb.auth.signInWithPassword({
        email: $('email').value.trim(), password: $('password').value
    });
    $('loginBtn').disabled = false;
    if (error) return toast('Tidak bisa masuk', 'Email atau password salah, atau koneksi bermasalah.', true);
    $('password').value = '';
    await load();
});
$('modalForm').addEventListener('submit', event => {
    event.preventDefault();
    if (submitAction && !$('modalOk').disabled) submitAction();
});
$('modalCancel').addEventListener('click', closeModal);
$('search').addEventListener('input', renderList);
$('filter').addEventListener('change', renderList);
$('refreshBtn').addEventListener('click', async () => {
    if (await load()) toast('Data diperbarui', 'Sesuai isi database saat ini.');
});
$('logoutBtn').addEventListener('click', async () => {
    await ownerDb.auth.signOut();
    showLogin();
});

(async () => {
    const { data } = await ownerDb.auth.getSession();
    if (data.session) await load(); else showLogin();
})();
