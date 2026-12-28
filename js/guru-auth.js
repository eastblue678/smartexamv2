/* Login dan pendaftaran sekolah di halaman utama. */

function toggleRegisterModal(show) {
    const modal = document.getElementById('registerModal');
    if (!modal) return;
    modal.classList.toggle('hidden', !show);

    // Form dikosongkan setiap ditutup, password kembali tersembunyi.
    if (!show) {
        modal.querySelector('form').reset();
        setPasswordVisible('mRegPassword', false);
    }
}

// Kolom password bertipe teks yang disamarkan kelas pw-mask (lihat index.html).
// Browser yang tidak mendukungnya tetap memakai type="password".
const canMask = CSS.supports('-webkit-text-security', 'disc');

function setPasswordVisible(inputId, visible) {
    const input = document.getElementById(inputId);
    const button = document.querySelector(`[data-toggle-password="${inputId}"]`);
    input.classList.toggle('pw-mask', !visible);
    if (!canMask) input.type = visible ? 'text' : 'password';
    button.setAttribute('aria-pressed', String(visible));
    button.setAttribute('aria-label', visible ? 'Sembunyikan password' : 'Tampilkan password');
    button.querySelector('i').className = visible ? 'fas fa-eye-slash' : 'fas fa-eye';
}

// NPSN sudah punya akun: tutup form dan arahkan ke login.
function redirectToLogin(npsn) {
    toggleRegisterModal(false);
    document.getElementById('teacherNpsn').value = npsn;
    document.getElementById('teacherPassword').value = '';
    updateForgotLink();
    showNotif('NPSN sudah terdaftar. Silakan masuk.', 'error');
}

function updateForgotLink() {
    const npsn = document.getElementById('teacherNpsn').value.trim();
    document.getElementById('waForgot').href = waLink([
        'Halo Admin Smart Exam, saya lupa password dashboard guru.',
        `NPSN: ${npsn}`
    ]);
}

async function handleTeacherLogin(event) {
    event.preventDefault();
    const button = document.getElementById('teacherSubmitBtn');
    const npsn = document.getElementById('teacherNpsn').value.trim();
    const password = document.getElementById('teacherPassword').value;
    button.disabled = true;

    try {
        const { error } = await guruDb.auth.signInWithPassword({
            email: loginEmail(npsn), password
        });
        if (error) throw error;

        const { data: account, error: accountError } = await guruDb.rpc('get_my_account');
        if (accountError) throw accountError;

        // Akun sudah ada tetapi data sekolahnya belum tersimpan.
        if (!account) {
            document.getElementById('mRegNpsn').value = npsn;
            document.getElementById('mRegPassword').value = password;
            toggleRegisterModal(true);
            showNotif('Lengkapi data sekolah Anda.', 'info');
            return;
        }

        window.location.href = 'guru.html';
    } catch (error) {
        console.error(error);
        showNotif(friendlyError(error), 'error');
    } finally {
        button.disabled = false;
    }
}

async function handleModalRegistration(event) {
    event.preventDefault();
    const button = document.getElementById('mSubmitBtn');
    const value = id => document.getElementById(id).value.trim();
    const school = {
        p_npsn: value('mRegNpsn'),
        p_school_name: value('mRegSchoolName'),
        p_operator_name: value('mRegOperator'),
        p_whatsapp: value('mRegWhatsapp')
    };
    const credentials = {
        email: loginEmail(school.p_npsn),
        password: document.getElementById('mRegPassword').value
    };
    button.disabled = true;

    try {
        // Cek NPSN dulu agar tidak membuat akun yang sia-sia.
        const { data: existing, error: checkError } = await guruDb
            .from('schools').select('npsn').eq('npsn', school.p_npsn).maybeSingle();
        if (checkError) throw checkError;
        if (existing) return redirectToLogin(school.p_npsn);

        const { data, error } = await guruDb.auth.signUp(credentials);

        if (error) {
            if (!/already registered/i.test(error.message)) throw error;
            // Pendaftaran sebelumnya terputus: masuk, lalu lanjutkan.
            const retry = await guruDb.auth.signInWithPassword(credentials);
            if (retry.error) return redirectToLogin(school.p_npsn);
        } else if (!data.session) {
            throw new Error('Pendaftaran belum bisa diproses. Hubungi pengelola.');
        }

        const { error: registerError } = await guruDb.rpc('register_school', school);
        if (registerError) throw registerError;

        // Halaman berikutnya menampilkan status menunggu dan tombol WhatsApp.
        window.location.href = 'guru.html';
    } catch (error) {
        console.error(error);
        showNotif(friendlyError(error), 'error');
    } finally {
        button.disabled = false;
    }
}

document.querySelectorAll('[data-toggle-password]').forEach(button => {
    button.addEventListener('click', () => {
        const id = button.dataset.togglePassword;
        setPasswordVisible(id, document.getElementById(id).classList.contains('pw-mask'));
    });
    setPasswordVisible(button.dataset.togglePassword, false);
});

document.getElementById('teacherNpsn').addEventListener('input', updateForgotLink);
updateForgotLink();

// guru.html mengarahkan ke sini setelah keluar atau jika belum masuk.
if (window.location.hash === '#guru') switchLoginRole('teacher');
