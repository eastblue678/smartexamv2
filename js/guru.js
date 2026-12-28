/* SMART EXAM V2 - DASHBOARD GURU (TAHAP 1) */

// Kunci penyimpanan terpisah, supaya login guru tidak mengubah
// permintaan halaman siswa (anon) menjadi 'authenticated' di browser yang sama.
const guruDb = supabase.createClient(CONFIG.SUPABASE_URL, CONFIG.SUPABASE_ANON_KEY, {
    auth: { storageKey: 'smartexam-guru' }
});

const $ = id => document.getElementById(id);

// Sekolah masuk dengan NPSN. Supabase Auth mewajibkan email, jadi dibuatkan
// alamat dummy dari NPSN. Tidak ada email yang dikirim ke alamat ini.
// Jangan diubah setelah ada akun terdaftar.
const LOGIN_DOMAIN = 'smartexam.id';
const loginEmail = npsn => `${npsn}@${LOGIN_DOMAIN}`;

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

// Nomor layanan untuk tautan wa.me (format internasional, tanpa +).
const ADMIN_WHATSAPP = '628563160457';
const waLink = lines =>
    `https://wa.me/${ADMIN_WHATSAPP}?text=${encodeURIComponent(lines.join('\n'))}`;

const schoolLines = account => [
    `Sekolah: ${account.school_name}`,
    `NPSN: ${account.npsn}`,
    `Admin: ${account.operator_name}`
];

let currentAccount = null;
let messageTimer = null;

function updateForgotLink() {
    $('waForgot').href = waLink([
        'Halo Admin Smart Exam, saya lupa password dashboard guru.',
        `NPSN: ${$('loginNpsn').value.trim()}`
    ]);
}

function showMessage(text, isError = true) {
    const el = $('message');
    el.textContent = text;
    el.classList.remove('hidden', 'bg-rose-500', 'bg-emerald-500');
    el.classList.add(isError ? 'bg-rose-500' : 'bg-emerald-500');
    clearTimeout(messageTimer);
    messageTimer = setTimeout(() => el.classList.add('hidden'), 6000);
}

function showView(name) {
    ['viewAuth', 'viewPending', 'viewDashboard'].forEach(id => {
        $(id).classList.toggle('hidden', id !== name);
    });
}

function showTab(register) {
    $('formLogin').classList.toggle('hidden', register);
    $('formRegister').classList.toggle('hidden', !register);
    $('tabLogin').classList.toggle('bg-white', !register);
    $('tabRegister').classList.toggle('bg-white', register);
}

// Dipakai saat akun sudah dibuat tetapi data sekolahnya belum tersimpan.
function setAccountFields(visible) {
    $('accountFields').classList.toggle('hidden', !visible);
    $('regPassword').required = visible;
}

function friendlyError(error) {
    const text = String(error?.message || '');
    if (/invalid login credentials/i.test(text)) return 'NPSN atau password salah.';
    if (/already registered/i.test(text)) return 'NPSN sudah punya akun. Silakan masuk.';
    if (/fetch/i.test(text)) return 'Tidak bisa terhubung. Periksa koneksi.';
    return text || 'Terjadi kesalahan.';
}

async function route() {
    const { data } = await guruDb.auth.getSession();

    if (!data.session) {
        setAccountFields(true);
        showView('viewAuth');
        return;
    }

    const { data: account, error } = await guruDb.rpc('get_my_account');

    if (error) {
        showView('viewAuth');
        showMessage(friendlyError(error));
        return;
    }

    if (!account) {
        setAccountFields(false);
        showTab(true);
        showView('viewAuth');
        showMessage('Lengkapi data sekolah Anda.', false);
        return;
    }

    currentAccount = account;

    if (!account.is_active) {
        $('waConfirm').href = waLink([
            'Halo Admin Smart Exam, kami sudah mendaftar.',
            ...schoolLines(account),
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

async function withButton(form, task) {
    const button = form.querySelector('.primary');
    button.disabled = true;
    try {
        await task();
    } catch (error) {
        console.error(error);
        showMessage(friendlyError(error));
    } finally {
        button.disabled = false;
    }
}

async function handleLogin(event) {
    event.preventDefault();
    await withButton(event.target, async () => {
        const { error } = await guruDb.auth.signInWithPassword({
            email: loginEmail($('loginNpsn').value.trim()),
            password: $('loginPassword').value
        });
        if (error) throw error;
        await route();
    });
}

async function handleRegister(event) {
    event.preventDefault();
    await withButton(event.target, async () => {
        const school = {
            p_npsn: $('regNpsn').value.trim(),
            p_school_name: $('regSchool').value.trim(),
            p_operator_name: $('regOperator').value.trim(),
            p_whatsapp: $('regWhatsapp').value.trim()
        };

        const { data: session } = await guruDb.auth.getSession();

        if (!session.session) {
            // Cek NPSN dulu agar tidak membuat akun yang sia-sia.
            const { data: existing, error: checkError } = await guruDb
                .from('schools').select('npsn').eq('npsn', school.p_npsn).maybeSingle();
            if (checkError) throw checkError;
            if (existing) throw new Error('NPSN sudah terdaftar.');

            const { data, error } = await guruDb.auth.signUp({
                email: loginEmail(school.p_npsn),
                password: $('regPassword').value
            });
            if (error) throw error;
            if (!data.session) {
                throw new Error('Pendaftaran belum bisa diproses. Hubungi pengelola.');
            }
        }

        const { error } = await guruDb.rpc('register_school', school);
        if (error) {
            setAccountFields(false);
            throw error;
        }

        event.target.reset();
        await route();
    });
}

async function logout() {
    await guruDb.auth.signOut();
    showTab(false);
    await route();
}

$('loginNpsn').addEventListener('input', updateForgotLink);
updateForgotLink();
$('formLogin').addEventListener('submit', handleLogin);
$('formRegister').addEventListener('submit', handleRegister);
$('tabLogin').addEventListener('click', () => showTab(false));
$('tabRegister').addEventListener('click', () => showTab(true));
$('btnRecheck').addEventListener('click', route);
$('btnCloseUpgrade').addEventListener('click', () => $('upgradeModal').classList.replace('flex', 'hidden'));
document.querySelectorAll('.logout').forEach(button => button.addEventListener('click', logout));

showTab(false);
route();
