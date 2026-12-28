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
    sessions: [], violations: [],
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
    el.textContent = text;
    el.classList.remove('hidden', 'bg-rose-500', 'bg-emerald-500');
    el.classList.add(isError ? 'bg-rose-500' : 'bg-emerald-500');
    clearTimeout(messageTimer);
    messageTimer = setTimeout(() => el.classList.add('hidden'), 6000);
}

// Fungsi database belum dipasang (db/007 belum dijalankan).
const isMissingFn = error => error?.code === 'PGRST202' || /could not find the function/i.test(error?.message || '');

async function rpc(name, args) {
    const { data, error } = await guruDb.rpc(name, args);
    if (error) {
        if (isMissingFn(error)) {
            const e = new Error('Fitur ini menunggu pembaruan database (db/007_dashboard_guru.sql). Hubungi pengelola.');
            e.missing = true;
            throw e;
        }
        throw error;
    }
    return data;
}

function emptyRow(cols, text, icon = 'fa-inbox') {
    return '<tr><td colspan="' + cols + '" class="py-12 text-center text-slate-400"><i class="fas ' + icon + ' text-2xl mb-2 block"></i><span class="text-xs font-semibold">' + esc(text) + '</span></td></tr>';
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
            p.className = 'side-text px-3 pt-4 pb-1 text-[10px] font-black uppercase tracking-widest text-slate-400';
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
            + (locked ? '<i class="side-text fas fa-lock text-[10px]"></i>' : item.soon ? '<span class="side-text pill bg-slate-100 text-slate-400">Segera</span>' : '');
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
    document.querySelectorAll('#menu .menu-item').forEach(el => el.classList.toggle('active', el.dataset.page === key));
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
    return '<div class="card p-5 relative overflow-hidden">'
        + '<div class="flex items-center gap-2"><div class="w-9 h-9 rounded-xl flex items-center justify-center ' + tone + '"><i class="fas ' + icon + '"></i></div>'
        + '<span class="text-xs font-bold text-slate-500">' + esc(label) + '</span></div>'
        + '<div class="text-3xl font-black text-slate-900 mt-3">' + esc(value) + '</div>'
        + '<p class="text-[11px] font-semibold text-slate-400 mt-1">' + esc(note) + '</p>'
        + '<i class="fas ' + icon + ' absolute -right-3 -bottom-3 text-6xl opacity-[.05]"></i></div>';
}

function examStatus(exam) {
    const now = Date.now();
    if (now < Date.parse(exam.start_time)) return ['Akan Datang', 'bg-sky-50 text-sky-700'];
    if (now <= Date.parse(exam.end_time)) return ['Berlangsung', 'bg-emerald-50 text-emerald-700'];
    return ['Selesai', 'bg-slate-100 text-slate-500'];
}

function usageBar(label, used, max, icon) {
    const pct = max ? Math.min(100, Math.round(used / max * 100)) : 0;
    const color = pct >= 90 ? 'bg-rose-500' : pct >= 70 ? 'bg-amber-500' : 'bg-gradient-to-r from-violet-500 to-pink-500';
    return '<div class="rounded-2xl border border-slate-100 p-4">'
        + '<div class="flex items-center gap-3"><div class="w-9 h-9 rounded-xl bg-purple-50 text-purple-600 flex items-center justify-center"><i class="fas ' + icon + '"></i></div>'
        + '<div><p class="text-xs font-bold text-slate-500">' + esc(label) + '</p><p class="text-sm font-extrabold text-slate-800">' + esc(used) + ' / ' + (max ?? '∞') + '</p></div></div>'
        + '<div class="h-2 rounded-full bg-slate-100 mt-3 overflow-hidden"><div class="h-full rounded-full ' + color + '" style="width:' + (max ? pct : 4) + '%"></div></div>'
        + '<p class="text-[11px] font-semibold text-slate-400 mt-1.5">' + (max ? pct + '% terpakai' : 'Tanpa batas') + '</p></div>';
}

async function loadOverview() {
    const { account } = state;
    const plan = account.plan;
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
        statCard('Terblokir', o.blocked, 'sesi diblokir sistem', 'fa-shield-halved', 'bg-rose-50 text-rose-600')
    ].join('');

    $('todayList').innerHTML = o.today.length ? o.today.map(exam => {
        const [label, tone] = examStatus(exam);
        return '<div class="flex items-center justify-between gap-3 rounded-2xl border border-slate-100 p-3">'
            + '<div class="flex items-center gap-3 min-w-0"><div class="w-10 h-10 shrink-0 rounded-xl bg-purple-50 text-purple-600 flex items-center justify-center"><i class="fas fa-book-open"></i></div>'
            + '<div class="min-w-0"><p class="font-bold text-slate-800 truncate">' + esc(exam.subject) + '</p>'
            + '<p class="text-xs text-slate-500">' + fmtTime(exam.start_time) + ' - ' + fmtTime(exam.end_time) + ' WIB · ' + esc(exam.target_class) + ' · ' + esc(exam.duration_minutes) + ' menit</p></div></div>'
            + '<span class="pill ' + tone + '">' + label + '</span></div>';
    }).join('') : '<div class="py-10 text-center text-slate-400"><i class="fas fa-calendar-xmark text-2xl mb-2 block"></i><span class="text-xs font-semibold">Tidak ada ujian hari ini.</span></div>';

    $('activityList').innerHTML = o.activity.length ? o.activity.map(a => {
        const isViolation = a.kind === 'violation';
        const icon = isViolation ? (a.status === 'BLOCKED' ? 'fa-ban text-rose-500 bg-rose-50' : 'fa-triangle-exclamation text-amber-500 bg-amber-50')
            : a.status === 'FINISHED' ? 'fa-flag-checkered text-emerald-600 bg-emerald-50' : 'fa-user-check text-violet-600 bg-violet-50';
        const text = isViolation ? esc(a.name) + ': ' + esc(a.detail)
            : esc(a.name) + ' ' + ({ ONLINE: 'sedang ujian', AWAY: 'meninggalkan layar', FINISHED: 'selesai ujian', BLOCKED: 'diblokir' }[a.status] || esc(a.status));
        const [cls, ...rest] = icon.split(' ');
        return '<div class="flex gap-3"><div class="w-8 h-8 shrink-0 rounded-lg flex items-center justify-center ' + rest.join(' ') + '"><i class="fas ' + cls + ' text-xs"></i></div>'
            + '<div class="min-w-0"><p class="text-xs font-semibold text-slate-700">' + text + '</p><p class="text-[11px] text-slate-400">' + esc(a.subject || '') + ' · ' + timeAgo(a.at) + '</p></div></div>';
    }).join('') : '<p class="text-xs text-slate-400 py-6 text-center">Belum ada aktivitas.</p>';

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
        const checked = state.studentSelected.has(s.nisn) ? ' checked' : '';
        return '<tr>'
            + '<td><input type="checkbox" class="student-check" value="' + esc(s.nisn) + '"' + checked + '></td>'
            + '<td class="font-mono text-xs font-bold text-slate-600">' + esc(s.nisn) + '</td>'
            + '<td><p class="font-bold text-slate-800">' + esc(s.full_name) + '</p><p class="text-xs text-slate-500">Kelas ' + esc(s.class_name || '-') + ' · Ruang ' + esc(s.room_name || '-') + (s.grade_level ? ' · Tingkat ' + esc(s.grade_level) : '') + '</p></td>'
            + '<td class="text-xs text-slate-500">' + esc(s.description || 'ISLAM') + '</td>'
            + '<td>' + (active ? '<span class="pill bg-emerald-50 text-emerald-700">Aktif</span>' : '<span class="pill bg-rose-50 text-rose-600">Nonaktif</span>') + '</td>'
            + '<td class="text-right whitespace-nowrap">'
            + (active ? '<button type="button" class="icon-btn" data-student-off="' + esc(s.nisn) + '" title="Nonaktifkan"><i class="fas fa-user-slash"></i></button>'
                      : '<button type="button" class="icon-btn" data-student-on="' + esc(s.nisn) + '" title="Aktifkan / buka blokir"><i class="fas fa-user-check"></i></button>')
            + '<button type="button" class="icon-btn" data-student-edit="' + esc(s.nisn) + '" title="Edit"><i class="fas fa-pen"></i></button>'
            + '<button type="button" class="icon-btn red" data-student-del="' + esc(s.nisn) + '" title="Hapus"><i class="fas fa-trash"></i></button></td></tr>';
    }).join('') : emptyRow(6, state.students.length ? 'Tidak ada siswa yang cocok.' : 'Belum ada data siswa. Tambah atau import siswa.', 'fa-users');

    $('studentInfo').textContent = pageInfo(p, rows.length, 'siswa') + ' · kuota ' + state.students.length + '/' + state.account.plan.max_students;
    $('checkAllStudents').checked = p.slice.length > 0 && p.slice.every(s => state.studentSelected.has(s.nisn));
    const n = state.studentSelected.size;
    $('btnDeleteStudents').classList.toggle('hidden', !n);
    $('btnDeleteStudents').querySelector('span').textContent = 'Hapus (' + n + ')';
}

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
    document.querySelectorAll('[data-exam-filter]').forEach(b => b.className = 'px-3 py-1.5 rounded-lg ' + (b.dataset.examFilter === state.examFilter ? 'bg-purple-600 text-white' : 'text-slate-500'));
    $('examQuota').textContent = 'Jadwal tersimpan ' + state.exams.length + ' / ' + (plan.max_exams ?? '∞')
        + ' · maksimal ' + (plan.max_exams_per_day ?? '∞') + ' jadwal per hari (paket ' + plan.name + ')';

    const rows = filteredExams();
    const p = paginate(rows, state.examPage);
    state.examPage = p.current;
    $('examRows').innerHTML = p.slice.length ? p.slice.map(e => {
        const [label, tone] = examStatus(e);
        const checked = state.examSelected.has(e.exam_id) ? ' checked' : '';
        return '<tr>'
            + '<td><input type="checkbox" class="exam-check" value="' + esc(e.exam_id) + '"' + checked + '></td>'
            + '<td><p class="font-bold text-slate-800">' + esc(e.subject) + '</p><p class="text-xs text-slate-500">Kelas ' + esc(e.target_class) + '</p></td>'
            + '<td><p class="text-xs font-bold text-slate-700">' + fmtDay(e.start_time) + '</p><p class="text-xs text-slate-500">' + fmtTime(e.start_time) + ' - ' + fmtTime(e.end_time) + ' WIB</p></td>'
            + '<td class="text-xs font-semibold">' + esc(e.duration_minutes) + ' menit</td>'
            + '<td class="text-xs font-mono"><span class="pill bg-violet-50 text-violet-700" title="Token masuk">' + esc(e.entry_token) + '</span> <span class="pill bg-rose-50 text-rose-600" title="Token keluar">' + esc(e.exit_token) + '</span></td>'
            + '<td><span class="pill ' + tone + '">' + label + '</span></td>'
            + '<td class="text-right whitespace-nowrap">'
            + '<a class="icon-btn" href="' + esc(/^https?:\/\//i.test(e.exam_link) ? e.exam_link : '#') + '" target="_blank" rel="noopener" title="Buka link soal"><i class="fas fa-up-right-from-square"></i></a>'
            + '<button type="button" class="icon-btn" data-exam-copy="' + esc(e.exam_id) + '" title="Duplikat"><i class="fas fa-copy"></i></button>'
            + '<button type="button" class="icon-btn" data-exam-edit="' + esc(e.exam_id) + '" title="Edit"><i class="fas fa-pen"></i></button>'
            + '<button type="button" class="icon-btn red" data-exam-del="' + esc(e.exam_id) + '" title="Hapus"><i class="fas fa-trash"></i></button></td></tr>';
    }).join('') : emptyRow(7, state.exams.length ? 'Tidak ada jadwal untuk filter ini.' : 'Belum ada jadwal. Klik Buat Jadwal.', 'fa-calendar-xmark');

    $('examInfo').textContent = pageInfo(p, rows.length, 'jadwal');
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
    // Jadwal baru: mulai 15 menit lagi (dibulatkan 5 menit), selesai 2 jam kemudian
    // tetapi tidak melewati tengah malam.
    const start = exam ? new Date(exam.start_time) : new Date(Math.ceil((Date.now() + 15 * 60000) / 300000) * 300000);
    let end = exam ? new Date(exam.end_time) : new Date(start.getTime() + 120 * 60000);
    if (!exam && wibDate(end) !== wibDate(start)) end = new Date(wibDate(start) + 'T23:59:00+07:00');
    // Jadwal lama bisa berlangsung lebih dari satu hari; selisih harinya dipertahankan.
    $('exId').dataset.dayOffset = String(Math.round((Date.parse(wibDate(end)) - Date.parse(wibDate(start))) / 86400000));
    $('exDate').value = wibDate(start);
    $('exStart').value = fmtDate(start, { hour: '2-digit', minute: '2-digit', hour12: false }).replace('.', ':');
    $('exEnd').value = fmtDate(end, { hour: '2-digit', minute: '2-digit', hour12: false }).replace('.', ':');
    $('exDuration').value = exam?.duration_minutes || 90;
    $('exSubject').value = exam?.subject || '';
    $('exTarget').value = exam?.target_class || '';
    $('exLink').value = exam?.exam_link || '';
    $('exEntry').value = editing ? exam.entry_token : randomToken();
    $('exExit').value = editing ? exam.exit_token : randomToken();
    openModal('examModal');
}

/* ---------- Pantau langsung ---------- */

const isFresh = s => Date.now() - Date.parse(s.last_seen) < 3 * 60000;

async function loadLive() {
    if (!state.sessions.length) $('liveRows').innerHTML = emptyRow(6, 'Memuat sesi...', 'fa-circle-notch fa-spin');
    try {
        state.sessions = await rpc('guru_list_sessions');
        $('liveUpdated').textContent = fmtDate(Date.now(), { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    } catch (error) {
        $('liveRows').innerHTML = emptyRow(6, friendlyError(error), 'fa-database');
        return;
    }
    renderLive();
    clearInterval(state.liveTimer);
    state.liveTimer = setInterval(() => { if (!document.hidden) loadLive(); }, 15000);
}

function sessionBadge(s) {
    if (s.status === 'BLOCKED') return '<span class="pill bg-rose-50 text-rose-600"><i class="fas fa-ban"></i>Diblokir</span>';
    if (s.status === 'FINISHED') return '<span class="pill bg-slate-100 text-slate-500"><i class="fas fa-flag-checkered"></i>Selesai</span>';
    if (!isFresh(s)) return '<span class="pill bg-slate-100 text-slate-500"><i class="fas fa-plug-circle-xmark"></i>Terputus</span>';
    if (s.status === 'AWAY') return '<span class="pill bg-amber-50 text-amber-700"><i class="fas fa-eye-slash"></i>Keluar layar</span>';
    return '<span class="pill bg-emerald-50 text-emerald-700"><span class="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse"></span>Online</span>';
}

function renderLive() {
    const all = state.sessions;
    const count = fn => all.filter(fn).length;
    const mini = (label, value, tone) => '<div class="card p-4"><p class="text-[11px] font-bold text-slate-500">' + label + '</p><p class="text-2xl font-black ' + tone + '">' + value + '</p></div>';
    $('liveStats').innerHTML = mini('Online', count(s => s.status === 'ONLINE' && isFresh(s)), 'text-emerald-600')
        + mini('Keluar layar', count(s => s.status === 'AWAY' && isFresh(s)), 'text-amber-600')
        + mini('Selesai', count(s => s.status === 'FINISHED'), 'text-slate-700')
        + mini('Diblokir', count(s => s.status === 'BLOCKED'), 'text-rose-600');

    const q = $('liveSearch').value.trim().toLowerCase();
    const rows = all.filter(s => !q || [s.student_name, s.student_nisn, s.student_class, s.room_name, s.subject].some(v => String(v || '').toLowerCase().includes(q)));
    $('liveRows').innerHTML = rows.length ? rows.map(s => '<tr>'
        + '<td><p class="font-bold text-slate-800">' + esc(s.student_name) + '</p><p class="text-xs text-slate-500">' + esc(s.student_nisn) + ' · ' + esc(s.student_class || '-') + ' · ' + esc(s.room_name || '-') + '</p></td>'
        + '<td class="text-xs font-semibold">' + esc(s.subject) + '</td>'
        + '<td>' + sessionBadge(s) + '</td>'
        + '<td class="text-xs text-slate-500">' + esc(s.device || '-') + '</td>'
        + '<td class="text-xs text-slate-500">' + timeAgo(s.last_seen) + '</td>'
        + '<td class="text-right whitespace-nowrap">'
        + (s.status === 'BLOCKED' ? '<button type="button" class="icon-btn" data-unblock="' + esc(s.student_nisn) + '" title="Buka blokir"><i class="fas fa-lock-open"></i></button>' : '')
        + '<button type="button" class="icon-btn red" data-session-reset="' + esc(s.student_nisn) + '" data-exam="' + esc(s.exam_id) + '" title="Reset sesi (siswa bisa masuk lagi)"><i class="fas fa-rotate-left"></i></button></td></tr>').join('')
        : emptyRow(6, all.length ? 'Tidak ada sesi yang cocok.' : 'Belum ada siswa yang masuk ujian.', 'fa-tower-broadcast');
}

/* ---------- Log pelanggaran ---------- */

async function loadViolations() {
    $('violationRows').innerHTML = emptyRow(5, 'Memuat log...', 'fa-circle-notch fa-spin');
    try {
        state.violations = await rpc('guru_list_violations');
    } catch (error) {
        state.violations = [];
        $('violationRows').innerHTML = emptyRow(5, friendlyError(error), 'fa-database');
        return;
    }
    renderViolations();
}

function filteredViolations() {
    const q = $('violationSearch').value.trim().toLowerCase();
    const day = $('violationDate').value;
    return state.violations.filter(v => (!day || wibDate(v.created_at) === day)
        && (!q || [v.student_name, v.student_nisn, v.student_class, v.student_room, v.subject, v.violation_type].some(x => String(x || '').toLowerCase().includes(q))));
}

function renderViolations() {
    const rows = filteredViolations();
    $('violationRows').innerHTML = rows.length ? rows.map(v => '<tr>'
        + '<td class="text-xs"><p class="font-bold text-slate-700">' + fmtTime(v.created_at) + ' WIB</p><p class="text-slate-400">' + fmtDay(v.created_at) + '</p></td>'
        + '<td><p class="font-bold text-slate-800">' + esc(v.student_name) + '</p><p class="text-xs text-slate-500">' + esc(v.student_nisn) + ' · ' + esc(v.student_class || '-') + ' · ' + esc(v.student_room || '-') + '</p></td>'
        + '<td class="text-xs font-semibold">' + esc(v.subject) + '</td>'
        + '<td><span class="text-xs font-semibold text-slate-700">' + esc(v.violation_type) + '</span> '
        + (v.action_taken === 'BLOCKED' ? '<span class="pill bg-rose-50 text-rose-600">Diblokir</span>' : '<span class="pill bg-amber-50 text-amber-700">Peringatan</span>') + '</td>'
        + '<td class="text-right">' + (v.action_taken === 'BLOCKED' ? '<button type="button" class="icon-btn" data-unblock="' + esc(v.student_nisn) + '" title="Buka blokir siswa"><i class="fas fa-lock-open"></i></button>' : '') + '</td></tr>').join('')
        : emptyRow(5, state.violations.length ? 'Tidak ada pelanggaran untuk filter ini.' : 'Belum ada pelanggaran tercatat.', 'fa-shield-halved');
}

function printViolations() {
    const rows = filteredViolations();
    const { account } = state;
    const day = $('violationDate').value;
    $('printArea').innerHTML = '<div style="font-family:Arial,sans-serif;color:#000">'
        + '<h2 style="text-align:center;margin:0">BERITA ACARA PELANGGARAN UJIAN</h2>'
        + '<p style="text-align:center;margin:4px 0 16px">' + esc(account.school_name) + ' (NPSN ' + esc(account.npsn) + ')' + (day ? ' · ' + esc(fmtDay(day + 'T12:00:00+07:00')) : '') + '</p>'
        + '<table style="width:100%;border-collapse:collapse;font-size:12px" border="1" cellpadding="6"><thead><tr style="background:#eee"><th>No</th><th>Waktu (WIB)</th><th>NISN</th><th>Nama</th><th>Kelas/Ruang</th><th>Mapel</th><th>Pelanggaran</th><th>Tindakan</th></tr></thead><tbody>'
        + (rows.length ? rows.map((v, i) => '<tr><td>' + (i + 1) + '</td><td>' + esc(fmtDate(v.created_at, { dateStyle: 'short', timeStyle: 'short' })) + '</td><td>' + esc(v.student_nisn) + '</td><td>' + esc(v.student_name) + '</td><td>' + esc((v.student_class || '-') + ' / ' + (v.student_room || '-')) + '</td><td>' + esc(v.subject) + '</td><td>' + esc(v.violation_type) + '</td><td>' + (v.action_taken === 'BLOCKED' ? 'Diblokir' : 'Peringatan') + '</td></tr>').join('')
            : '<tr><td colspan="8" style="text-align:center">Tidak ada pelanggaran.</td></tr>')
        + '</tbody></table>'
        + '<div style="display:flex;justify-content:flex-end;margin-top:40px"><div style="text-align:center;width:240px"><p>Proktor / Pengawas,</p><br><br><br><p>( ' + esc(account.operator_name) + ' )</p></div></div></div>';
    $('printArea').classList.remove('hidden');
    window.print();
    $('printArea').classList.add('hidden');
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
    $('profileList').innerHTML = rows.map(([k, v]) => '<dt class="text-xs font-bold text-slate-400">' + k + '</dt><dd class="col-span-2 font-semibold text-slate-700">' + esc(v) + '</dd>').join('');
    $('waProfile').href = waLink(['Halo Admin Smart Exam, kami ingin mengubah data / password akun.', ...schoolLines(account)]);

    const canEdit = hasFeature('exam_settings');
    const canMulti = hasFeature('multi_device');
    $('settingsLock').classList.toggle('hidden', canEdit);
    $('multiDeviceLock').classList.toggle('hidden', canMulti);
    [...$('settingsForm').elements].forEach(el => el.disabled = !canEdit);
    $('setMultiDevice').disabled = !canEdit || !canMulti;
    $('btnSaveSettings').innerHTML = canEdit ? '<i class="fas fa-floppy-disk"></i>Simpan Pengaturan' : '<i class="fas fa-lock"></i>Tersedia di paket Plus';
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
        if (b.dataset.studentOn) {
            withButton(b, async () => {
                await rpc('guru_unblock_student', { p_nisn: b.dataset.studentOn });
                showMessage('Siswa diaktifkan.', false);
                await loadStudents();
            });
        }
    });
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
    $('btnLiveRefresh').addEventListener('click', loadLive);
    const unblock = nisn => withButton(document.activeElement || $('btnLiveRefresh'), async () => {
        await rpc('guru_unblock_student', { p_nisn: nisn });
        showMessage('Blokir dibuka. Siswa bisa masuk ujian lagi.', false);
        state.page === 'live' ? await loadLive() : await loadViolations();
    });
    $('liveRows').addEventListener('click', e => {
        const b = e.target.closest('button');
        if (!b) return;
        if (b.dataset.unblock) unblock(b.dataset.unblock);
        if (b.dataset.sessionReset) {
            confirmDialog('Reset sesi siswa?', 'Sesi dihapus dan siswa bisa masuk ujian ini lagi.', async () => {
                await rpc('guru_reset_sessions', { p_nisn: b.dataset.sessionReset, p_exam_id: b.dataset.exam });
                await loadLive();
            }, 'Reset');
        }
    });
    $('btnResetAllSessions').addEventListener('click', () => confirmDialog('Reset semua sesi?', 'Semua sesi ujian sekolah dihapus. Jangan lakukan saat ujian berlangsung.', async () => {
        const n = await rpc('guru_reset_sessions', { p_nisn: null, p_exam_id: null });
        showMessage(n + ' sesi dihapus.', false);
        await loadLive();
    }, 'Reset Semua'));
    $('violationSearch').addEventListener('input', renderViolations);
    $('violationDate').addEventListener('change', renderViolations);
    $('violationRows').addEventListener('click', e => {
        const b = e.target.closest('button[data-unblock]');
        if (b) unblock(b.dataset.unblock);
    });
    $('btnPrintViolations').addEventListener('click', printViolations);
    $('btnClearViolations').addEventListener('click', () => confirmDialog('Hapus semua pelanggaran?', 'Seluruh log pelanggaran sekolah dihapus permanen. Cetak berita acara dulu jika perlu.', async () => {
        const n = await rpc('guru_clear_violations');
        showMessage(n + ' catatan dihapus.', false);
        await loadViolations();
    }, 'Hapus Semua'));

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
