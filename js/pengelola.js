/* SMART EXAM V2 - HALAMAN PENGELOLA
   Hak akses diperiksa di database (db/003_pengelola.sql), bukan di halaman ini. */

const $ = id => document.getElementById(id);

const ownerDb = supabase.createClient(CONFIG.SUPABASE_URL, CONFIG.SUPABASE_ANON_KEY, {
    auth: { storageKey: 'smartexam-pengelola' }
});

const PLANS = [['free', 'Free'], ['plus', 'Plus'], ['pro', 'Pro']];
let messageTimer = null;

function showMessage(text, isError = true) {
    const el = $('message');
    el.textContent = text;
    el.classList.remove('hidden', 'bg-rose-500', 'bg-emerald-500');
    el.classList.add(isError ? 'bg-rose-500' : 'bg-emerald-500');
    clearTimeout(messageTimer);
    messageTimer = setTimeout(() => el.classList.add('hidden'), 6000);
}

function showLogin() {
    $('panel').classList.add('hidden');
    $('list').replaceChildren();
    $('loginForm').classList.remove('hidden');
}

// Data sekolah diisi pendaftar, jadi selalu dipasang sebagai teks biasa.
function node(tag, className, text) {
    const el = document.createElement(tag);
    el.className = className;
    if (text !== undefined) el.textContent = text;
    return el;
}

function externalLink(label, href) {
    const a = node('a', 'text-purple-600 font-bold underline', label);
    a.href = href;
    a.target = '_blank';
    a.rel = 'noopener';
    return a;
}

async function save(school, active, plan, button) {
    button.disabled = true;
    const { error } = await ownerDb.rpc('owner_set_school', {
        p_npsn: school.npsn, p_active: active, p_plan: plan
    });
    if (error) {
        button.disabled = false;
        showMessage(error.message);
        return;
    }
    showMessage(`${school.school_name} tersimpan.`, false);
    await load();
}

function card(school) {
    const box = node('div', 'bg-white rounded-2xl p-4 shadow-sm');

    const head = node('div', 'flex items-start justify-between gap-3');
    head.append(
        node('b', 'text-slate-900', school.school_name),
        node('span', `shrink-0 px-2 py-1 rounded-full text-[10px] font-black ${school.is_active ? 'bg-emerald-100 text-emerald-700' : 'bg-amber-100 text-amber-700'}`,
            school.is_active ? 'AKTIF' : 'BELUM AKTIF')
    );

    const info = node('p', 'text-xs text-slate-500 mt-1', `NPSN ${school.npsn} • ${school.operator_name || '-'}`);

    const links = node('p', 'text-xs mt-2 flex gap-4');
    links.append(externalLink('Cek NPSN',
        `https://referensi.data.kemendikdasmen.go.id/pendidikan/npsn/${encodeURIComponent(school.npsn)}`));
    const digits = String(school.whatsapp || '').replace(/\D/g, '').replace(/^0/, '62');
    if (digits) links.append(externalLink('WhatsApp', `https://wa.me/${digits}`));

    const actions = node('div', 'flex flex-wrap gap-2 mt-3');
    const select = node('select', 'rounded-xl border border-slate-200 px-3 py-2 text-xs font-bold');
    select.setAttribute('aria-label', `Paket ${school.school_name}`);
    PLANS.forEach(([value, label]) => select.add(new Option(label, value, false, value === school.plan)));

    const toggle = node('button', `rounded-xl px-4 py-2 text-xs font-bold ${school.is_active ? 'bg-rose-50 text-rose-600' : 'bg-emerald-500 text-white'}`,
        school.is_active ? 'Nonaktifkan' : 'Aktifkan');
    toggle.type = 'button';
    toggle.addEventListener('click', () => {
        if (school.is_active && !confirm(`Nonaktifkan ${school.school_name}? Siswanya tidak bisa memilih sekolah ini saat login.`)) return;
        save(school, !school.is_active, select.value, toggle);
    });

    const savePlan = node('button', 'hidden rounded-xl px-4 py-2 text-xs font-bold bg-purple-600 text-white', 'Simpan paket');
    savePlan.type = 'button';
    savePlan.addEventListener('click', () => save(school, school.is_active, select.value, savePlan));
    select.addEventListener('change', () => savePlan.classList.toggle('hidden', select.value === school.plan));

    actions.append(select, toggle, savePlan);
    box.append(head, info, links, actions);
    return box;
}

async function load() {
    const { data, error } = await ownerDb.rpc('owner_list_schools');
    if (error) {
        await ownerDb.auth.signOut();
        showLogin();
        showMessage(error.message);
        return;
    }
    const waiting = data.filter(s => !s.is_active).length;
    $('summary').textContent = `${data.length} sekolah, ${waiting} belum aktif`;
    $('list').replaceChildren(...data.map(card));
    $('loginForm').classList.add('hidden');
    $('panel').classList.remove('hidden');
}

$('loginForm').addEventListener('submit', async event => {
    event.preventDefault();
    $('loginBtn').disabled = true;
    const { error } = await ownerDb.auth.signInWithPassword({
        email: $('email').value.trim(), password: $('password').value
    });
    $('loginBtn').disabled = false;
    if (error) return showMessage('Email atau password salah, atau koneksi bermasalah.');
    $('password').value = '';
    await load();
});
$('refreshBtn').addEventListener('click', load);
$('logoutBtn').addEventListener('click', async () => {
    await ownerDb.auth.signOut();
    showLogin();
});

(async () => {
    const { data } = await ownerDb.auth.getSession();
    if (data.session) await load(); else showLogin();
})();
