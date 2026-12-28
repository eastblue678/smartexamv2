/* Login dan pendaftaran sekolah di halaman utama. */

function toggleRegisterModal(show) {
    const modal = document.getElementById('registerModal');
    if (modal) modal.classList.toggle('hidden', !show);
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
        if (existing) throw new Error('NPSN sudah terdaftar. Silakan masuk.');

        const { data, error } = await guruDb.auth.signUp(credentials);

        if (error) {
            if (!/already registered/i.test(error.message)) throw error;
            // Pendaftaran sebelumnya terputus: masuk, lalu lanjutkan.
            const retry = await guruDb.auth.signInWithPassword(credentials);
            if (retry.error) throw new Error('NPSN sudah punya akun dengan password lain. Hubungi pengelola.');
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
        button.disabled = false;
    }
}

document.getElementById('teacherNpsn').addEventListener('input', updateForgotLink);
updateForgotLink();

// guru.html mengarahkan ke sini setelah keluar atau jika belum masuk.
if (window.location.hash === '#guru') switchLoginRole('teacher');
