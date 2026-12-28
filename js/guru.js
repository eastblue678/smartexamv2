/* SMART EXAM V2 - DASHBOARD GURU (TAHAP 1) */

const $ = id => document.getElementById(id);

// plan = paket terendah yang membuka menu; feature = kode di tabel plans.
const MENU = [
    { label: 'Overview', icon: 'fa-gauge' },
    { label: 'Data Siswa', icon: 'fa-users', soon: true },
    { label: 'Jadwal Ujian', icon: 'fa-calendar-days', soon: true },
    { label: 'Log Pelanggaran', icon: 'fa-triangle-exclamation', feature: 'violations', plan: 'Plus', soon: true },
    { label: 'Pengaturan Ujian', icon: 'fa-sliders', feature: 'exam_settings', plan: 'Plus', soon: true },
    { label: 'Pantau Langsung', icon: 'fa-tower-broadcast', feature: 'live_monitor', plan: 'Pro', soon: true },
    { label: 'Laporan', icon: 'fa-file-lines', feature: 'reports', plan: 'Pro', soon: true }
];

const PLAN_STYLE = {
    free: 'bg-slate-200 text-slate-700',
    plus: 'bg-sky-100 text-sky-700',
    pro: 'bg-amber-100 text-amber-700'
};

const schoolLines = account => [
    `Sekolah: ${account.school_name}`,
    `NPSN: ${account.npsn}`,
    `Admin: ${account.operator_name}`
];

let currentAccount = null;
let messageTimer = null;

function showMessage(text, isError = true) {
    const el = $('message');
    el.textContent = text;
    el.classList.remove('hidden', 'bg-rose-500', 'bg-emerald-500');
    el.classList.add(isError ? 'bg-rose-500' : 'bg-emerald-500');
    clearTimeout(messageTimer);
    messageTimer = setTimeout(() => el.classList.add('hidden'), 6000);
}

function showView(name) {
    ['viewPending', 'viewDashboard'].forEach(id => {
        $(id).classList.toggle('hidden', id !== name);
    });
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

    currentAccount = account;

    if (!account.is_active) {
        $('waConfirm').href = waLink([
            'Halo Admin Smart Exam, kami sudah mendaftar.',
            ...schoolLines(account),
            `Cek NPSN: https://referensi.data.kemendikdasmen.go.id/satpen/cari?q=${account.npsn}`,
            `Aktifkan: ${new URL('pengelola.html', window.location.href).href.split('#')[0]}`,
            'Mohon diaktifkan.'
        ]);
        $('pendingSchool').textContent = account.school_name;
        showView('viewPending');
        return;
    }

    renderDashboard(account);
}

function renderDashboard(account) {
    const plan = account.plan;
    const limit = value => value ?? '∞';

    $('schoolName').textContent = account.school_name;
    $('schoolNpsn').textContent = account.npsn;
    $('operatorName').textContent = account.operator_name;
    $('planBadge').textContent = `Paket ${plan.name}`;
    $('planBadge').className =
        `px-3 py-1 rounded-full text-[10px] font-black uppercase tracking-widest ${PLAN_STYLE[plan.code] || PLAN_STYLE.free}`;
    $('planPeriod').textContent = account.plan_expires_at && plan.code !== 'free'
        ? `Aktif sampai ${new Date(new Date(account.plan_expires_at) - 1).toLocaleDateString('id-ID', { dateStyle: 'long', timeZone: 'Asia/Jakarta' })}`
        : '';
    $('statStudents').textContent = `${account.students} / ${plan.max_students}`;
    $('statExams').textContent = `${account.exams} / ${limit(plan.max_exams)}`;
    $('statPerDay').textContent = limit(plan.max_exams_per_day);

    $('menu').replaceChildren(...MENU.map(item => {
        const locked = item.feature && !plan.features.includes(item.feature);
        const button = document.createElement('button');
        button.type = 'button';
        button.className = `flex items-center gap-3 whitespace-nowrap rounded-xl px-3 py-2 text-xs font-semibold text-left ${locked ? 'text-slate-400' : 'text-slate-700 hover:bg-slate-100'}`;

        const icon = document.createElement('i');
        icon.className = `fas ${item.icon} w-4`;
        button.append(icon, item.label);

        if (locked) {
            const lock = document.createElement('i');
            lock.className = 'fas fa-lock ml-auto text-[10px]';
            button.append(lock);
        }

        button.addEventListener('click', () => {
            if (locked) openUpgrade(item);
            else if (item.soon) showMessage(`${item.label} sedang dikerjakan.`, false);
        });
        return button;
    }));

    showView('viewDashboard');
}

function openUpgrade(item) {
    $('upgradeFeature').textContent = item.label;
    $('upgradePlan').textContent = item.plan;
    $('waUpgrade').href = waLink([
        `Halo Admin Smart Exam, kami tertarik dengan paket ${item.plan} (${item.label}).`,
        ...schoolLines(currentAccount)
    ]);
    $('upgradeModal').classList.replace('hidden', 'flex');
}

async function logout() {
    await guruDb.auth.signOut();
    goToLogin();
}

$('btnRecheck').addEventListener('click', route);
$('btnCloseUpgrade').addEventListener('click', () => $('upgradeModal').classList.replace('flex', 'hidden'));
document.querySelectorAll('.logout').forEach(button => button.addEventListener('click', logout));

route();
