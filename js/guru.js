/* SMART EXAM V2 - DASHBOARD GURU
   Tata letak mengikuti panel admin smartexam.admin. Semua data lewat fungsi
   guru_* di Supabase (db/007_dashboard_guru.sql): dibatasi ke sekolah akun yang
   masuk, dan batas/fitur paket diperiksa di server. */

const $ = id => document.getElementById(id);
const TZ = 'Asia/Jakarta';
const PAGE_SIZE = 10;
const MONITOR_PAGE_SIZE = 20; // pantau langsung dan log pelanggaran
const VIOLATION_LIMIT = 2000; // batas baris guru_list_violations

// plan = paket terendah yang membuka menu; feature = kode di tabel plans.
const PAGES = {
    dashboard: { label: 'Dashboard', icon: 'icon-layout-dashboard', subtitle: 'Ringkasan ujian dan siswa sekolah Anda.' },
    students: { label: 'Data Siswa', icon: 'icon-users', subtitle: 'Kelola data peserta ujian dan informasi kelas.' },
    exams: { label: 'Jadwal Ujian', icon: 'icon-calendar-days', subtitle: 'Atur jadwal, mata pelajaran, dan token ujian.' },
    live: { label: 'Pantau Langsung', icon: 'icon-radio-tower', feature: 'live_monitor', plan: 'Pro', group: 'Fitur Lanjutan', subtitle: 'Pantau status siswa yang sedang ujian.' },
    violations: { label: 'Log Pelanggaran', icon: 'icon-triangle-alert', feature: 'violations', plan: 'Plus', group: 'Fitur Lanjutan', subtitle: 'Pantau indikasi kecurangan dan cetak berita acara.' },
    settings: { label: 'Pengaturan', icon: 'icon-settings', group: 'Fitur Lanjutan', subtitle: 'Profil sekolah dan keamanan ujian.' },
    questions: { label: 'Bank Soal', icon: 'icon-library', group: 'Fitur Lanjutan', soon: true },
    reports: { label: 'Laporan', icon: 'icon-file-text', feature: 'reports', plan: 'Pro', group: 'Fitur Lanjutan', soon: true }
};

const PLAN_STYLE = {
    free: 'bg-slate-100 text-slate-700 border-slate-200',
    plus: 'bg-sky-50 text-sky-700 border-sky-200',
    pro: 'bg-purple-50 text-purple-700 border-purple-200',
    ultra: 'bg-pink-50 text-pink-700 border-pink-200'
};

// Isi paket untuk peringatan batas, urut dari yang terendah. null = tanpa batas.
// Samakan dengan tabel plans (db/010).
const UPGRADES = [
    { code: 'free' },
    { code: 'plus', name: 'Plus', students: 300, exams: 5, perDay: 4, note: '300 siswa, 5 jadwal ujian, log pelanggaran, dan berita acara.' },
    { code: 'pro', name: 'Pro', students: 500, exams: null, perDay: null, note: '500 siswa, jadwal tanpa batas, pantau langsung, dan foto siswa.' },
    { code: 'ultra', name: 'Ultra', students: null, exams: null, perDay: null, note: 'Siswa dan jadwal tanpa batas, impor 1.000 data sekaligus.' }
];

// Warna kartu angka: [kartu, kotak ikon, label, angka]
const TONE = {
    purple: ['border-purple-200 bg-gradient-to-br from-white via-white to-purple-50 text-purple-600', 'bg-purple-100 text-purple-600', 'bg-purple-50 text-purple-700', 'text-slate-900'],
    emerald: ['border-emerald-200 bg-gradient-to-br from-white via-white to-emerald-50 text-emerald-600', 'bg-emerald-100 text-emerald-700', 'bg-emerald-50 text-emerald-700', 'text-emerald-600'],
    amber: ['border-amber-200 bg-gradient-to-br from-white via-white to-amber-50 text-amber-600', 'bg-amber-100 text-amber-700', 'bg-amber-50 text-amber-700', 'text-amber-600'],
    rose: ['border-rose-200 bg-gradient-to-br from-white via-white to-rose-50 text-rose-600', 'bg-rose-100 text-rose-600', 'bg-rose-50 text-rose-700', 'text-rose-600']
};

// Ikon mapel, hanya hiasan. Yang tidak dikenali memakai ikon buku.
const SUBJECT_ICONS = [
    [/matem/i, 'icon-calculator bg-purple-100 text-purple-600'],
    [/\bipa\b|pengetahuan alam|fisika|kimia|biologi/i, 'icon-flask-conical bg-emerald-100 text-emerald-700'],
    [/\bips\b|pengetahuan sosial|geografi|sejarah|ekonomi/i, 'icon-globe bg-amber-100 text-amber-700'],
    [/bahasa|inggris|english/i, 'icon-languages bg-sky-100 text-sky-700'],
    [/pjok|olahraga|jasmani/i, 'icon-dumbbell bg-rose-100 text-rose-600'],
    [/informatika|komputer|\btik\b/i, 'icon-monitor bg-violet-100 text-violet-600'],
    [/seni|prakarya/i, 'icon-palette bg-pink-100 text-pink-600'],
    [/pancasila|ppkn|\bpkn\b/i, 'icon-landmark bg-red-100 text-red-600']
];
function subjectTile(subject) {
    const [icon, ...tone] = (SUBJECT_ICONS.find(([re]) => re.test(subject || ''))?.[1] || 'icon-book-open bg-purple-100 text-purple-600').split(' ');
    return '<span class="tile ' + tone.join(' ') + '"><i class="' + icon + '"></i></span>';
}

const state = {
    account: null,
    page: 'dashboard',
    students: [], studentPage: 1, studentSelected: new Set(),
    photos: new Map(), // nisn -> data URL, '' = tidak punya foto
    newPhoto: undefined, // di form siswa: undefined = tidak diubah, null = dihapus
    exams: [], examPage: 1, examSelected: new Set(), examFilter: 'today',
    sessions: [], livePage: 1, sessionSelected: new Set(),
    violations: [], violationPage: 1, violationSelected: new Set(),
    logo: '',
    liveTimer: null
};

/* ---------- Pembantu ---------- */

const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const hasFeature = feature => !feature || state.account.plan.features.includes(feature);
const fmtDate = (v, opt) => new Date(v).toLocaleString('id-ID', { timeZone: TZ, ...opt });
const fmtTime = v => fmtDate(v, { hour: '2-digit', minute: '2-digit' });
const fmtDay = v => fmtDate(v, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
const wibDate = v => new Date(v).toLocaleDateString('sv-SE', { timeZone: TZ }); // YYYY-MM-DD
const todayWib = () => wibDate(Date.now());

function timeAgo(v) {
    const s = Math.max(0, Math.round((Date.now() - new Date(v)) / 1000));
    if (s < 60) return 'baru saja';
    if (s < 3600) return Math.floor(s / 60) + ' menit lalu';
    if (s < 86400) return Math.floor(s / 3600) + ' jam lalu';
    return fmtDay(v);
}

const schoolLines = account => [
    'Sekolah: ' + account.school_name,
    'NPSN: ' + account.npsn,
    'Admin: ' + account.operator_name
];

let messageTimer = null;
function showMessage(text, isError = true) {
    const el = $('message');
    const icon = document.createElement('i');
    icon.className = 'mr-2 ' + (isError ? 'icon-circle-alert' : 'icon-circle-check');
    el.replaceChildren(icon, text);
    el.classList.remove('hidden', 'bg-rose-600', 'bg-emerald-700');
    el.classList.add(isError ? 'bg-rose-600' : 'bg-emerald-700');
    clearTimeout(messageTimer);
    messageTimer = setTimeout(() => el.classList.add('hidden'), 6000);
}

// Fungsi database belum dipasang (db/007 atau db/009 belum dijalankan).
const isMissingFn = error => error?.code === 'PGRST202' || /could not find the function/i.test(error?.message || '');

async function rpc(name, args) {
    const { data, error } = await guruDb.rpc(name, args);
    if (error) {
        if (isMissingFn(error)) {
            const e = new Error('Fitur ini menunggu pembaruan database (jalankan file terbaru di folder db). Hubungi pengelola.');
            e.missing = true;
            throw e;
        }
        throw error;
    }
    return data;
}

function emptyRow(cols, text, icon = 'icon-inbox') {
    return '<tr><td colspan="' + cols + '" class="c-empty py-12 text-center text-slate-600"><i class="' + icon + ' text-3xl mb-3 !block mx-auto w-fit text-purple-300"></i><span class="text-sm">' + esc(text) + '</span></td></tr>';
}

// Tombol di baris tabel: ikon saja di layar lebar, ikon dan tulisan di HP.
// kind: warna (blue, amber, green, gray, red) dan 'wide' = selalu bertulisan.
function actionButton(attrs, icon, label, who, kind = '') {
    return '<button type="button" class="act-btn ' + kind + '" ' + attrs + ' title="' + label + '" aria-label="' + label + ': ' + esc(who) + '">'
        + '<i class="' + icon + '"></i><span class="act-text">' + label + '</span></button>';
}

function rowCheckbox(cls, value, checked, who) {
    return '<td class="c-check"><label class="check"><input type="checkbox" class="' + cls + '" value="' + esc(value) + '"' + (checked ? ' checked' : '') + ' aria-label="Pilih ' + esc(who) + '"></label></td>';
}

// Panah halaman mati di ujung daftar.
function renderPager(name, p) {
    $(name + 'PageNo').textContent = p.current + ' / ' + p.pages;
    $(name + 'Prev').disabled = p.current <= 1;
    $(name + 'Next').disabled = p.current >= p.pages;
}

// Data sekolah kadang sudah berisi "Ruang 01" atau "Kelas 9A", jadi kata depannya tidak diulang.
const withPrefix = (prefix, value) => prefix + ' ' + (String(value || '').trim().replace(new RegExp('^' + prefix + '\\s+', 'i'), '') || '-');

// Label target jadwal (hanya tampilan): 7A -> "Kelas 7A", KRISTEN9 -> "Kelas 9 Kristen", tanpa tingkat -> apa adanya.
function targetLabel(target) {
    let prefixed = false;
    return String(target || '').split(',').map(part => {
        const name = part.trim().replace(/^KELAS\s+/i, '');
        if (name.toUpperCase() === 'ALL') return 'Semua siswa';
        const group = name.match(/^([A-Z][A-Z ]*?)\s*(1[0-2]|[1-9])$/i);
        const roman = /^(XII|XI|X|IX|VIII|VII|VI|V|IV|III|II|I)([^A-Z]|[A-Z]?$)/i.test(name);
        if (!/^\d/.test(name) && !roman && !group) return name;
        // Singkatan (IPA, PAK) tetap huruf besar.
        const text = group && !roman ? group[2] + ' ' + group[1].replace(/[A-Z]{4,}/gi, w => w[0].toUpperCase() + w.slice(1).toLowerCase()) : name;
        const label = (prefixed ? '' : 'Kelas ') + text;
        prefixed = true;
        return label;
    }).filter(Boolean).join(', ') || '-';
}

function openModal(id) { $(id).classList.replace('hidden', 'flex'); }
function closeModal(el) { (el.closest ? el.closest('.modal') : el).classList.replace('flex', 'hidden'); }

let confirmAction = null;
function confirmDialog(title, text, action, okLabel = 'Ya, lanjutkan') {
    $('confirmTitle').textContent = title;
    $('confirmText').textContent = text;
    $('confirmOk').textContent = okLabel;
    confirmAction = action;
    openModal('confirmModal');
}

async function withButton(button, task) {
    const html = button.innerHTML;
    button.disabled = true;
    button.innerHTML = '<i class="icon-loader-circle animate-spin"></i> Memproses...';
    try { return await task(); }
    catch (error) { console.error(error); showMessage(friendlyError(error)); }
    finally { button.disabled = false; button.innerHTML = html; }
}

function paginate(rows, page, size = PAGE_SIZE) {
    const pages = Math.max(1, Math.ceil(rows.length / size));
    const current = Math.min(Math.max(1, page), pages);
    const start = (current - 1) * size;
    return { current, pages, start, slice: rows.slice(start, start + size) };
}

function pageInfo(p, total, noun) {
    if (!total) return 'Tidak ada ' + noun;
    return 'Menampilkan ' + (p.start + 1) + ' - ' + (p.start + p.slice.length) + ' dari ' + total + ' ' + noun;
}

/* ---------- Routing akun ---------- */

function showView(name) {
    ['viewLoading', 'viewPending', 'viewDashboard'].forEach(id => $(id).classList.toggle('hidden', id !== name));
}

// Login dan pendaftaran ada di halaman utama, tab Guru / Admin.
function goToLogin() {
    window.location.replace('index.html#guru');
}

async function route() {
    const { data } = await guruDb.auth.getSession();
    if (!data.session) return goToLogin();

    const { data: account, error } = await guruDb.rpc('get_my_account');
    if (error) {
        showMessage(friendlyError(error));
        return;
    }
    // Data sekolah belum lengkap: diselesaikan lewat form di halaman utama.
    if (!account) return goToLogin();

    state.account = account;

    if (!account.is_active) {
        $('waConfirm').href = waLink([
            'Halo Admin Smart Exam, kami sudah mendaftar.',
            ...schoolLines(account),
            'Cek NPSN: https://referensi.data.kemendikdasmen.go.id/satpen/cari?q=' + account.npsn,
            'Mohon diaktifkan.'
        ]);
        $('pendingSchool').textContent = account.school_name;
        showView('viewPending');
        return;
    }

    setupShell();
    showView('viewDashboard');
    const start = (location.hash || '').slice(1);
    switchPage(PAGES[start] && !PAGES[start].soon ? start : 'dashboard');
}

/* ---------- Kerangka: sidebar, header ---------- */

function setupShell() {
    const { account } = state;
    const plan = account.plan;
    $('sideSchool').textContent = account.school_name;
    $('planBadge').innerHTML = '<i class="icon-crown text-sm"></i>Paket ' + esc(plan.name);
    $('planBadge').className = 'inline-flex items-center gap-2 rounded-full border shadow-sm px-3 py-1.5 text-[.75rem] font-bold uppercase tracking-wide whitespace-nowrap ' + (PLAN_STYLE[plan.code] || PLAN_STYLE.free);

    let lastGroup = null;
    const nodes = [];
    Object.entries(PAGES).forEach(([key, item]) => {
        if (item.group && item.group !== lastGroup) {
            const p = document.createElement('p');
            p.className = 'side-text px-3 pt-4 pb-1 text-xs font-semibold text-slate-500';
            p.textContent = item.group;
            nodes.push(p);
            lastGroup = item.group;
        }
        const locked = !hasFeature(item.feature);
        const button = document.createElement('button');
        button.type = 'button';
        button.dataset.page = key;
        button.title = item.label;
        button.className = 'menu-item' + (locked ? ' locked' : '');
        button.innerHTML = '<i class="' + item.icon + ' menu-icon"></i><span class="side-text flex-1">' + esc(item.label) + '</span>'
            + (locked ? '<i class="side-text icon-lock text-xs"></i>' : item.soon ? '<span class="side-text pill bg-slate-100 text-slate-600">Segera</span>' : '');
        button.addEventListener('click', () => {
            if (locked) return openUpgrade(item);
            if (item.soon) return showMessage(item.label + ' sedang dikerjakan.', false);
            switchPage(key);
            closeSidebarMobile();
        });
        nodes.push(button);
    });
    $('menu').replaceChildren(...nodes);
}

function switchPage(key) {
    state.page = key;
    const item = PAGES[key];
    document.querySelectorAll('.page').forEach(el => el.classList.toggle('hidden', el.id !== 'page-' + key));
    document.querySelectorAll('#menu .menu-item').forEach(el => {
        el.classList.toggle('active', el.dataset.page === key);
        el.dataset.page === key ? el.setAttribute('aria-current', 'page') : el.removeAttribute('aria-current');
    });
    $('pageTitle').textContent = item.label;
    $('pageSubtitle').textContent = item.subtitle || '';
    history.replaceState(null, '', '#' + key);

    clearInterval(state.liveTimer);
    state.liveTimer = null;
    if (key === 'violations') setViolationDay(todayWib());

    ({ dashboard: loadOverview, students: loadStudents, exams: loadExams, live: loadLive,
       violations: loadViolations, settings: loadSettings })[key]?.();
}

const upgradeLink = (planName, reason) => waLink([
    'Halo Admin Smart Exam, kami tertarik dengan paket ' + planName + ' (' + reason + ').',
    ...schoolLines(state.account)
]);

// Paket terendah di atas paket sekolah yang cukup untuk kebutuhan ini.
function planFor(key, need) {
    const current = UPGRADES.findIndex(p => p.code === state.account.plan.code);
    return UPGRADES.slice(current + 1).find(p => p.name && (p[key] == null || p[key] >= need));
}

function showUpgrade(icon, title, text, plan, reason) {
    $('upgradeIcon').className = icon + ' text-3xl';
    $('upgradeModalTitle').textContent = title;
    $('upgradeText').textContent = text;
    $('upgradePlan').parentElement.classList.toggle('hidden', !plan);
    $('waUpgrade').classList.toggle('hidden', !plan);
    if (plan) {
        $('upgradePlan').textContent = 'Paket ' + plan.name;
        $('upgradeNote').textContent = plan.note;
        $('waUpgrade').href = upgradeLink(plan.name, reason);
    }
    openModal('upgradeModal');
}

// Menu atau pengaturan yang belum termasuk di paket sekolah.
function openUpgrade(item) {
    showUpgrade('icon-lock text-purple-600', 'Belum tersedia di paket ' + state.account.plan.name,
        item.label + ' tersedia mulai paket ' + item.plan + '.', UPGRADES.find(p => p.name === item.plan), item.label);
}

// Batas paket terlewati: jelaskan sebabnya dan paket yang mencukupi.
function openLimit(title, text, key, need) {
    showUpgrade('icon-triangle-alert text-amber-500', title, text, planFor(key, need), title);
}

function closeSidebarMobile() {
    $('sidebar').classList.add('-translate-x-full');
    $('sideBackdrop').classList.add('hidden');
}

function setCollapsed(collapsed) {
    $('sidebar').classList.toggle('collapsed', collapsed);
    $('btnExpand').classList.toggle('hidden', !collapsed);
    localStorage.setItem('smartexam-guru-sidebar', collapsed ? 'collapsed' : '');
}

/* ---------- Dashboard ---------- */

function statCard(label, value, note, icon, tone) {
    const [card, tile, tag, number] = TONE[tone];
    return '<div class="stat ' + card + '"><div class="flex items-center justify-between gap-2">'
        + '<span class="tile ' + tile + '"><i class="' + icon + '"></i></span>'
        + '<span class="tag hidden sm:inline-flex ' + tag + '">' + esc(label) + '</span></div>'
        + '<div class="text-3xl font-black tracking-tight mt-3 ' + number + '">' + esc(value) + '</div>'
        + '<p class="text-[.8125rem] text-slate-600 mt-1"><b class="sm:hidden block text-slate-800">' + esc(label) + '</b>' + esc(note) + '</p>'
        + '<i class="ghost-icon ' + icon + '" aria-hidden="true"></i></div>';
}

function examStatus(exam) {
    const now = Date.now();
    if (now < Date.parse(exam.start_time)) return ['Akan Datang', 'bg-sky-50 text-sky-700 border-sky-200'];
    if (now <= Date.parse(exam.end_time)) return ['Berlangsung', 'bg-emerald-700 text-white'];
    // Token tidak bisa dipakai lagi, tetapi siswa yang sudah masuk bisa masih mengerjakan.
    return ['Berakhir', 'bg-rose-50 text-rose-700 border-rose-200'];
}

function usageBar(label, used, max, icon) {
    const pct = max ? Math.min(100, Math.round(used / max * 100)) : 0;
    const color = pct >= 90 ? 'bg-rose-500' : pct >= 70 ? 'bg-amber-500' : 'bg-gradient-to-r from-violet-600 to-pink-500';
    return '<div class="rounded-2xl border border-slate-200 p-4"><div class="flex items-center gap-3">'
        + '<span class="tile bg-purple-50 text-purple-600"><i class="' + icon + '"></i></span>'
        + '<div class="min-w-0 flex-1"><p class="text-sm font-bold text-slate-900">' + esc(label) + '</p>'
        + '<p class="text-[.8125rem] text-slate-500">' + esc(used) + ' / ' + (max ?? '∞') + '</p></div>'
        + '<span class="text-sm font-bold text-purple-600">' + (max ? pct + '%' : 'Tanpa batas') + '</span></div>'
        + '<div class="h-2 rounded-full bg-slate-100 mt-3 overflow-hidden"><div class="h-full rounded-full ' + color + '" style="width:' + (max ? pct : 4) + '%"></div></div></div>';
}

async function loadOverview() {
    const { account } = state;
    const plan = account.plan;
    if (!$('statCards').innerHTML) {
        $('statCards').innerHTML = '<div class="card h-32 animate-pulse"></div>'.repeat(4);
        $('todayList').innerHTML = $('activityList').innerHTML = '<p class="py-8 text-center text-sm text-slate-600"><i class="icon-loader-circle animate-spin mr-2"></i>Memuat...</p>';
    }
    let o;
    try {
        o = await rpc('guru_overview');
    } catch (error) {
        if (!error.missing) showMessage(friendlyError(error));
        // Cadangan: angka dari get_my_account saja.
        o = { students: account.students, exams: account.exams, exams_running: '-', exams_today: '-', online: '-', violations_today: '-', blocked: '-', today: [], activity: [] };
    }

    $('statCards').innerHTML = [
        statCard('Ujian Berlangsung', o.exams_running, o.exams_today + ' jadwal hari ini', 'icon-clipboard-check', 'purple'),
        statCard('Siswa Online', o.online, 'aktif 3 menit terakhir', 'icon-wifi', 'emerald'),
        statCard('Pelanggaran', o.violations_today, 'tercatat hari ini', 'icon-triangle-alert', 'amber'),
        statCard('Terblokir', o.blocked, 'sesi diblokir sistem', 'icon-shield-x', 'rose')
    ].join('');

    $('todayList').innerHTML = o.today.length ? o.today.map(exam => {
        const [label, tone] = examStatus(exam);
        return '<div class="shrink-0 flex items-start gap-3 rounded-2xl border border-slate-200 bg-slate-50/60 p-3">' + subjectTile(exam.subject)
            + '<div class="min-w-0 flex-1"><div class="flex items-start justify-between gap-2"><p class="font-bold text-slate-900">' + esc(exam.subject) + '</p>'
            + '<span class="pill ' + tone + '">' + label + '</span></div>'
            + '<p class="text-[.8125rem] text-slate-600 mt-0.5">Token ' + fmtTime(exam.start_time) + ' - ' + fmtTime(exam.end_time) + ' WIB</p>'
            + '<p class="text-[.8125rem] text-slate-600">' + esc(targetLabel(exam.target_class)) + ' · ' + esc(exam.duration_minutes) + ' menit</p></div></div>';
    }).join('') : '<div class="flex-1 flex flex-col items-center justify-center py-10 text-center text-slate-600 rounded-2xl border border-dashed border-slate-300"><i class="icon-calendar-x text-3xl mb-3 !block text-purple-300"></i><span class="text-sm">Tidak ada ujian hari ini.</span></div>';

    $('activityList').innerHTML = o.activity.length ? o.activity.slice(0, 3).map(a => {
        const isViolation = a.kind === 'violation';
        const icon = isViolation ? (a.status === 'BLOCKED' ? 'icon-ban text-rose-600 bg-rose-100' : 'icon-triangle-alert text-amber-700 bg-amber-100')
            : a.status === 'FINISHED' ? 'icon-circle-check text-emerald-700 bg-emerald-100' : 'icon-user-check text-violet-600 bg-violet-100';
        const text = isViolation ? esc(a.name) + ': ' + esc(a.detail)
            : esc(a.name) + ' ' + ({ ONLINE: 'sedang ujian', AWAY: 'meninggalkan layar', FINISHED: 'selesai ujian', BLOCKED: 'diblokir' }[a.status] || esc(a.status));
        const [cls, ...rest] = icon.split(' ');
        return '<div class="flex items-center gap-3 rounded-2xl border border-slate-200 bg-slate-50/60 p-3"><span class="tile sm ' + rest.join(' ') + '"><i class="' + cls + '"></i></span>'
            + '<div class="min-w-0"><p class="text-sm font-semibold text-slate-800">' + text + '</p><p class="text-[.8125rem] text-slate-500">' + esc(a.subject || '') + ' · ' + timeAgo(a.at) + '</p></div></div>';
    }).join('') : '<div class="row-span-3 flex flex-col items-center justify-center py-10 text-center text-slate-600 rounded-2xl border border-dashed border-slate-300"><i class="icon-activity text-3xl mb-3 !block text-purple-300"></i><span class="text-sm">Belum ada aktivitas.</span></div>';

    $('planPeriod').textContent = account.plan_expires_at && plan.code !== 'free'
        ? 'Paket ' + plan.name + ' aktif sampai ' + new Date(new Date(account.plan_expires_at) - 1).toLocaleDateString('id-ID', { dateStyle: 'long', timeZone: TZ })
        : 'Paket ' + plan.name;
    $('usageList').innerHTML = [
        usageBar('Data Siswa', o.students, plan.max_students, 'icon-database'),
        usageBar('Jadwal', o.exams, plan.max_exams, 'icon-calendar-days'),
        usageBar('Data Sesi', o.sessions ?? '-', null, 'icon-monitor-check') // '-' = db/011 belum dijalankan
    ].join('');
}

/* ---------- Data siswa ---------- */

async function loadStudents() {
    $('studentRows').innerHTML = emptyRow(6, 'Memuat data siswa...', 'icon-loader-circle animate-spin');
    try {
        state.students = await rpc('guru_list_students');
    } catch (error) {
        state.students = [];
        $('studentRows').innerHTML = emptyRow(6, friendlyError(error), 'icon-database');
        return;
    }
    state.studentSelected.clear();
    fillClassOptions();
    renderStudents();
}

// Urutan Data Siswa, Pantau Langsung, dan cetakan berita acara: kelas, lalu nama A-Z. Angka dibaca sebagai angka (7A, 8B, 10A),
// termasuk angka Romawi (VII, VIII, IX, X). Siswa tanpa kelas di akhir.
const collator = new Intl.Collator('id', { numeric: true, sensitivity: 'base' });
const ROMAN = { I: 1, II: 2, III: 3, IV: 4, V: 5, VI: 6, VII: 7, VIII: 8, IX: 9, X: 10, XI: 11, XII: 12 };
const classKey = name => String(name || '').trim().toUpperCase().replace(/^KELAS\s+/, '')
    .replace(/^(XII|XI|X|IX|VIII|VII|VI|V|IV|III|II|I)(?=[^A-Z]|[A-Z]?$)/, r => ROMAN[r]).replace(/[\s.-]+/g, ' ').replace(/^(\d+) ?/, '$1 ');
const byClass = (a, b) => (!a - !b) || collator.compare(a, b);
function sortByClass(rows, classField, nameField) {
    return rows.map(row => ({ row, key: classKey(row[classField]) }))
        .sort((a, b) => byClass(a.key, b.key) || collator.compare(a.row[nameField] || '', b.row[nameField] || ''))
        .map(x => x.row);
}

function filteredStudents() {
    const q = $('studentSearch').value.trim().toLowerCase();
    return sortByClass(state.students.filter(s => !q || [s.nisn, s.full_name, s.class_name, s.room_name, s.description]
        .some(v => String(v || '').toLowerCase().includes(q))), 'class_name', 'full_name');
}

// Foto hanya untuk paket dengan fitur student_photo; selain itu avatar bawaan.
function avatar(nisn, cls = '', src = state.photos.get(nisn)) {
    return src ? '<img class="avatar ' + cls + '" src="' + esc(src) + '" alt="">'
        : '<span class="avatar ' + cls + '"><i class="icon-user"></i></span>';
}

// Foto diambil per halaman yang sedang dibuka, lalu disimpan selama dashboard terbuka.
async function loadPhotos(students) {
    const missing = students.map(s => s.nisn).filter(nisn => !state.photos.has(nisn));
    if (!missing.length || !hasFeature('student_photo')) return;
    missing.forEach(nisn => state.photos.set(nisn, ''));
    try {
        const photos = await rpc('guru_student_photos', { p_nisns: missing });
        Object.entries(photos || {}).forEach(([nisn, src]) => state.photos.set(nisn, src));
        if (Object.keys(photos || {}).length) renderStudents();
    } catch (error) {
        console.error(error);
        missing.forEach(nisn => state.photos.delete(nisn));
    }
}

function renderStudents() {
    const rows = filteredStudents();
    const p = paginate(rows, state.studentPage);
    state.studentPage = p.current;
    $('studentRows').innerHTML = p.slice.length ? p.slice.map(s => {
        const active = (s.account_status || 'ACTIVE').toUpperCase() !== 'INACTIVE';
        const blocked = isBlocked(s);
        return '<tr>'
            + rowCheckbox('student-check', s.nisn, state.studentSelected.has(s.nisn), s.full_name)
            + '<td class="c-info text-slate-700" data-label="ID Peserta"><div class="flex items-center gap-3">' + avatar(s.nisn, 'max-xl:hidden') + '<span class="font-medium">' + esc(s.nisn) + '</span></div></td>'
            + '<td class="c-main"><div class="flex items-center gap-3">' + avatar(s.nisn, 'xl:hidden') + '<div class="min-w-0"><p class="font-bold text-slate-900">' + esc(s.full_name) + '</p><p class="sub">' + esc(withPrefix('Kelas', s.class_name)) + ' · ' + esc(withPrefix('Ruang', s.room_name)) + '</p></div></div></td>'
            + '<td class="c-info text-slate-700' + (s.description ? '' : ' kosong') + '" data-label="Keterangan">' + esc(s.description || '-') + '</td>'
            + '<td class="c-status">' + (blocked ? '<span class="pill bg-rose-50 text-rose-700 border-rose-200"><i class="icon-ban text-sm"></i>Diblokir</span>'
                : active ? '<span class="pill bg-emerald-50 text-emerald-700 border-emerald-200"><i class="icon-circle-check text-sm"></i>Aktif</span>' : '<span class="pill bg-slate-100 text-slate-700 border-slate-200"><i class="icon-user-x text-sm"></i>Nonaktif</span>') + '</td>'
            + '<td class="c-act">'
            + (blocked ? actionButton('data-unblock="' + esc(s.nisn) + '"', 'icon-lock-open', 'Buka blokir', s.full_name, 'wide')
                : active ? actionButton('data-student-off="' + esc(s.nisn) + '"', 'icon-user-x', 'Nonaktifkan', s.full_name, 'gray')
                      : actionButton('data-student-on="' + esc(s.nisn) + '"', 'icon-user-check', 'Aktifkan', s.full_name, 'green'))
            + actionButton('data-student-edit="' + esc(s.nisn) + '"', 'icon-square-pen', 'Edit', s.full_name, 'amber')
            + actionButton('data-student-del="' + esc(s.nisn) + '"', 'icon-trash-2', 'Hapus', s.full_name, 'red') + '</td></tr>';
    }).join('') : emptyRow(6, state.students.length ? 'Tidak ada siswa yang cocok.' : 'Belum ada data siswa. Klik Tambah Siswa atau Impor Excel.', 'icon-users');

    $('studentInfo').textContent = pageInfo(p, rows.length, 'siswa') + ' · kuota ' + state.students.length + (state.account.plan.max_students == null ? ' (tanpa batas)' : '/' + state.account.plan.max_students);
    renderPager('student', p);
    loadPhotos(p.slice);
    $('checkAllStudents').checked = p.slice.length > 0 && p.slice.every(s => state.studentSelected.has(s.nisn));
    const n = state.studentSelected.size;
    $('btnDeleteStudents').classList.toggle('hidden', !n);
    $('btnDeleteStudents').querySelector('span').textContent = 'Hapus (' + n + ')';
    const blocked = selectedBlocked().length;
    $('btnUnblockStudents').classList.toggle('hidden', !blocked);
    $('btnUnblockStudents').querySelector('span').textContent = 'Buka Blokir (' + blocked + ')';
}

// Diblokir sistem karena pelanggaran. Tanpa db/009 kolom blocked belum ada,
// jadi semua siswa nonaktif dianggap diblokir seperti sebelumnya.
const isBlocked = s => s.blocked ?? (s.account_status || '').toUpperCase() === 'INACTIVE';
const selectedBlocked = () => state.students.filter(s => state.studentSelected.has(s.nisn) && isBlocked(s));

function fillClassOptions() {
    const classes = [...new Set(state.students.map(s => (s.class_name || '').toUpperCase()).filter(Boolean))].sort((a, b) => byClass(classKey(a), classKey(b)));
    const grades = [...new Set(state.students.map(s => String(s.grade_level || '').match(/\d+/)?.[0]).filter(Boolean))].sort((a, b) => a - b);
    $('classOptions').replaceChildren(...['ALL', ...grades, ...classes].map(v => Object.assign(document.createElement('option'), { value: v })));
}

function openStudentModal(student) {
    $('studentModalTitle').textContent = student ? 'Edit Data Siswa' : 'Tambah Siswa';
    $('stOldNisn').value = student?.nisn || '';
    $('stNisn').value = student?.nisn || '';
    $('stName').value = student?.full_name || '';
    $('stClass').value = student?.class_name || '';
    $('stRoom').value = student?.room_name || '';
    $('stGrade').value = student?.grade_level || '';
    $('stDesc').value = student?.description || '';
    $('stPhotoFile').value = '';
    $('stPhotoBox').classList.toggle('hidden', !hasFeature('student_photo'));
    showPhoto(undefined);
    openModal('studentModal');
    setTimeout(() => $(student ? 'stName' : 'stNisn').focus(), 50);
}

function showPhoto(photo) {
    state.newPhoto = photo;
    const src = photo === undefined ? state.photos.get($('stOldNisn').value) : photo;
    $('stPhoto').innerHTML = avatar('', '!w-16 !h-16 !text-2xl', src || '');
    $('btnRemovePhoto').classList.toggle('hidden', !src);
}

// Dipotong persegi di tengah dan diperkecil di browser sebelum dikirim.
async function readPhoto(file) {
    const image = await createImageBitmap(file);
    const side = Math.min(image.width, image.height);
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 200;
    const draw = canvas.getContext('2d');
    draw.fillStyle = '#fff';
    draw.fillRect(0, 0, 200, 200);
    draw.drawImage(image, (image.width - side) / 2, (image.height - side) / 2, side, side, 0, 0, 200, 200);
    return canvas.toDataURL('image/jpeg', 0.82);
}

function parseImport(text) {
    return text.split(/\r?\n/).map(line => line.trim()).filter(Boolean).map(line => {
        // Dari Excel: dipisah tab. Ketikan manual: dipisah 2 spasi atau lebih.
        const cols = (line.includes('\t') ? line.split('\t') : line.split(/\s{2,}/)).map(c => c.trim());
        const desc = cols[4] && cols[4] !== '-' ? cols[4] : '';
        return { nisn: cols[0] || '', full_name: cols[1] || '', class_name: cols[2] || '', room_name: cols[3] || '', description: desc };
    }).filter(r => !/^(id|nisn|no)/i.test(r.nisn) || /\d/.test(r.nisn));
}

/* ---------- Jadwal ujian ---------- */

async function loadExams() {
    $('examRows').innerHTML = emptyRow(7, 'Memuat jadwal...', 'icon-loader-circle animate-spin');
    try {
        state.exams = await rpc('guru_list_exams');
    } catch (error) {
        state.exams = [];
        $('examRows').innerHTML = emptyRow(7, friendlyError(error), 'icon-database');
        return;
    }
    state.examSelected.clear();
    if (!state.students.length) rpc('guru_list_students').then(s => { state.students = s; fillClassOptions(); }).catch(() => {});
    renderExams();
}

function filteredExams() {
    const q = $('examSearch').value.trim().toLowerCase();
    const today = todayWib();
    return state.exams.filter(e => {
        if (state.examFilter === 'today' && !(wibDate(e.start_time) <= today && wibDate(e.end_time) >= today)) return false;
        if (state.examFilter === 'upcoming' && Date.parse(e.start_time) <= Date.now()) return false;
        return !q || [e.subject, e.target_class].some(v => String(v || '').toLowerCase().includes(q));
    }).sort((a, b) => state.examFilter === 'all' ? Date.parse(b.start_time) - Date.parse(a.start_time) : Date.parse(a.start_time) - Date.parse(b.start_time));
}

function renderExams() {
    const plan = state.account.plan;
    document.querySelectorAll('[data-exam-filter]').forEach(b => {
        const on = b.dataset.examFilter === state.examFilter;
        b.classList.toggle('on', on);
        b.setAttribute('aria-pressed', on);
    });
    $('examQuota').textContent = 'Jadwal tersimpan ' + state.exams.length + (plan.max_exams == null ? '' : ' / ' + plan.max_exams)
        + ' · ' + (plan.max_exams_per_day == null ? 'tanpa batas' : 'maksimal ' + plan.max_exams_per_day) + ' jadwal per hari (paket ' + plan.name + ')';

    const rows = filteredExams();
    const p = paginate(rows, state.examPage);
    state.examPage = p.current;
    $('examRows').innerHTML = p.slice.length ? p.slice.map(e => {
        const [label, tone] = examStatus(e);
        return '<tr>'
            + rowCheckbox('exam-check', e.exam_id, state.examSelected.has(e.exam_id), e.subject)
            + '<td class="c-main"><p class="font-bold text-slate-900">' + esc(e.subject) + '</p><div class="flex flex-wrap items-center gap-x-3 gap-y-1 mt-1"><span class="chip-kelas">' + esc(targetLabel(e.target_class)) + '</span>'
            + '<a class="link-soal" href="' + esc(/^https?:\/\//i.test(e.exam_link) ? e.exam_link : '#') + '" target="_blank" rel="noopener" aria-label="Link soal: ' + esc(e.subject) + '"><i class="icon-external-link"></i>Link Soal</a></div></td>'
            + '<td class="c-info" data-label="Token dibuka"><div><p class="baris font-semibold text-slate-800"><i class="icon-calendar"></i>' + fmtDay(e.start_time) + '</p><p class="baris sub mt-1"><i class="icon-clock"></i>' + fmtTime(e.start_time) + ' - ' + fmtTime(e.end_time) + ' WIB</p></div></td>'
            + '<td class="c-info whitespace-nowrap" data-label="Durasi"><div><span class="chip"><i class="icon-timer text-slate-500"></i>' + esc(e.duration_minutes) + ' menit</span></div></td>'
            + '<td class="c-info" data-label="Token"><div class="token"><div class="in">MASUK: ' + esc(e.entry_token) + '</div><div class="out">KELUAR: ' + esc(e.exit_token) + '</div></div></td>'
            + '<td class="c-status"><span class="pill ' + tone + '">' + label + '</span></td>'
            + '<td class="c-act">'
            + actionButton('data-exam-copy="' + esc(e.exam_id) + '"', 'icon-copy', 'Duplikat', e.subject, 'blue')
            + actionButton('data-exam-edit="' + esc(e.exam_id) + '"', 'icon-square-pen', 'Edit', e.subject, 'amber')
            + actionButton('data-exam-del="' + esc(e.exam_id) + '"', 'icon-trash-2', 'Hapus', e.subject, 'red') + '</td></tr>';
    }).join('') : emptyRow(7, state.exams.length ? 'Tidak ada jadwal untuk filter ini.' : 'Belum ada jadwal. Klik Buat Jadwal.', 'icon-calendar-x');

    $('examInfo').textContent = pageInfo(p, rows.length, 'jadwal');
    renderPager('exam', p);
    $('checkAllExams').checked = p.slice.length > 0 && p.slice.every(e => state.examSelected.has(e.exam_id));
    const n = state.examSelected.size;
    $('btnDeleteExams').classList.toggle('hidden', !n);
    $('btnDeleteExams').querySelector('span').textContent = 'Hapus (' + n + ')';
}

const randomToken = () => Array.from(crypto.getRandomValues(new Uint8Array(6)), b => 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[b % 32]).join('');

function openExamModal(exam, copy = false) {
    const editing = exam && !copy;
    const { max_exams: max, name } = state.account.plan;
    if (!editing && max != null && state.exams.length >= max) {
        return openLimit('Batas jadwal tercapai', 'Tidak bisa membuat jadwal baru karena paket ' + name + ' maksimal ' + max
            + ' jadwal. Sudah ada ' + state.exams.length + ' jadwal tersimpan. Hapus jadwal lama atau tingkatkan paket.', 'exams', state.exams.length + 1);
    }
    $('examModalTitle').textContent = editing ? 'Edit Jadwal' : copy ? 'Duplikat Jadwal' : 'Buat Jadwal Baru';
    $('exId').value = editing ? exam.exam_id : '';
    // Jadwal baru: tanggal, jam, dan durasi dikosongkan supaya diisi sendiri.
    const clock = v => fmtDate(v, { hour: '2-digit', minute: '2-digit', hour12: false }).replace('.', ':');
    $('exDate').value = exam ? wibDate(exam.start_time) : '';
    $('exStart').value = exam ? clock(exam.start_time) : '';
    $('exEnd').value = exam ? clock(exam.end_time) : '';
    $('exDuration').value = exam?.duration_minutes || '';
    // Jadwal lama bisa berlangsung lebih dari satu hari; selisih harinya dipertahankan.
    $('exId').dataset.dayOffset = exam
        ? String(Math.round((Date.parse(wibDate(exam.end_time)) - Date.parse(wibDate(exam.start_time))) / 86400000))
        : '0';
    $('exSubject').value = exam?.subject || '';
    $('exTarget').value = exam?.target_class || '';
    $('exLink').value = exam?.exam_link || '';
    $('exEntry').value = editing ? exam.entry_token : randomToken();
    $('exExit').value = editing ? exam.exit_token : randomToken();
    openModal('examModal');
}

function confirmUnblock(list, reload) {
    const who = list.length === 1 ? list[0].full_name + ' (' + list[0].nisn + ')' : list.length + ' siswa';
    confirmDialog('Buka blokir?', who + ' aktif kembali. Semua pelanggaran dan sesi ujiannya dihapus. Cetak berita acara dulu jika perlu.', async () => {
        if (list.length === 1) await rpc('guru_unblock_student', { p_nisn: list[0].nisn });
        else await rpc('guru_unblock_students', { p_nisns: list.map(s => s.nisn) });
        showMessage('Blokir dibuka. Siswa bisa masuk ujian lagi.', false);
        await reload();
    }, 'Buka Blokir');
}

/* ---------- Pantau langsung ---------- */

const isFresh = s => Date.now() - Date.parse(s.last_seen) < 3 * 60000;

async function loadLive() {
    if (!state.sessions.length) $('liveRows').innerHTML = emptyRow(7, 'Memuat sesi...', 'icon-loader-circle animate-spin');
    try {
        state.sessions = await rpc('guru_list_sessions');
        $('liveUpdated').textContent = fmtDate(Date.now(), { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    } catch (error) {
        $('liveRows').innerHTML = emptyRow(7, friendlyError(error), 'icon-database');
        return;
    }
    renderLive();
    clearInterval(state.liveTimer);
    state.liveTimer = setInterval(() => { if (!document.hidden) loadLive(); }, 15000);
}

function sessionBadge(s) {
    if (s.status === 'BLOCKED') return '<span class="pill bg-rose-50 text-rose-700 border-rose-200"><i class="icon-ban text-sm"></i>Diblokir</span>';
    if (s.status === 'FINISHED') return '<span class="pill bg-emerald-50 text-emerald-700 border-emerald-200"><i class="icon-circle-check text-sm"></i>Selesai</span>';
    if (!isFresh(s)) return '<span class="pill bg-slate-100 text-slate-700 border-slate-200"><i class="icon-wifi-off text-sm"></i>Terputus</span>';
    if (s.status === 'AWAY') return '<span class="pill bg-amber-50 text-amber-800 border-amber-200"><i class="icon-eye-off text-sm"></i>Keluar layar</span>';
    return '<span class="pill bg-emerald-700 text-white"><span class="w-1.5 h-1.5 rounded-full bg-white animate-pulse"></span>Online</span>';
}

const sessionKey = s => s.student_nisn + '|' + s.exam_id;

function filteredSessions() {
    const q = $('liveSearch').value.trim().toLowerCase();
    return sortByClass(state.sessions.filter(s => !q || [s.student_name, s.student_nisn, s.student_class, s.room_name, s.subject].some(v => String(v || '').toLowerCase().includes(q))),
        'student_class', 'student_name');
}

// Hanya baris yang sedang tampil, supaya pilihan yang tersembunyi filter tidak ikut terhapus.
const selectedSessions = () => filteredSessions().filter(s => state.sessionSelected.has(sessionKey(s)));

function renderLive() {
    const all = state.sessions;
    const count = fn => all.filter(fn).length;
    const mini = (label, value, tone, icon) => {
        const [card, tile, , number] = TONE[tone];
        return '<div class="stat !p-2.5 md:!p-4 ' + card + '"><div class="flex items-center gap-3"><span class="tile !hidden md:!inline-flex ' + tile + '"><i class="' + icon + '"></i></span>'
            + '<div class="w-full text-center md:text-left"><p class="text-2xl font-black tracking-tight ' + number + '">' + value + '</p><p class="text-xs md:text-[.8125rem] font-medium text-slate-600 leading-tight">' + label + '</p></div></div>'
            + '<i class="ghost-icon !hidden md:!inline-block ' + icon + '" aria-hidden="true"></i></div>';
    };
    $('liveStats').innerHTML = mini('Online', count(s => s.status === 'ONLINE' && isFresh(s)), 'emerald', 'icon-wifi')
        + mini('Keluar layar', count(s => s.status === 'AWAY' && isFresh(s)), 'amber', 'icon-eye-off')
        + mini('Selesai', count(s => s.status === 'FINISHED'), 'purple', 'icon-circle-check')
        + mini('Diblokir', count(s => s.status === 'BLOCKED'), 'rose', 'icon-ban');

    const rows = filteredSessions();
    const selected = selectedSessions().length;
    const p = paginate(rows, state.livePage, MONITOR_PAGE_SIZE);
    state.livePage = p.current;
    $('liveInfo').textContent = pageInfo(p, rows.length, 'sesi');
    renderPager('live', p);
    $('checkAllSessions').checked = p.slice.length > 0 && p.slice.every(s => state.sessionSelected.has(sessionKey(s)));
    $('btnResetSessions').classList.toggle('hidden', !selected);
    $('btnResetSessions').querySelector('span').textContent = 'Reset Terpilih (' + selected + ')';
    $('liveRows').innerHTML = rows.length ? p.slice.map(s => '<tr>'
        + rowCheckbox('session-check', sessionKey(s), state.sessionSelected.has(sessionKey(s)), s.student_name)
        + '<td class="c-main"><p class="font-bold text-slate-900">' + esc(s.student_name) + '</p><p class="sub">' + esc(s.student_nisn) + ' · ' + esc(s.student_class || '-') + ' · ' + esc(s.room_name || '-') + '</p></td>'
        + '<td class="c-info text-slate-800" data-label="Mapel">' + esc(s.subject) + '</td>'
        + '<td class="c-status">' + sessionBadge(s) + '</td>'
        + '<td class="c-info text-slate-600" data-label="Perangkat"><div class="baris"><i class="icon-smartphone"></i>' + esc(s.device || '-') + '</div></td>'
        + '<td class="c-info text-slate-600 whitespace-nowrap" data-label="Terlihat">' + timeAgo(s.last_seen) + '</td>'
        + '<td class="c-act">'
        + (s.status === 'BLOCKED' ? actionButton('data-unblock="' + esc(s.student_nisn) + '"', 'icon-lock-open', 'Buka blokir', s.student_name, 'wide') : '')
        + actionButton('data-session-reset="' + esc(s.student_nisn) + '" data-exam="' + esc(s.exam_id) + '"', 'icon-rotate-ccw', 'Reset', s.student_name, 'red wide') + '</td></tr>').join('')
        : emptyRow(7, all.length ? 'Tidak ada sesi yang cocok.' : 'Belum ada siswa yang masuk ujian.', 'icon-radio-tower');
}

/* ---------- Log pelanggaran ---------- */

async function loadViolations() {
    $('violationRows').innerHTML = emptyRow(6, 'Memuat log...', 'icon-loader-circle animate-spin');
    try {
        state.violations = await rpc('guru_list_violations');
    } catch (error) {
        state.violations = [];
        $('violationRows').innerHTML = emptyRow(6, friendlyError(error), 'icon-database');
        return;
    }
    renderViolations();
}

function filteredViolations() {
    const q = $('violationSearch').value.trim().toLowerCase();
    const day = $('violationDate').value;
    return state.violations.filter(v => (!day || wibDate(v.created_at) === day)
        && (!q || [v.student_name, v.student_nisn, v.student_class, v.student_room, v.subject, v.violation_type].some(x => String(x || '').toLowerCase().includes(q))))
        .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
}

// day: YYYY-MM-DD, atau '' untuk semua tanggal.
function setViolationDay(day) {
    $('violationDate').value = day;
    state.violationPage = 1;
}

function violationEmptyRow() {
    const day = $('violationDate').value;
    if ($('violationSearch').value.trim()) return emptyRow(6, 'Tidak ada pelanggaran untuk filter ini.', 'icon-search');
    // Daftar dari database hanya memuat catatan terbaru.
    const oldest = state.violations.at(-1);
    if (day && state.violations.length >= VIOLATION_LIMIT && day <= wibDate(oldest.created_at)) {
        return emptyRow(6, 'Catatan tanggal ini tidak termuat. Hanya ' + VIOLATION_LIMIT + ' pelanggaran terbaru yang ditampilkan.', 'icon-calendar-x');
    }
    return '<tr><td colspan="6" class="c-empty !py-16 text-center"><i class="icon-shield-check text-5xl mb-3 !block mx-auto w-fit text-emerald-300"></i>'
        + '<p class="text-base font-bold text-slate-700">' + (day ? 'Tidak ada pelanggaran pada ' + fmtDay(day + 'T00:00:00+07:00') : 'Belum ada pelanggaran tercatat') + '</p>'
        + '<p class="text-sm text-slate-500 mt-1">Siswa terpantau aman dan tertib.</p></td></tr>';
}

const selectedViolations = () => filteredViolations().filter(v => state.violationSelected.has(String(v.id)));

function renderViolations() {
    const rows = filteredViolations();
    const selected = selectedViolations().length;
    const p = paginate(rows, state.violationPage, MONITOR_PAGE_SIZE);
    state.violationPage = p.current;
    const day = $('violationDate').value;
    document.querySelectorAll('[data-violation-filter]').forEach(b => {
        const on = day === (b.dataset.violationFilter === 'today' ? todayWib() : '');
        b.classList.toggle('on', on);
        b.setAttribute('aria-pressed', on);
    });
    $('violationInfo').textContent = pageInfo(p, rows.length, 'pelanggaran');
    renderPager('violation', p);
    $('checkAllViolations').checked = p.slice.length > 0 && p.slice.every(v => state.violationSelected.has(String(v.id)));
    $('btnDeleteViolations').classList.toggle('hidden', !selected);
    $('btnDeleteViolations').querySelector('span').textContent = 'Hapus Terpilih (' + selected + ')';
    $('btnPrintViolations').querySelector('span').textContent = 'Cetak Berita Acara' + (selected ? ' (' + selected + ')' : '');
    $('violationRows').innerHTML = rows.length ? p.slice.map(v => '<tr>'
        + rowCheckbox('violation-check', v.id, state.violationSelected.has(String(v.id)), 'pelanggaran ' + v.student_name)
        + '<td class="c-info" data-label="Waktu"><div><p class="baris font-semibold text-slate-800"><i class="icon-clock"></i>' + fmtTime(v.created_at) + ' WIB</p><p class="sub whitespace-nowrap">' + fmtDay(v.created_at) + '</p></div></td>'
        + '<td class="c-main"><p class="font-bold text-slate-900">' + esc(v.student_name) + '</p><p class="sub">' + esc(v.student_nisn) + ' · ' + esc(v.student_class || '-') + ' · ' + esc(v.student_room || '-') + '</p></td>'
        + '<td class="c-info text-slate-800" data-label="Mapel">' + esc(v.subject) + '</td>'
        + '<td class="c-info" data-label="Pelanggaran"><div class="flex flex-wrap items-center gap-x-2 gap-y-1"><span class="pill bg-rose-50 text-rose-700 uppercase !whitespace-normal">' + esc(v.violation_type) + '</span> '
        + (v.action_taken === 'BLOCKED' ? '<span class="pill bg-rose-600 text-white"><i class="icon-ban text-sm"></i>Diblokir</span>' : '<span class="pill bg-amber-50 text-amber-800 border-amber-200">Peringatan</span>') + '</div></td>'
        + '<td class="c-act">' + (v.action_taken === 'BLOCKED' ? actionButton('data-unblock="' + esc(v.student_nisn) + '"', 'icon-lock-open', 'Buka blokir', v.student_name, 'wide') : '')
        + actionButton('data-violation-del="' + esc(v.id) + '"', 'icon-trash-2', 'Hapus', 'pelanggaran ' + v.student_name, 'red') + '</td></tr>').join('')
        : violationEmptyRow();
}

// Mencetak baris yang dicentang. Jika tidak ada, semua baris sesuai filter (termasuk halaman lain).
// Judul halaman dipakai browser sebagai nama file saat "Simpan sebagai PDF".
async function printViolations() {
    const selected = selectedViolations();
    const rows = sortByClass(selected.length ? selected : filteredViolations(), 'student_class', 'student_name');
    if (!rows.length) return showMessage('Tidak ada pelanggaran untuk dicetak.');

    let kop = {};
    try { kop = await rpc('guru_get_letterhead'); } catch (error) { console.error(error); }

    const school = kop.school_name || state.account.school_name;
    const subjects = [...new Set(rows.map(v => v.subject).filter(Boolean))];
    const longDay = v => fmtDate(v, { day: 'numeric', month: 'long', year: 'numeric' });
    const times = rows.map(v => Date.parse(v.created_at));
    const [first, last] = [longDay(Math.min(...times)), longDay(Math.max(...times))];
    const contact = [kop.email && 'Email: ' + kop.email, kop.website && 'Website: ' + kop.website].filter(Boolean).join(' | ');

    $('printArea').innerHTML = '<div class="ba"><div class="ba-kop">'
        + (kop.logo_url ? '<img alt="" src="' + esc(kop.logo_url) + '">' : '')
        + '<div>' + (kop.education_department ? '<h2>' + esc(kop.education_department.toUpperCase()) + '</h2>' : '')
        + '<h1>' + esc(school.toUpperCase()) + '</h1>'
        + (kop.address ? '<p>' + esc(kop.address) + '</p>' : '')
        + (contact ? '<p class="kontak">' + esc(contact) + '</p>' : '') + '</div></div>'
        + '<div class="ba-judul">BERITA ACARA LAPORAN PELANGGARAN UJIAN</div>'
        + '<p>Pada hari ini, tanggal <b>' + esc(first === last ? first : first + ' s.d. ' + last) + '</b>, telah dilaporkan aktivitas pelanggaran pada sistem Smart Exam sebagai berikut:</p>'
        + '<table><thead><tr><th>Waktu</th><th>Identitas Siswa</th><th>Mapel</th><th>Keterangan</th></tr></thead><tbody>'
        + rows.map(v => '<tr><td class="tengah">' + esc(fmtDate(v.created_at, { day: 'numeric', month: 'short', year: 'numeric' })) + ', ' + esc(fmtTime(v.created_at)) + '</td>'
            + '<td>' + esc([v.student_name, v.student_class].filter(Boolean).join(' ') + (v.student_room ? ' • ' + v.student_room : '')) + '</td>'
            + '<td class="tengah">' + esc(v.subject) + '</td>'
            // Nomor urut "(3) " di depan jenis pelanggaran tidak dicetak.
            + '<td>' + esc(String(v.violation_type || '').replace(/^\(\d+\)\s*/, '').toUpperCase()) + '</td></tr>').join('')
        + '</tbody></table>'
        + '<div class="ba-ttd"><p>..............., .................... 20....</p><p style="margin-top:14px">Pengawas Ujian,</p><p style="margin-top:60px"><b>( ........................................... )</b></p></div></div>';

    const logo = $('printArea').querySelector('img');
    if (logo) await logo.decode().catch(() => logo.remove());

    const title = document.title;
    document.title = ('Berita Acara ' + (subjects.length > 3 ? 'Beberapa Mapel' : subjects.join(', ')) + ' - ' + school).replace(/[\\/:*?"<>|]+/g, '-');
    document.body.classList.add('printing');
    window.addEventListener('afterprint', () => {
        document.title = title;
        document.body.classList.remove('printing');
        $('printArea').innerHTML = '';
    }, { once: true });
    window.print();
}

/* ---------- Pengaturan ---------- */

async function loadSettings() {
    const { account } = state;
    const plan = account.plan;
    const rows = [
        ['Sekolah', account.school_name, 'icon-school'], ['NPSN', account.npsn, 'icon-hash'], ['Admin', account.operator_name, 'icon-user'],
        ['Paket', plan.name + (account.plan_expires_at && plan.code !== 'free' ? ' (sampai ' + new Date(new Date(account.plan_expires_at) - 1).toLocaleDateString('id-ID', { dateStyle: 'long', timeZone: TZ }) + ')' : ''), 'icon-crown'],
        ['Login', account.npsn + ' + password', 'icon-key-round']
    ];
    $('profileList').innerHTML = rows.map(([k, v, icon]) => '<div class="flex items-center gap-3 py-3 border-b border-slate-100 last:border-0"><span class="tile sm bg-purple-50 text-purple-600"><i class="' + icon + '"></i></span>'
        + '<div class="min-w-0"><dt class="text-[.8125rem] text-slate-500">' + k + '</dt><dd class="text-sm font-bold text-slate-800">' + esc(v) + '</dd></div></div>').join('');
    $('waProfile').href = waLink(['Halo Admin Smart Exam, kami ingin mengubah data / password akun.', ...schoolLines(account)]);

    const canEdit = hasFeature('exam_settings');
    const canMulti = hasFeature('multi_device');
    $('settingsLock').classList.toggle('hidden', canEdit);
    $('multiDeviceLock').classList.toggle('hidden', canMulti);
    [...$('settingsForm').elements].forEach(el => el.disabled = !canEdit);
    $('setMultiDevice').disabled = !canEdit || !canMulti;
    $('btnSaveSettings').innerHTML = canEdit ? '<i class="icon-save"></i>Simpan Pengaturan' : '<i class="icon-lock"></i>Tersedia di paket Plus';
    $('btnSaveSettings').className = (canEdit ? 'primary' : 'ghost') + ' w-full mt-auto';
    $('btnSaveSettings').disabled = false;
    $('btnSaveSettings').dataset.locked = canEdit ? '' : '1';

    try {
        const cfg = await rpc('guru_get_settings');
        const max = String(cfg.max_violation || 'UNLIMITED').toUpperCase();
        if (![...$('setMaxViolation').options].some(o => o.value === max)) $('setMaxViolation').add(new Option(max, max));
        $('setMaxViolation').value = max;
        $('setAutoKick').checked = String(cfg.auto_kick_enabled).toUpperCase() === 'TRUE';
        $('setMinExit').value = parseInt(cfg.min_exit_minutes || '0', 10) || 0;
        $('setMultiDevice').checked = String(cfg.allow_multi_device).toUpperCase() === 'TRUE';
    } catch (error) {
        showMessage(friendlyError(error));
    }
}

// Formulir hanya dibuka jika datanya terbaca, supaya kop lama tidak tertimpa isian kosong.
async function openLetterhead() {
    const kop = await rpc('guru_get_letterhead');
    $('kopDepartment').value = kop.education_department || '';
    $('kopAddress').value = kop.address || '';
    $('kopEmail').value = kop.email || '';
    $('kopWebsite').value = kop.website || '';
    $('kopLogoFile').value = '';
    showLogo(kop.logo_url || '');
    openModal('letterheadModal');
}

function showLogo(src) {
    state.logo = src;
    if (src) $('kopLogo').src = src;
    $('kopLogo').classList.toggle('hidden', !src);
    $('btnRemoveLogo').classList.toggle('hidden', !src);
}

// Logo diperkecil di browser lalu disimpan sebagai data URL.
async function readLogo(file) {
    const image = await createImageBitmap(file);
    const scale = Math.min(1, 240 / Math.max(image.width, image.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(image.width * scale));
    canvas.height = Math.max(1, Math.round(image.height * scale));
    canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/png');
}

/* ---------- Peristiwa ---------- */

function bindEvents() {
    $('btnRecheck').addEventListener('click', route);
    document.querySelectorAll('.logout').forEach(b => b.addEventListener('click', async () => { await guruDb.auth.signOut(); goToLogin(); }));
    document.addEventListener('click', e => {
        const close = e.target.closest('.close-modal');
        if (close) closeModal(close);
        else if (e.target.classList.contains('modal')) closeModal(e.target);
        const go = e.target.closest('[data-go]');
        if (go) switchPage(go.dataset.go);
    });
    document.addEventListener('keydown', e => {
        if (e.key === 'Escape') document.querySelectorAll('.modal.flex').forEach(closeModal);
    });
    $('confirmOk').addEventListener('click', async () => {
        const action = confirmAction;
        await withButton($('confirmOk'), async () => { await action(); closeModal($('confirmModal')); });
    });

    // Sidebar
    $('btnMenu').addEventListener('click', () => { $('sidebar').classList.remove('-translate-x-full'); $('sideBackdrop').classList.remove('hidden'); });
    $('sideBackdrop').addEventListener('click', closeSidebarMobile);
    $('btnCloseMenu').addEventListener('click', closeSidebarMobile);
    $('message').addEventListener('click', () => $('message').classList.add('hidden'));
    $('btnCollapse').addEventListener('click', () => setCollapsed(true));
    $('btnExpand').addEventListener('click', () => setCollapsed(false));
    if (localStorage.getItem('smartexam-guru-sidebar') === 'collapsed' && innerWidth >= 768) setCollapsed(true);

    // Siswa
    $('studentSearch').addEventListener('input', () => { state.studentPage = 1; renderStudents(); });
    $('studentPrev').addEventListener('click', () => { state.studentPage--; renderStudents(); });
    $('studentNext').addEventListener('click', () => { state.studentPage++; renderStudents(); });
    $('checkAllStudents').addEventListener('change', e => {
        paginate(filteredStudents(), state.studentPage).slice.forEach(s => e.target.checked ? state.studentSelected.add(s.nisn) : state.studentSelected.delete(s.nisn));
        renderStudents();
    });
    $('studentRows').addEventListener('change', e => {
        if (!e.target.classList.contains('student-check')) return;
        e.target.checked ? state.studentSelected.add(e.target.value) : state.studentSelected.delete(e.target.value);
        renderStudents();
    });
    $('studentRows').addEventListener('click', e => {
        const b = e.target.closest('button');
        if (!b) return;
        const find = nisn => state.students.find(s => s.nisn === nisn);
        if (b.dataset.studentEdit) openStudentModal(find(b.dataset.studentEdit));
        if (b.dataset.studentDel) {
            const s = find(b.dataset.studentDel);
            confirmDialog('Hapus siswa?', s.full_name + ' (' + s.nisn + ') akan dihapus dari data siswa.', async () => {
                await rpc('guru_delete_students', { p_nisns: [s.nisn] });
                showMessage('Siswa dihapus.', false);
                await loadStudents();
            }, 'Hapus');
        }
        if (b.dataset.studentOff) {
            const s = find(b.dataset.studentOff);
            confirmDialog('Nonaktifkan siswa?', s.full_name + ' tidak bisa masuk ujian sampai diaktifkan lagi.', async () => {
                await rpc('guru_set_student_status', { p_nisn: s.nisn, p_active: false });
                await loadStudents();
            }, 'Nonaktifkan');
        }
        if (b.dataset.unblock) confirmUnblock([find(b.dataset.unblock)], loadStudents);
        if (b.dataset.studentOn) {
            withButton(b, async () => {
                await rpc('guru_set_student_status', { p_nisn: b.dataset.studentOn, p_active: true });
                showMessage('Siswa diaktifkan.', false);
                await loadStudents();
            });
        }
    });
    $('btnUnblockStudents').addEventListener('click', () => confirmUnblock(selectedBlocked(), loadStudents));
    $('btnDeleteStudents').addEventListener('click', () => {
        const list = [...state.studentSelected];
        confirmDialog('Hapus ' + list.length + ' siswa?', 'Data siswa terpilih akan dihapus permanen.', async () => {
            const n = await rpc('guru_delete_students', { p_nisns: list });
            showMessage(n + ' siswa dihapus.', false);
            await loadStudents();
        }, 'Hapus');
    });
    $('btnAddStudent').addEventListener('click', () => {
        const { max_students: quota } = state.account.plan;
        if (quota != null && state.students.length >= quota) {
            return openLimit('Kuota siswa penuh', 'Tidak bisa menambah siswa karena paket ' + state.account.plan.name + ' maksimal ' + quota
                + ' siswa. Data sekolah sudah berisi ' + state.students.length + ' siswa.', 'students', state.students.length + 1);
        }
        openStudentModal(null);
    });
    $('stPhotoFile').addEventListener('change', async e => {
        const file = e.target.files[0];
        if (!file) return;
        try { showPhoto(await readPhoto(file)); }
        catch (error) { console.error(error); showMessage('Gambar tidak bisa dibaca. Pakai PNG atau JPG.'); }
    });
    $('btnRemovePhoto').addEventListener('click', () => { $('stPhotoFile').value = ''; showPhoto(null); });
    $('studentForm').addEventListener('submit', e => {
        e.preventDefault();
        const nisn = $('stNisn').value.trim();
        withButton($('btnSaveStudent'), async () => {
            await rpc('guru_save_student', {
                p_old_nisn: $('stOldNisn').value || null, p_nisn: nisn, p_full_name: $('stName').value.trim(),
                p_class: $('stClass').value.trim().toUpperCase(), p_room: $('stRoom').value.trim(), p_grade: $('stGrade').value.trim(),
                p_description: $('stDesc').value.trim().toUpperCase()
            });
            // Data sudah tersimpan: jika fotonya gagal, "Simpan" berikutnya mengubah siswa yang sama.
            state.photos.delete($('stOldNisn').value);
            $('stOldNisn').value = nisn;
            if (state.newPhoto !== undefined) await rpc('guru_save_student_photo', { p_nisn: nisn, p_photo: state.newPhoto });
            state.photos.delete(nisn);
            closeModal($('studentModal'));
            showMessage('Data siswa disimpan.', false);
            await loadStudents();
        });
    });

    // Import
    const importLimit = () => state.account.plan.max_import ?? 100;
    // Yang memakai kuota hanya Id baru; Id yang sudah ada cukup diperbarui.
    function importProblem(rows) {
        const { plan } = state.account;
        const known = new Set(state.students.map(s => s.nisn));
        const added = new Set(rows.filter(r => r.nisn && r.full_name && !known.has(r.nisn)).map(r => r.nisn)).size;
        const have = state.students.length;
        if (plan.max_students != null && added && have + added > plan.max_students) {
            const left = Math.max(0, plan.max_students - have);
            return {
                title: 'Tidak bisa menambah ' + added + ' siswa',
                text: 'Paket ' + plan.name + ' maksimal ' + plan.max_students + ' siswa. ' + (have ? 'Sudah terisi ' + have + ', ' : '')
                    + (left ? (have ? 'sisa kuota ' + left + '. ' : '') + 'Kurangi ' + (added - left) + ' baris atau tingkatkan paket.' : 'kuota sudah habis.'),
                plan: planFor('students', have + added),
                reason: 'kebutuhan ' + (have + added) + ' siswa'
            };
        }
        if (rows.length > importLimit()) {
            return {
                title: 'Terlalu banyak data sekali impor',
                text: rows.length + ' baris terbaca, paket ' + plan.name + ' maksimal ' + importLimit() + ' baris sekali impor. Bagi menjadi beberapa kali impor.'
            };
        }
        return null;
    }
    function renderImportProblem(rows) {
        const problem = importProblem(rows);
        $('importBlock').classList.toggle('hidden', !problem);
        $('btnSaveImport').disabled = !!problem;
        if (!problem) return;
        $('importBlockTitle').textContent = problem.title;
        $('importBlockText').textContent = problem.text;
        $('importBlockPlan').classList.toggle('hidden', !problem.plan);
        if (problem.plan) {
            $('importBlockPlanName').textContent = 'Paket ' + problem.plan.name;
            $('importBlockPlanNote').textContent = problem.plan.note;
            $('waImport').href = upgradeLink(problem.plan.name, problem.reason);
        }
        $('importBlock').scrollIntoView({ block: 'center' });
    }
    const grades = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '10', '11', '12'];
    $('importGrade').append(...grades.map(g => new Option('Kelas ' + g, g)), new Option('Universitas', 'University'));
    $('btnImport').addEventListener('click', () => {
        const { plan } = state.account;
        $('importForm').reset();
        $('importPreview').textContent = '';
        renderImportProblem([]);
        $('importLimit').textContent = 'Paket ' + plan.name + ': maksimal ' + importLimit() + ' siswa sekali impor'
            + (plan.max_students == null ? '.' : ', sisa kuota ' + Math.max(0, plan.max_students - state.students.length) + ' siswa baru.');
        openModal('importModal');
    });
    $('importText').addEventListener('input', () => {
        const rows = parseImport($('importText').value);
        const bad = rows.filter(r => !r.nisn || !r.full_name).length;
        $('importPreview').textContent = rows.length ? rows.length + ' baris terbaca' + (bad ? ', ' + bad + ' tanpa Id/nama akan dilewati' : '') + '. Contoh: ' + rows[0].nisn + ' · ' + rows[0].full_name + ' · ' + (rows[0].class_name || '-') : '';
        renderImportProblem(rows);
    });
    $('importForm').addEventListener('submit', e => {
        e.preventDefault();
        const rows = parseImport($('importText').value).map(r => ({ ...r, class_name: r.class_name.toUpperCase(), description: r.description.toUpperCase() }));
        if (!rows.length) return showMessage('Tidak ada baris yang terbaca.');
        if (importProblem(rows)) return renderImportProblem(rows);
        withButton($('btnSaveImport'), async () => {
            const r = await rpc('guru_import_students', { p_rows: rows, p_grade: $('importGrade').value });
            closeModal($('importModal'));
            showMessage(r.added + ' ditambahkan, ' + r.updated + ' diperbarui' + (r.skipped ? ', ' + r.skipped + ' dilewati (Id tidak valid, dipakai sekolah lain, atau kuota penuh)' : '') + '.', !!r.skipped && !r.added && !r.updated);
            await loadStudents();
        });
    });

    // Jadwal
    $('examSearch').addEventListener('input', () => { state.examPage = 1; renderExams(); });
    document.querySelectorAll('[data-exam-filter]').forEach(b => b.addEventListener('click', () => { state.examFilter = b.dataset.examFilter; state.examPage = 1; renderExams(); }));
    $('examPrev').addEventListener('click', () => { state.examPage--; renderExams(); });
    $('examNext').addEventListener('click', () => { state.examPage++; renderExams(); });
    $('checkAllExams').addEventListener('change', e => {
        paginate(filteredExams(), state.examPage).slice.forEach(x => e.target.checked ? state.examSelected.add(x.exam_id) : state.examSelected.delete(x.exam_id));
        renderExams();
    });
    $('examRows').addEventListener('change', e => {
        if (!e.target.classList.contains('exam-check')) return;
        const id = Number(e.target.value);
        e.target.checked ? state.examSelected.add(id) : state.examSelected.delete(id);
        renderExams();
    });
    $('examRows').addEventListener('click', e => {
        const b = e.target.closest('button');
        if (!b) return;
        const find = id => state.exams.find(x => String(x.exam_id) === id);
        if (b.dataset.examEdit) openExamModal(find(b.dataset.examEdit));
        if (b.dataset.examCopy) openExamModal(find(b.dataset.examCopy), true);
        if (b.dataset.examDel) {
            const x = find(b.dataset.examDel);
            confirmDialog('Hapus jadwal?', x.subject + ' (' + x.target_class + ') pada ' + fmtDay(x.start_time) + ' akan dihapus.', async () => {
                await rpc('guru_delete_exams', { p_ids: [x.exam_id] });
                showMessage('Jadwal dihapus.', false);
                await loadExams();
            }, 'Hapus');
        }
    });
    $('btnDeleteExams').addEventListener('click', () => {
        const list = [...state.examSelected];
        confirmDialog('Hapus ' + list.length + ' jadwal?', 'Jadwal terpilih akan dihapus permanen.', async () => {
            const n = await rpc('guru_delete_exams', { p_ids: list });
            showMessage(n + ' jadwal dihapus.', false);
            await loadExams();
        }, 'Hapus');
    });
    $('btnAddExam').addEventListener('click', () => openExamModal(null));
    document.querySelectorAll('[data-random]').forEach(b => b.addEventListener('click', () => { $(b.dataset.random).value = randomToken(); }));
    $('examForm').addEventListener('submit', e => {
        e.preventDefault();
        const day = $('exDate').value;
        const start = new Date(day + 'T' + $('exStart').value + ':00+07:00');
        let offset = Number($('exId').dataset.dayOffset) || 0;
        let end = new Date(Date.parse(day + 'T' + $('exEnd').value + ':00+07:00') + offset * 86400000);
        // Jam selesai lebih kecil dari jam mulai = melewati tengah malam.
        if (end <= start && offset === 0) end = new Date(end.getTime() + 86400000);
        if (end <= start) return showMessage('Waktu selesai harus setelah waktu mulai.');
        const { max_exams_per_day: perDay, name } = state.account.plan;
        const sameDay = state.exams.filter(x => String(x.exam_id) !== $('exId').value && wibDate(x.start_time) === day).length;
        if (perDay != null && sameDay >= perDay) {
            return openLimit('Batas jadwal per hari tercapai', 'Paket ' + name + ' maksimal ' + perDay + ' jadwal per hari. Tanggal ' + fmtDay(start)
                + ' sudah berisi ' + sameDay + ' jadwal. Pilih tanggal lain atau tingkatkan paket.', 'perDay', sameDay + 1);
        }
        withButton($('btnSaveExam'), async () => {
            await rpc('guru_save_exam', {
                p_exam_id: $('exId').value ? Number($('exId').value) : null,
                p_subject: $('exSubject').value.trim(), p_target_class: $('exTarget').value.trim(),
                p_start: start.toISOString(), p_end: end.toISOString(), p_duration: Number($('exDuration').value),
                p_link: $('exLink').value.trim(), p_entry_token: $('exEntry').value.trim(), p_exit_token: $('exExit').value.trim()
            });
            closeModal($('examModal'));
            showMessage('Jadwal disimpan.', false);
            await loadExams();
        });
    });

    // Pantau langsung & pelanggaran
    $('liveSearch').addEventListener('input', () => { state.livePage = 1; renderLive(); });
    $('livePrev').addEventListener('click', () => { state.livePage--; renderLive(); });
    $('liveNext').addEventListener('click', () => { state.livePage++; renderLive(); });
    $('btnLiveRefresh').addEventListener('click', async () => {
        const icon = $('btnLiveRefresh').querySelector('i');
        icon.classList.add('animate-spin');
        await loadLive();
        icon.classList.remove('animate-spin');
    });
    $('checkAllSessions').addEventListener('change', e => {
        paginate(filteredSessions(), state.livePage, MONITOR_PAGE_SIZE).slice.forEach(s => e.target.checked ? state.sessionSelected.add(sessionKey(s)) : state.sessionSelected.delete(sessionKey(s)));
        renderLive();
    });
    $('liveRows').addEventListener('change', e => {
        if (!e.target.classList.contains('session-check')) return;
        e.target.checked ? state.sessionSelected.add(e.target.value) : state.sessionSelected.delete(e.target.value);
        renderLive();
    });
    const resetNote = 'Siswa yang sedang mengerjakan otomatis dikeluarkan. Pelanggaran dan status blokir tidak berubah.';
    $('liveRows').addEventListener('click', e => {
        const b = e.target.closest('button');
        if (!b) return;
        if (b.dataset.unblock) {
            const s = state.sessions.find(x => x.student_nisn === b.dataset.unblock);
            confirmUnblock([{ nisn: s.student_nisn, full_name: s.student_name }], loadLive);
        }
        if (b.dataset.sessionReset) {
            confirmDialog('Reset sesi siswa?', 'Sesi ujian ini dihapus. ' + resetNote, async () => {
                await rpc('guru_reset_sessions', { p_nisn: b.dataset.sessionReset, p_exam_id: b.dataset.exam });
                showMessage('Sesi direset.', false);
                await loadLive();
            }, 'Reset');
        }
    });
    $('btnResetSessions').addEventListener('click', () => {
        const list = selectedSessions();
        confirmDialog('Reset ' + list.length + ' sesi?', 'Sesi terpilih dihapus. ' + resetNote, async () => {
            const n = await rpc('guru_reset_session_list', { p_sessions: list.map(s => ({ nisn: s.student_nisn, exam_id: String(s.exam_id) })) });
            state.sessionSelected.clear();
            showMessage(n + ' sesi direset.', false);
            await loadLive();
        }, 'Reset');
    });
    $('btnResetAllSessions').addEventListener('click', () => confirmDialog('Reset semua sesi?', 'Semua sesi ujian sekolah dihapus. ' + resetNote, async () => {
        const n = await rpc('guru_reset_sessions', { p_nisn: null, p_exam_id: null });
        state.sessionSelected.clear();
        showMessage(n + ' sesi dihapus.', false);
        await loadLive();
    }, 'Reset Semua'));
    [['violationSearch', 'input'], ['violationDate', 'change']].forEach(([id, type]) =>
        $(id).addEventListener(type, () => { state.violationPage = 1; renderViolations(); }));
    document.querySelectorAll('[data-violation-filter]').forEach(b => b.addEventListener('click', () => {
        setViolationDay(b.dataset.violationFilter === 'today' ? todayWib() : '');
        renderViolations();
    }));
    $('violationPrev').addEventListener('click', () => { state.violationPage--; renderViolations(); });
    $('violationNext').addEventListener('click', () => { state.violationPage++; renderViolations(); });
    $('checkAllViolations').addEventListener('change', e => {
        paginate(filteredViolations(), state.violationPage, MONITOR_PAGE_SIZE).slice.forEach(v => e.target.checked ? state.violationSelected.add(String(v.id)) : state.violationSelected.delete(String(v.id)));
        renderViolations();
    });
    $('violationRows').addEventListener('change', e => {
        if (!e.target.classList.contains('violation-check')) return;
        e.target.checked ? state.violationSelected.add(e.target.value) : state.violationSelected.delete(e.target.value);
        renderViolations();
    });
    $('violationRows').addEventListener('click', e => {
        const b = e.target.closest('button');
        if (!b) return;
        if (b.dataset.violationDel) return confirmDeleteViolations([b.dataset.violationDel]);
        const v = state.violations.find(x => x.student_nisn === b.dataset.unblock);
        confirmUnblock([{ nisn: v.student_nisn, full_name: v.student_name }], loadViolations);
    });
    $('btnPrintViolations').addEventListener('click', printViolations);
    const releaseNote = ' Siswa terblokir yang pelanggarannya habis akan aktif kembali. Cetak berita acara dulu jika perlu.';
    const confirmDeleteViolations = ids => {
        const one = ids.length === 1 && state.violations.find(v => String(v.id) === ids[0]);
        confirmDialog('Hapus ' + ids.length + ' pelanggaran?', (one ? 'Catatan ' + one.student_name + ' (' + one.subject + ', ' + fmtDay(one.created_at) + ' ' + fmtTime(one.created_at) + ' WIB)' : 'Catatan terpilih')
            + ' dihapus permanen.' + releaseNote, async () => {
            const n = await rpc('guru_delete_violations', { p_ids: ids });
            ids.forEach(id => state.violationSelected.delete(id));
            showMessage(n + ' catatan dihapus.', false);
            await loadViolations();
        }, 'Hapus');
    };
    $('btnDeleteViolations').addEventListener('click', () => confirmDeleteViolations(selectedViolations().map(v => String(v.id))));
    $('btnClearViolations').addEventListener('click', () => confirmDialog('Hapus semua pelanggaran?', 'Seluruh log pelanggaran sekolah dari semua tanggal dihapus permanen, bukan hanya yang sedang tampil.' + releaseNote, async () => {
        const n = await rpc('guru_clear_violations');
        state.violationSelected.clear();
        showMessage(n + ' catatan dihapus.', false);
        await loadViolations();
    }, 'Hapus Semua'));

    // Kop berita acara
    $('btnLetterhead').addEventListener('click', () => withButton($('btnLetterhead'), openLetterhead));
    $('kopLogoFile').addEventListener('change', async e => {
        const file = e.target.files[0];
        if (!file) return;
        try { showLogo(await readLogo(file)); }
        catch (error) { console.error(error); showMessage('Gambar tidak bisa dibaca. Pakai PNG atau JPG.'); }
    });
    $('btnRemoveLogo').addEventListener('click', () => { $('kopLogoFile').value = ''; showLogo(''); });
    $('letterheadForm').addEventListener('submit', e => {
        e.preventDefault();
        withButton($('btnSaveLetterhead'), async () => {
            await rpc('guru_save_letterhead', {
                p_department: $('kopDepartment').value, p_address: $('kopAddress').value, p_email: $('kopEmail').value,
                p_website: $('kopWebsite').value, p_logo: state.logo
            });
            closeModal($('letterheadModal'));
            showMessage('Kop berita acara disimpan.', false);
        });
    });

    // Pengaturan
    $('settingsForm').addEventListener('submit', e => {
        e.preventDefault();
        if ($('btnSaveSettings').dataset.locked) return openUpgrade({ label: 'Pengaturan keamanan ujian', plan: 'Plus' });
        withButton($('btnSaveSettings'), async () => {
            await rpc('guru_save_settings', {
                p_max_violation: $('setMaxViolation').value, p_auto_kick: $('setAutoKick').checked,
                p_min_exit: Number($('setMinExit').value) || 0, p_multi_device: $('setMultiDevice').checked
            });
            showMessage('Pengaturan disimpan.', false);
        });
    });
}

// Tautan langsung seperti guru.html#exams, juga saat hash diubah di halaman yang sama.
window.addEventListener('hashchange', () => {
    const key = location.hash.slice(1);
    const item = PAGES[key];
    if (!state.account?.is_active || !item || key === state.page) return;
    if (!hasFeature(item.feature)) return openUpgrade(item);
    if (!item.soon) switchPage(key);
});

bindEvents();
route();
