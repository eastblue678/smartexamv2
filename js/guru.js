/* SMART EXAM V2 - DASHBOARD GURU
   Tata letak mengikuti panel admin smartexam.admin. Semua data lewat fungsi
   guru_* di Supabase (db/007_dashboard_guru.sql): dibatasi ke sekolah akun yang
   masuk, dan batas/fitur paket diperiksa di server. */

const $ = id => document.getElementById(id);
const TZ = 'Asia/Jakarta';
const PAGE_SIZE = 10;

// plan = paket terendah yang membuka menu; feature = kode di tabel plans.
const PAGES = {
    dashboard: { label: 'Dashboard', icon: 'fa-gauge', subtitle: 'Ringkasan ujian dan siswa sekolah Anda.' },
    students: { label: 'Data Siswa', icon: 'fa-users', subtitle: 'Kelola data peserta ujian dan informasi kelas.' },
    exams: { label: 'Jadwal Ujian', icon: 'fa-calendar-days', subtitle: 'Atur jadwal, mata pelajaran, dan token ujian.' },
    live: { label: 'Pantau Langsung', icon: 'fa-tower-broadcast', feature: 'live_monitor', plan: 'Pro', group: 'Fitur Lanjutan', subtitle: 'Pantau status siswa yang sedang ujian.' },
    violations: { label: 'Log Pelanggaran', icon: 'fa-triangle-exclamation', feature: 'violations', plan: 'Plus', group: 'Fitur Lanjutan', subtitle: 'Pantau indikasi kecurangan dan cetak berita acara.' },
    settings: { label: 'Pengaturan', icon: 'fa-sliders', group: 'Fitur Lanjutan', subtitle: 'Profil sekolah dan keamanan ujian.' },
    reports: { label: 'Laporan', icon: 'fa-file-lines', feature: 'reports', plan: 'Pro', group: 'Fitur Lanjutan', soon: true }
};

const PLAN_STYLE = {
    free: 'bg-slate-200 text-slate-700',
    plus: 'bg-sky-100 text-sky-700',
    pro: 'bg-amber-100 text-amber-700'
};

const state = {
    account: null,
    page: 'dashboard',
    students: [], studentPage: 1, studentSelected: new Set(),
    exams: [], examPage: 1, examSelected: new Set(), examFilter: 'today',
    sessions: [], sessionSelected: new Set(),
    violations: [], violationSelected: new Set(),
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
    icon.className = 'mr-2 fas ' + (isError ? 'fa-circle-exclamation' : 'fa-circle-check');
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

function emptyRow(cols, text, icon = 'fa-inbox') {
    return '<tr><td colspan="' + cols + '" class="c-empty py-12 text-center text-slate-600"><i class="fas ' + icon + ' text-2xl mb-3 block text-slate-400"></i><span class="text-sm">' + esc(text) + '</span></td></tr>';
}

// Tombol di baris tabel: ikon saja di layar lebar, ikon dan tulisan di HP.
// kind: '' biasa, 'red' menghapus data, 'wide' selalu bertulisan.
function actionButton(attrs, icon, label, who, kind = '') {
    return '<button type="button" class="icon-btn ' + kind + '" ' + attrs + ' title="' + label + '" aria-label="' + label + ': ' + esc(who) + '">'
        + '<i class="fas ' + icon + '"></i><span class="act-text">' + label + '</span></button>';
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

const targetLabel = target => String(target || '').trim().toUpperCase() === 'ALL' ? 'Semua siswa' : 'Kelas ' + target;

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
    button.innerHTML = '<i class="fas fa-circle-notch fa-spin"></i> Memproses...';
    try { return await task(); }
    catch (error) { console.error(error); showMessage(friendlyError(error)); }
    finally { button.disabled = false; button.innerHTML = html; }
}

function paginate(rows, page) {
    const pages = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
    const current = Math.min(Math.max(1, page), pages);
    const start = (current - 1) * PAGE_SIZE;
    return { current, pages, start, slice: rows.slice(start, start + PAGE_SIZE) };
}

function pageInfo(p, total, noun) {
    if (!total) return 'Tidak ada ' + noun;
    return 'Menampilkan ' + (p.start + 1) + ' - ' + Math.min(p.start + PAGE_SIZE, total) + ' dari ' + total + ' ' + noun;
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

function nextPlanName() {
    return state.account.plan.code === 'free' ? 'Plus' : 'Pro';
}

function setupShell() {
    const { account } = state;
    const plan = account.plan;
    $('sideSchool').textContent = account.school_name;
    $('planBadge').textContent = 'Paket ' + plan.name;
    $('planBadge').className = 'pill ' + (PLAN_STYLE[plan.code] || PLAN_STYLE.free);

    const upgradeLink = waLink(['Halo Admin Smart Exam, kami ingin meningkatkan paket ke ' + nextPlanName() + '.', ...schoolLines(account)]);
    $('upgradeCard').classList.toggle('hidden', plan.code === 'pro');
    $('upgradeTarget').textContent = nextPlanName();
    $('waUpgradeCard').href = upgradeLink;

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
        button.innerHTML = '<i class="fas ' + item.icon + ' menu-icon"></i><span class="side-text flex-1">' + esc(item.label) + '</span>'
            + (locked ? '<i class="side-text fas fa-lock text-xs"></i>' : item.soon ? '<span class="side-text pill bg-slate-100 text-slate-600">Segera</span>' : '');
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

    ({ dashboard: loadOverview, students: loadStudents, exams: loadExams, live: loadLive,
       violations: loadViolations, settings: loadSettings })[key]?.();
}

function openUpgrade(item) {
    $('upgradeFeature').textContent = item.label;
    $('upgradePlan').textContent = item.plan;
    $('waUpgrade').href = waLink([
        'Halo Admin Smart Exam, kami tertarik dengan paket ' + item.plan + ' (' + item.label + ').',
        ...schoolLines(state.account)
    ]);
    openModal('upgradeModal');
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
    return '<div class="card p-4 md:p-5"><div class="flex items-start justify-between gap-2">'
        + '<span class="text-sm font-semibold text-slate-700">' + esc(label) + '</span>'
        + '<span class="hidden sm:flex w-9 h-9 shrink-0 rounded-lg items-center justify-center ' + tone + '"><i class="fas ' + icon + '"></i></span></div>'
        + '<div class="text-3xl font-extrabold text-slate-900 mt-1 tabular-nums">' + esc(value) + '</div>'
        + '<p class="text-[13px] text-slate-600 mt-1">' + esc(note) + '</p></div>';
}

function examStatus(exam) {
    const now = Date.now();
    if (now < Date.parse(exam.start_time)) return ['Akan Datang', 'bg-sky-50 text-sky-700'];
    if (now <= Date.parse(exam.end_time)) return ['Berlangsung', 'bg-emerald-50 text-emerald-700'];
    // Token tidak bisa dipakai lagi, tetapi siswa yang sudah masuk bisa masih mengerjakan.
    return ['Token Ditutup', 'bg-slate-100 text-slate-700'];
}

function usageBar(label, used, max, icon) {
    const pct = max ? Math.min(100, Math.round(used / max * 100)) : 0;
    const color = pct >= 90 ? 'bg-rose-500' : pct >= 70 ? 'bg-amber-500' : 'bg-violet-600';
    return '<div><div class="flex items-baseline justify-between gap-3">'
        + '<p class="text-sm font-semibold text-slate-700"><i class="fas ' + icon + ' text-slate-500 mr-2"></i>' + esc(label) + '</p>'
        + '<p class="text-sm font-bold text-slate-900 tabular-nums">' + esc(used) + ' / ' + (max ?? '∞') + '</p></div>'
        + '<div class="h-2 rounded-full bg-slate-100 mt-2 overflow-hidden"><div class="h-full rounded-full ' + color + '" style="width:' + (max ? pct : 4) + '%"></div></div>'
        + '<p class="text-[13px] text-slate-600 mt-1.5">' + (max ? pct + '% terpakai' : 'Tanpa batas') + '</p></div>';
}

async function loadOverview() {
    const { account } = state;
    const plan = account.plan;
    if (!$('statCards').innerHTML) {
        $('statCards').innerHTML = '<div class="card h-32 animate-pulse"></div>'.repeat(4);
        $('todayList').innerHTML = $('activityList').innerHTML = '<p class="py-8 text-center text-sm text-slate-600"><i class="fas fa-circle-notch fa-spin mr-2"></i>Memuat...</p>';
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
        statCard('Ujian Berlangsung', o.exams_running, o.exams_today + ' jadwal hari ini', 'fa-clipboard-check', 'bg-violet-50 text-violet-600'),
        statCard('Siswa Online', o.online, 'aktif 3 menit terakhir', 'fa-wifi', 'bg-emerald-50 text-emerald-600'),
        statCard('Pelanggaran', o.violations_today, 'tercatat hari ini', 'fa-triangle-exclamation', 'bg-amber-50 text-amber-600'),
        statCard('Terblokir', o.blocked, 'sesi diblokir sistem', 'fa-shield-halved', 'bg-rose-50 text-rose-700')
    ].join('');

    $('todayList').innerHTML = o.today.length ? o.today.map(exam => {
        const [label, tone] = examStatus(exam);
        return '<div class="flex items-start justify-between gap-3 py-3">'
            + '<div class="min-w-0"><p class="font-bold text-slate-900">' + esc(exam.subject) + '</p>'
            + '<p class="text-sm text-slate-700 mt-0.5">Token ' + fmtTime(exam.start_time) + ' - ' + fmtTime(exam.end_time) + ' WIB</p>'
            + '<p class="text-sm text-slate-600">' + esc(targetLabel(exam.target_class)) + ' · ' + esc(exam.duration_minutes) + ' menit</p></div>'
            + '<span class="pill ' + tone + '">' + label + '</span></div>';
    }).join('') : '<div class="py-10 text-center text-slate-600"><i class="fas fa-calendar-xmark text-2xl mb-3 block text-slate-400"></i><span class="text-sm">Tidak ada ujian hari ini.</span></div>';

    $('activityList').innerHTML = o.activity.length ? o.activity.map(a => {
        const isViolation = a.kind === 'violation';
        const icon = isViolation ? (a.status === 'BLOCKED' ? 'fa-ban text-rose-500 bg-rose-50' : 'fa-triangle-exclamation text-amber-500 bg-amber-50')
            : a.status === 'FINISHED' ? 'fa-flag-checkered text-emerald-600 bg-emerald-50' : 'fa-user-check text-violet-600 bg-violet-50';
        const text = isViolation ? esc(a.name) + ': ' + esc(a.detail)
            : esc(a.name) + ' ' + ({ ONLINE: 'sedang ujian', AWAY: 'meninggalkan layar', FINISHED: 'selesai ujian', BLOCKED: 'diblokir' }[a.status] || esc(a.status));
        const [cls, ...rest] = icon.split(' ');
        return '<div class="flex gap-3"><div class="w-8 h-8 shrink-0 rounded-lg flex items-center justify-center ' + rest.join(' ') + '"><i class="fas ' + cls + ' text-xs"></i></div>'
            + '<div class="min-w-0"><p class="text-sm font-semibold text-slate-800">' + text + '</p><p class="text-[13px] text-slate-600">' + esc(a.subject || '') + ' · ' + timeAgo(a.at) + '</p></div></div>';
    }).join('') : '<p class="text-sm text-slate-600 py-6 text-center">Belum ada aktivitas.</p>';

    $('planPeriod').textContent = account.plan_expires_at && plan.code !== 'free'
        ? 'Paket ' + plan.name + ' aktif sampai ' + new Date(new Date(account.plan_expires_at) - 1).toLocaleDateString('id-ID', { dateStyle: 'long', timeZone: TZ })
        : 'Paket ' + plan.name;
    $('usageList').innerHTML = [
        usageBar('Data Siswa', o.students, plan.max_students, 'fa-database'),
        usageBar('Jadwal Tersimpan', o.exams, plan.max_exams, 'fa-calendar-days'),
        usageBar('Jadwal Hari Ini', o.exams_today === '-' ? 0 : o.exams_today, plan.max_exams_per_day, 'fa-calendar-day')
    ].join('');
}

/* ---------- Data siswa ---------- */

async function loadStudents() {
    $('studentRows').innerHTML = emptyRow(6, 'Memuat data siswa...', 'fa-circle-notch fa-spin');
    try {
        state.students = await rpc('guru_list_students');
    } catch (error) {
        state.students = [];
        $('studentRows').innerHTML = emptyRow(6, friendlyError(error), 'fa-database');
        return;
    }
    state.studentSelected.clear();
    fillClassOptions();
    renderStudents();
}

function filteredStudents() {
    const q = $('studentSearch').value.trim().toLowerCase();
    if (!q) return state.students;
    return state.students.filter(s => [s.nisn, s.full_name, s.class_name, s.room_name, s.description]
        .some(v => String(v || '').toLowerCase().includes(q)));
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
            + '<td class="c-info tabular-nums text-slate-700" data-label="ID Peserta">' + esc(s.nisn) + '</td>'
            + '<td class="c-main"><p class="font-bold text-slate-900">' + esc(s.full_name) + '</p><p class="sub">Kelas ' + esc(s.class_name || '-') + ' · Ruang ' + esc(s.room_name || '-') + (s.grade_level ? ' · Tingkat ' + esc(s.grade_level) : '') + '</p></td>'
            + '<td class="c-info text-slate-700' + (s.description ? '' : ' kosong') + '" data-label="Keterangan">' + esc(s.description || '-') + '</td>'
            + '<td class="c-status">' + (blocked ? '<span class="pill bg-rose-50 text-rose-700"><i class="fas fa-ban"></i>Diblokir</span>'
                : active ? '<span class="pill bg-emerald-50 text-emerald-700">Aktif</span>' : '<span class="pill bg-slate-100 text-slate-700">Nonaktif</span>') + '</td>'
            + '<td class="c-act">'
            + (blocked ? actionButton('data-unblock="' + esc(s.nisn) + '"', 'fa-lock-open', 'Buka blokir', s.full_name, 'wide')
                : active ? actionButton('data-student-off="' + esc(s.nisn) + '"', 'fa-user-slash', 'Nonaktifkan', s.full_name)
                      : actionButton('data-student-on="' + esc(s.nisn) + '"', 'fa-user-check', 'Aktifkan', s.full_name))
            + actionButton('data-student-edit="' + esc(s.nisn) + '"', 'fa-pen', 'Edit', s.full_name)
            + actionButton('data-student-del="' + esc(s.nisn) + '"', 'fa-trash', 'Hapus', s.full_name, 'red') + '</td></tr>';
    }).join('') : emptyRow(6, state.students.length ? 'Tidak ada siswa yang cocok.' : 'Belum ada data siswa. Klik Tambah Siswa atau Impor Excel.', 'fa-users');

    $('studentInfo').textContent = pageInfo(p, rows.length, 'siswa') + ' · kuota ' + state.students.length + '/' + state.account.plan.max_students;
    renderPager('student', p);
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
    const classes = [...new Set(state.students.map(s => (s.class_name || '').toUpperCase()).filter(Boolean))].sort();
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
    openModal('studentModal');
    setTimeout(() => $(student ? 'stName' : 'stNisn').focus(), 50);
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
    $('examRows').innerHTML = emptyRow(7, 'Memuat jadwal...', 'fa-circle-notch fa-spin');
    try {
        state.exams = await rpc('guru_list_exams');
    } catch (error) {
        state.exams = [];
        $('examRows').innerHTML = emptyRow(7, friendlyError(error), 'fa-database');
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
        b.className = 'flex-1 sm:flex-none px-3 min-h-[2.5rem] md:min-h-[2rem] rounded-lg whitespace-nowrap ' + (on ? 'bg-violet-700 text-white' : 'text-slate-700 hover:bg-slate-100');
        b.setAttribute('aria-pressed', on);
    });
    $('examQuota').textContent = 'Jadwal tersimpan ' + state.exams.length + ' / ' + (plan.max_exams ?? '∞')
        + ' · maksimal ' + (plan.max_exams_per_day ?? '∞') + ' jadwal per hari (paket ' + plan.name + ')';

    const rows = filteredExams();
    const p = paginate(rows, state.examPage);
    state.examPage = p.current;
    $('examRows').innerHTML = p.slice.length ? p.slice.map(e => {
        const [label, tone] = examStatus(e);
        return '<tr>'
            + rowCheckbox('exam-check', e.exam_id, state.examSelected.has(e.exam_id), e.subject)
            + '<td class="c-main"><p class="font-bold text-slate-900">' + esc(e.subject) + '</p><p class="sub">' + esc(targetLabel(e.target_class)) + '</p></td>'
            + '<td class="c-info" data-label="Token dibuka"><div><p class="font-semibold text-slate-800">' + fmtDay(e.start_time) + '</p><p class="sub">' + fmtTime(e.start_time) + ' - ' + fmtTime(e.end_time) + ' WIB</p></div></td>'
            + '<td class="c-info whitespace-nowrap" data-label="Durasi">' + esc(e.duration_minutes) + ' menit</td>'
            + '<td class="c-info" data-label="Token"><dl class="token"><dt>Masuk</dt><dd>' + esc(e.entry_token) + '</dd><dt>Keluar</dt><dd>' + esc(e.exit_token) + '</dd></dl></td>'
            + '<td class="c-status"><span class="pill ' + tone + '">' + label + '</span></td>'
            + '<td class="c-act">'
            + '<a class="icon-btn" href="' + esc(/^https?:\/\//i.test(e.exam_link) ? e.exam_link : '#') + '" target="_blank" rel="noopener" title="Buka soal" aria-label="Buka soal: ' + esc(e.subject) + '"><i class="fas fa-up-right-from-square"></i><span class="act-text">Buka soal</span></a>'
            + actionButton('data-exam-copy="' + esc(e.exam_id) + '"', 'fa-copy', 'Duplikat', e.subject)
            + actionButton('data-exam-edit="' + esc(e.exam_id) + '"', 'fa-pen', 'Edit', e.subject)
            + actionButton('data-exam-del="' + esc(e.exam_id) + '"', 'fa-trash', 'Hapus', e.subject, 'red') + '</td></tr>';
    }).join('') : emptyRow(7, state.exams.length ? 'Tidak ada jadwal untuk filter ini.' : 'Belum ada jadwal. Klik Buat Jadwal.', 'fa-calendar-xmark');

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
    if (!state.sessions.length) $('liveRows').innerHTML = emptyRow(7, 'Memuat sesi...', 'fa-circle-notch fa-spin');
    try {
        state.sessions = await rpc('guru_list_sessions');
        $('liveUpdated').textContent = fmtDate(Date.now(), { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    } catch (error) {
        $('liveRows').innerHTML = emptyRow(7, friendlyError(error), 'fa-database');
        return;
    }
    renderLive();
    clearInterval(state.liveTimer);
    state.liveTimer = setInterval(() => { if (!document.hidden) loadLive(); }, 15000);
}

function sessionBadge(s) {
    if (s.status === 'BLOCKED') return '<span class="pill bg-rose-50 text-rose-700"><i class="fas fa-ban"></i>Diblokir</span>';
    if (s.status === 'FINISHED') return '<span class="pill bg-slate-100 text-slate-700"><i class="fas fa-flag-checkered"></i>Selesai</span>';
    if (!isFresh(s)) return '<span class="pill bg-slate-100 text-slate-700"><i class="fas fa-plug-circle-xmark"></i>Terputus</span>';
    if (s.status === 'AWAY') return '<span class="pill bg-amber-50 text-amber-800"><i class="fas fa-eye-slash"></i>Keluar layar</span>';
    return '<span class="pill bg-emerald-50 text-emerald-700"><span class="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse"></span>Online</span>';
}

const sessionKey = s => s.student_nisn + '|' + s.exam_id;

function filteredSessions() {
    const q = $('liveSearch').value.trim().toLowerCase();
    return state.sessions.filter(s => !q || [s.student_name, s.student_nisn, s.student_class, s.room_name, s.subject].some(v => String(v || '').toLowerCase().includes(q)));
}

// Hanya baris yang sedang tampil, supaya pilihan yang tersembunyi filter tidak ikut terhapus.
const selectedSessions = () => filteredSessions().filter(s => state.sessionSelected.has(sessionKey(s)));

function renderLive() {
    const all = state.sessions;
    const count = fn => all.filter(fn).length;
    const mini = (label, value, tone) => '<div class="px-2 py-3 sm:px-5 sm:py-4 text-center sm:text-left"><p class="text-2xl font-extrabold tabular-nums ' + tone + '">' + value + '</p><p class="text-xs sm:text-sm font-semibold text-slate-700 leading-tight">' + label + '</p></div>';
    $('liveStats').innerHTML = mini('Online', count(s => s.status === 'ONLINE' && isFresh(s)), 'text-emerald-700')
        + mini('Keluar layar', count(s => s.status === 'AWAY' && isFresh(s)), 'text-amber-700')
        + mini('Selesai', count(s => s.status === 'FINISHED'), 'text-slate-700')
        + mini('Diblokir', count(s => s.status === 'BLOCKED'), 'text-rose-700');

    const rows = filteredSessions();
    const selected = selectedSessions().length;
    $('checkAllSessions').checked = rows.length > 0 && selected === rows.length;
    $('btnResetSessions').classList.toggle('hidden', !selected);
    $('btnResetSessions').querySelector('span').textContent = 'Reset Terpilih (' + selected + ')';
    $('liveRows').innerHTML = rows.length ? rows.map(s => '<tr>'
        + rowCheckbox('session-check', sessionKey(s), state.sessionSelected.has(sessionKey(s)), s.student_name)
        + '<td class="c-main"><p class="font-bold text-slate-900">' + esc(s.student_name) + '</p><p class="sub">' + esc(s.student_nisn) + ' · ' + esc(s.student_class || '-') + ' · ' + esc(s.room_name || '-') + '</p></td>'
        + '<td class="c-info text-slate-800" data-label="Mapel">' + esc(s.subject) + '</td>'
        + '<td class="c-status">' + sessionBadge(s) + '</td>'
        + '<td class="c-info text-slate-600" data-label="Perangkat">' + esc(s.device || '-') + '</td>'
        + '<td class="c-info text-slate-600 whitespace-nowrap" data-label="Terlihat">' + timeAgo(s.last_seen) + '</td>'
        + '<td class="c-act">'
        + (s.status === 'BLOCKED' ? actionButton('data-unblock="' + esc(s.student_nisn) + '"', 'fa-lock-open', 'Buka blokir', s.student_name, 'wide') : '')
        + actionButton('data-session-reset="' + esc(s.student_nisn) + '" data-exam="' + esc(s.exam_id) + '"', 'fa-rotate-left', 'Reset sesi', s.student_name, 'red') + '</td></tr>').join('')
        : emptyRow(7, all.length ? 'Tidak ada sesi yang cocok.' : 'Belum ada siswa yang masuk ujian.', 'fa-tower-broadcast');
}

/* ---------- Log pelanggaran ---------- */

async function loadViolations() {
    $('violationRows').innerHTML = emptyRow(6, 'Memuat log...', 'fa-circle-notch fa-spin');
    try {
        state.violations = await rpc('guru_list_violations');
    } catch (error) {
        state.violations = [];
        $('violationRows').innerHTML = emptyRow(6, friendlyError(error), 'fa-database');
        return;
    }
    fillSubjectOptions();
    renderViolations();
}

function fillSubjectOptions() {
    const el = $('violationSubject');
    const current = el.value;
    const subjects = [...new Set(state.violations.map(v => v.subject).filter(Boolean))].sort();
    el.replaceChildren(new Option('Semua mapel', ''), ...subjects.map(s => new Option(s, s)));
    el.value = subjects.includes(current) ? current : '';
}

function filteredViolations() {
    const q = $('violationSearch').value.trim().toLowerCase();
    const day = $('violationDate').value;
    const subject = $('violationSubject').value;
    return state.violations.filter(v => (!day || wibDate(v.created_at) === day)
        && (!subject || v.subject === subject)
        && (!q || [v.student_name, v.student_nisn, v.student_class, v.student_room, v.subject, v.violation_type].some(x => String(x || '').toLowerCase().includes(q))));
}

const selectedViolations = () => filteredViolations().filter(v => state.violationSelected.has(String(v.id)));

function renderViolations() {
    const rows = filteredViolations();
    const selected = selectedViolations().length;
    $('checkAllViolations').checked = rows.length > 0 && selected === rows.length;
    $('btnDeleteViolations').classList.toggle('hidden', !selected);
    $('btnDeleteViolations').querySelector('span').textContent = 'Hapus Terpilih (' + selected + ')';
    $('btnPrintViolations').querySelector('span').textContent = 'Cetak Berita Acara' + (selected ? ' (' + selected + ')' : '');
    $('violationRows').innerHTML = rows.length ? rows.map(v => '<tr>'
        + rowCheckbox('violation-check', v.id, state.violationSelected.has(String(v.id)), 'pelanggaran ' + v.student_name)
        + '<td class="c-info" data-label="Waktu"><div><p class="font-semibold text-slate-800">' + fmtTime(v.created_at) + ' WIB</p><p class="sub">' + fmtDay(v.created_at) + '</p></div></td>'
        + '<td class="c-main"><p class="font-bold text-slate-900">' + esc(v.student_name) + '</p><p class="sub">' + esc(v.student_nisn) + ' · ' + esc(v.student_class || '-') + ' · ' + esc(v.student_room || '-') + '</p></td>'
        + '<td class="c-info text-slate-800" data-label="Mapel">' + esc(v.subject) + '</td>'
        + '<td class="c-info" data-label="Pelanggaran"><div class="flex flex-wrap items-center gap-x-2 gap-y-1"><span class="font-semibold text-slate-800">' + esc(v.violation_type) + '</span> '
        + (v.action_taken === 'BLOCKED' ? '<span class="pill bg-rose-50 text-rose-700">Diblokir</span>' : '<span class="pill bg-amber-50 text-amber-800">Peringatan</span>') + '</div></td>'
        + '<td class="c-act">' + (v.action_taken === 'BLOCKED' ? actionButton('data-unblock="' + esc(v.student_nisn) + '"', 'fa-lock-open', 'Buka blokir', v.student_name, 'wide') : '') + '</td></tr>').join('')
        : emptyRow(6, state.violations.length ? 'Tidak ada pelanggaran untuk filter ini.' : 'Belum ada pelanggaran tercatat.', 'fa-shield-halved');
}

// Mencetak baris yang dicentang. Jika tidak ada, semua baris yang sedang tampil.
// Judul halaman dipakai browser sebagai nama file saat "Simpan sebagai PDF".
async function printViolations() {
    const selected = selectedViolations();
    const rows = selected.length ? selected : filteredViolations();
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
        ['Sekolah', account.school_name], ['NPSN', account.npsn], ['Admin', account.operator_name],
        ['Paket', plan.name + (account.plan_expires_at && plan.code !== 'free' ? ' (sampai ' + new Date(new Date(account.plan_expires_at) - 1).toLocaleDateString('id-ID', { dateStyle: 'long', timeZone: TZ }) + ')' : '')],
        ['Login', account.npsn + ' + password']
    ];
    $('profileList').innerHTML = rows.map(([k, v]) => '<dt class="text-slate-600">' + k + '</dt><dd class="col-span-2 font-semibold text-slate-900">' + esc(v) + '</dd>').join('');
    $('waProfile').href = waLink(['Halo Admin Smart Exam, kami ingin mengubah data / password akun.', ...schoolLines(account)]);

    const canEdit = hasFeature('exam_settings');
    const canMulti = hasFeature('multi_device');
    $('settingsLock').classList.toggle('hidden', canEdit);
    $('multiDeviceLock').classList.toggle('hidden', canMulti);
    [...$('settingsForm').elements].forEach(el => el.disabled = !canEdit);
    $('setMultiDevice').disabled = !canEdit || !canMulti;
    $('btnSaveSettings').innerHTML = canEdit ? '<i class="fas fa-floppy-disk"></i>Simpan Pengaturan' : '<i class="fas fa-lock"></i>Tersedia di paket Plus';
    $('btnSaveSettings').className = (canEdit ? 'primary' : 'ghost') + ' w-full';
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
    await loadLetterhead();
}

// Formulir hanya tampil jika datanya terbaca, supaya kop lama tidak tertimpa isian kosong.
async function loadLetterhead() {
    $('letterheadCard').classList.add('hidden');
    if (!hasFeature('violations')) return;
    try {
        const kop = await rpc('guru_get_letterhead');
        $('kopDepartment').value = kop.education_department || '';
        $('kopAddress').value = kop.address || '';
        $('kopEmail').value = kop.email || '';
        $('kopWebsite').value = kop.website || '';
        $('kopLogoFile').value = '';
        showLogo(kop.logo_url || '');
        $('letterheadCard').classList.remove('hidden');
    } catch (error) {
        console.error(error);
    }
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
        if (state.students.length >= state.account.plan.max_students) {
            return openUpgrade({ label: 'Kuota siswa lebih besar', plan: nextPlanName() });
        }
        openStudentModal(null);
    });
    $('studentForm').addEventListener('submit', e => {
        e.preventDefault();
        withButton($('btnSaveStudent'), async () => {
            await rpc('guru_save_student', {
                p_old_nisn: $('stOldNisn').value || null, p_nisn: $('stNisn').value.trim(), p_full_name: $('stName').value.trim(),
                p_class: $('stClass').value.trim().toUpperCase(), p_room: $('stRoom').value.trim(), p_grade: $('stGrade').value.trim(),
                p_description: $('stDesc').value.trim().toUpperCase()
            });
            closeModal($('studentModal'));
            showMessage('Data siswa disimpan.', false);
            await loadStudents();
        });
    });

    // Import
    const grades = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '10', '11', '12'];
    $('importGrade').append(...grades.map(g => new Option('Kelas ' + g, g)), new Option('Universitas', 'University'));
    $('btnImport').addEventListener('click', () => {
        if (!hasFeature('import_students')) return openUpgrade({ label: 'Import data siswa', plan: 'Plus' });
        $('importForm').reset();
        $('importPreview').textContent = '';
        openModal('importModal');
    });
    $('importText').addEventListener('input', () => {
        const rows = parseImport($('importText').value);
        const bad = rows.filter(r => !r.nisn || !r.full_name).length;
        $('importPreview').textContent = rows.length ? rows.length + ' baris terbaca' + (bad ? ', ' + bad + ' tanpa Id/nama akan dilewati' : '') + '. Contoh: ' + rows[0].nisn + ' · ' + rows[0].full_name + ' · ' + (rows[0].class_name || '-') : '';
    });
    $('importForm').addEventListener('submit', e => {
        e.preventDefault();
        const rows = parseImport($('importText').value).map(r => ({ ...r, class_name: r.class_name.toUpperCase(), description: r.description.toUpperCase() }));
        if (!rows.length) return showMessage('Tidak ada baris yang terbaca.');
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
    $('liveSearch').addEventListener('input', renderLive);
    $('btnLiveRefresh').addEventListener('click', async () => {
        const icon = $('btnLiveRefresh').querySelector('i');
        icon.classList.add('fa-spin');
        await loadLive();
        icon.classList.remove('fa-spin');
    });
    $('checkAllSessions').addEventListener('change', e => {
        filteredSessions().forEach(s => e.target.checked ? state.sessionSelected.add(sessionKey(s)) : state.sessionSelected.delete(sessionKey(s)));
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
    $('violationSearch').addEventListener('input', renderViolations);
    $('violationDate').addEventListener('change', renderViolations);
    $('violationSubject').addEventListener('change', renderViolations);
    $('checkAllViolations').addEventListener('change', e => {
        filteredViolations().forEach(v => e.target.checked ? state.violationSelected.add(String(v.id)) : state.violationSelected.delete(String(v.id)));
        renderViolations();
    });
    $('violationRows').addEventListener('change', e => {
        if (!e.target.classList.contains('violation-check')) return;
        e.target.checked ? state.violationSelected.add(e.target.value) : state.violationSelected.delete(e.target.value);
        renderViolations();
    });
    $('violationRows').addEventListener('click', e => {
        const b = e.target.closest('button[data-unblock]');
        if (!b) return;
        const v = state.violations.find(x => x.student_nisn === b.dataset.unblock);
        confirmUnblock([{ nisn: v.student_nisn, full_name: v.student_name }], loadViolations);
    });
    $('btnPrintViolations').addEventListener('click', printViolations);
    const releaseNote = ' Siswa terblokir yang pelanggarannya habis akan aktif kembali. Cetak berita acara dulu jika perlu.';
    $('btnDeleteViolations').addEventListener('click', () => {
        const ids = selectedViolations().map(v => String(v.id));
        confirmDialog('Hapus ' + ids.length + ' pelanggaran?', 'Catatan terpilih dihapus permanen.' + releaseNote, async () => {
            const n = await rpc('guru_delete_violations', { p_ids: ids });
            state.violationSelected.clear();
            showMessage(n + ' catatan dihapus.', false);
            await loadViolations();
        }, 'Hapus');
    });
    $('btnClearViolations').addEventListener('click', () => confirmDialog('Hapus semua pelanggaran?', 'Seluruh log pelanggaran sekolah dihapus permanen.' + releaseNote, async () => {
        const n = await rpc('guru_clear_violations');
        state.violationSelected.clear();
        showMessage(n + ' catatan dihapus.', false);
        await loadViolations();
    }, 'Hapus Semua'));

    // Kop berita acara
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
