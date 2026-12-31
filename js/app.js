/* =====================================================
   SMART EXAM V2 - PRODUCTION BACKEND SUPABASE (iOS OPTIMIZED)
   ===================================================== */

window.correctToken = "";
window.examLink = "";
window.currentZoom = 100;
window.timerInterval = null;
window.isExamActive = false;
window.isForceClosing = false;
window.isOffline = false;
window.lastViolationTime = 0;
window.violationCooldown = 3000;

window.sessionData = {
    npsn: "",
    nisn: "",
    student_name: "",
    student_class: "",
    room_name: "",
    exam_id: "",
    subject: "",
    exit_token: "",
    userIP: "0.0.0.0",
    wakeLock: null,
    heartbeatInterval: null,

    minExitMinutes: 0,
    max_violation: "UNLIMITED",
    auto_kick_enabled: false,
    allow_multi_device: true,
    heartbeat_enabled: true
};

const isIOS = /iPhone|iPad|iPod/i.test(navigator.userAgent);

// Data ujian disimpan di memori, tidak ditanam ke atribut HTML.
let activeExams = new Map();
let resumableExamIds = new Set();
let isStartingExam = false;

function escapeHtml(value) {
    return String(value ?? '').replace(/[&<>"']/g, ch => ({
        '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[ch]));
}

/* =====================================================
   INITIALIZATION & NETWORK STATE
   ===================================================== */
window.onload = () => {
    const savedId = localStorage.getItem('smartExam_id');
    const savedNpsn = localStorage.getItem('smartExam_npsn');
    const savedSchoolName = localStorage.getItem('smartExam_schoolName');

    if (savedId) {
        const studentIdEl = document.getElementById('studentId');
        if (studentIdEl) studentIdEl.value = savedId;
        const rememberEl = document.getElementById('rememberId');
        if (rememberEl) rememberEl.checked = true;
    }
    if (savedNpsn && savedSchoolName) {
        const schoolInput = document.getElementById('schoolSearchInput');
        const hiddenNpsn = document.getElementById('selectedNpsnValue');
        if (schoolInput) schoolInput.value = savedSchoolName;
        if (hiddenNpsn) hiddenNpsn.value = savedNpsn;
    }

    fetchIP();
};

async function fetchIP() {
    try {
        const res = await fetch('https://api.ipify.org?format=json');
        const data = await res.json();
        sessionData.userIP = data.ip;
    } catch (e) { console.log("Gagal ambil IP"); }
}

window.addEventListener('offline', () => {
    window.isOffline = true;
    const banner = document.getElementById('offlineBanner');
    if (banner) banner.classList.remove('hidden');
});

window.addEventListener('online', () => {
    window.isOffline = false;
    const banner = document.getElementById('offlineBanner');
    if (banner) banner.classList.add('hidden');
    showNotif('Koneksi kembali normal', 'success');
});

/* =====================================================
   PENGATUR LONJAKAN: JEDA ACAK & COBA ULANG
   ===================================================== */
const LOGIN_DELAY_MS = 5000;        // jeda acak saat login
const START_QUEUE_MS = 15000;       // antrean acak saat mulai ujian
const REQUEST_TIMEOUT_MS = 12000;
const RETRY_DELAYS_MS = [2000, 4000, 8000];
const CLOCK_MAX_AGE_MS = 30 * 60000;
const CONFIG_MAX_AGE_MS = 10 * 60000;

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

// Hanya gangguan sementara yang diulang. Penolakan dari database tidak.
function isTemporaryFailure(result) {
    if (!result.error) return false;
    const status = Number(result.status) || 0;
    return status === 0 || status === 408 || status === 429 || status >= 500;
}

// request membuat permintaan baru setiap dipanggil dan harus aman diulang.
// Jeda diacak supaya perangkat yang gagal bersamaan tidak mencoba bersamaan lagi.
async function withRetry(request, onRetry, delays = RETRY_DELAYS_MS) {
    for (let attempt = 0; ; attempt++) {
        const result = await sendOnce(request);
        if (!isTemporaryFailure(result) || attempt >= delays.length) return result;

        onRetry?.();
        await wait(delays[attempt] * (0.75 + Math.random() * 0.5));
    }
}

async function sendOnce(request) {
    let timer;
    const timeout = new Promise(resolve => {
        timer = setTimeout(() => resolve({
            data: null, status: 0, error: new Error('Server tidak menjawab.')
        }), REQUEST_TIMEOUT_MS);
    });

    try {
        const query = request();
        // Coba ulang bawaan supabase-js dimatikan karena jedanya tidak diacak.
        if (typeof query.retry === 'function') query.retry(false);
        return await Promise.race([query, timeout]);
    } catch (error) {
        return { data: null, status: 0, error };
    } finally {
        clearTimeout(timer);
    }
}

/* =====================================================
   NOTIFICATION SYSTEM
   ===================================================== */
function showNotif(msg, type = 'info') {
    const n = document.getElementById('notification');
    const c = document.getElementById('notif-color');
    const i = document.getElementById('notif-icon');
    const msgEl = document.getElementById('notif-message');
    if (!n || !c || !i || !msgEl) return;

    msgEl.innerText = msg;
    c.className = `w-10 h-10 rounded-full flex items-center justify-center mr-3 ${type === 'error' ? 'bg-rose-500' : 'bg-emerald-500'}`;
    i.className = `fas ${type === 'error' ? 'fa-times' : 'fa-circle-check'}`;
    n.style.transform = 'translateY(0) translateX(-50%)';

    setTimeout(() => {
        n.style.transform = 'translateY(-250%) translateX(-50%)';
    }, 3000);
}

/* =====================================================
   AUTHENTICATION LOGIC (SUPABASE DIRECT)
   ===================================================== */
let loginDelayed = false;

async function handleLogin(e) {
    e.preventDefault();
    const selectedNpsn = document.getElementById('selectedNpsnValue')?.value.trim() || "";
    const schoolInputText = document.getElementById('schoolSearchInput')?.value.trim() || "";
    const nisnInput = document.getElementById('studentId').value.trim();
    const btn = document.getElementById('submitBtn');

    if (!selectedNpsn) {
        showNotif('Silakan pilih nama sekolah yang valid dari daftar!', 'error');
        return;
    }

    btn.disabled = true;
    const showProgress = text => {
        btn.innerHTML = `<i class="fas fa-spinner fa-spin mr-2"></i> ${text}`;
    };
    showProgress('Memeriksa data Anda...');

    try {
        // Cukup sekali per kunjungan, supaya salah ketik NISN tidak menunggu lagi.
        if (!loginDelayed) {
            loginDelayed = true;
            await wait(Math.random() * LOGIN_DELAY_MS);
        }

        const { data: student, error: studentError } = await withRetry(() => db
           .from('students')
           .select('nisn, school_npsn, full_name, class_name, room_name, grade_level, description, account_status')
           .eq('nisn', nisnInput)
           .eq('school_npsn', selectedNpsn)
           .maybeSingle(),
           () => showProgress('Server ramai, mencoba lagi...'));

        // Gangguan koneksi jangan dilaporkan sebagai NISN salah.
        if (studentError) throw studentError;

        if (!student) {
            showNotif('NISN tidak ditemukan pada sekolah tersebut', 'error');
            return;
        }

        if ((student.account_status || '').toUpperCase() === 'INACTIVE') {
            showNotif('Akun dinonaktifkan karena pelanggaran ujian', 'error');
            return;
        }
       
       sessionData.nisn = student.nisn;
       sessionData.student_name = student.full_name;
       sessionData.npsn = student.school_npsn;
       sessionData.student_class = student.class_name || "";
       sessionData.room_name = student.room_name || "";

        // Cek "Ingat ID saya"
        const remember = document.getElementById('rememberId')?.checked;
        if (remember) {
            localStorage.setItem('smartExam_id', nisnInput);
            localStorage.setItem('smartExam_npsn', selectedNpsn);
            localStorage.setItem('smartExam_schoolName', schoolInputText);
        } else {
            localStorage.removeItem('smartExam_id');
            localStorage.removeItem('smartExam_npsn');
            localStorage.removeItem('smartExam_schoolName');
        }

        document.getElementById('mainLoginCard').classList.add('hidden');
        document.getElementById('studentSection').classList.remove('hidden');
        document.getElementById('studentName').innerText = student.full_name;
        document.getElementById('studentClass').innerText = student.class_name;
        
        const cleanSchoolName = schoolInputText.split('(')[0].trim();
        document.getElementById('studentSchool').innerText = cleanSchoolName;

        if (await fetchAndRenderActiveExams(student)) {
            showNotif('Identitas terverifikasi', 'success');
        }
    
    } catch (err) {
        showNotif('Gagal terhubung ke server. Periksa koneksi, lalu coba lagi.', 'error');
        console.error(err);
    } finally {
        btn.disabled = false;
        btn.innerHTML = 'Verifikasi & Masuk Ujian';
    }
}

/* =====================================================
   MULTI-EXAM DASHBOARD RENDERER
   ===================================================== */

let examListStudent = null;

// Mengembalikan true jika daftar berhasil dimuat.
async function fetchAndRenderActiveExams(student) {
    const container = document.getElementById('examContainer');
    if (!container) return false;
    examListStudent = student;

    container.innerHTML = `
        <div class="p-3 text-center text-xs text-slate-500">
            <i class="fas fa-spinner fa-spin mr-2"></i>
            Memuat jadwal ujian...
        </div>`;

    try {
        const [examResult, sessionResult, now] = await Promise.all([
            // Jadwal ACTIVE = token masih bisa dipakai untuk mulai.
            withRetry(() => db
                .from('exam_view')
                .select('*')
                .eq('school_npsn', student.school_npsn)
                .eq('exam_status', 'ACTIVE')),
            withRetry(() => db
                .from('exam_sessions')
                .select('exam_id, status, created_at')
                .eq('school_npsn', student.school_npsn)
                .eq('student_nisn', student.nisn)),
            getServerNow(),
            // Diambil sekarang supaya tidak diminta lagi saat menekan Mulai.
            // Jika gagal, dicoba lagi saat ujian dimulai.
            loadExamConfig().catch(err => console.error(err))
        ]);
        const { data: openExams, error } = examResult;
        const { data: sessions, error: sessionError } = sessionResult;

        if (error) throw error;
        if (now === null) throw new Error('Jam server tidak terbaca.');

        // Jika status sesi gagal dibaca, daftar tetap tampil dan database tetap
        // menolak sesi yang sudah ditutup.
        if (sessionError) console.error('Gagal membaca status sesi:', sessionError);

        const sessionByExam = new Map(
            (sessions || []).map(row => [String(row.exam_id), row])
        );

        // Siswa yang sudah mulai tetap bisa melanjutkan setelah akses token ditutup,
        // selama durasinya masih tersisa.
        const openIds = new Set((openExams || []).map(exam => String(exam.exam_id)));
        const resumeIds = (sessions || [])
            .filter(row => isOpenSession(row) && !openIds.has(String(row.exam_id)))
            .map(row => row.exam_id);
        let resumeExams = [];

        if (resumeIds.length) {
            const { data, error: resumeError } = await withRetry(() => db
                .from('exam_view')
                .select('*')
                .eq('school_npsn', student.school_npsn)
                .in('exam_id', resumeIds));

            if (resumeError) console.error('Gagal memuat ujian yang belum selesai:', resumeError);

            resumeExams = (data || []).filter(exam =>
                getRemainingSeconds(exam, sessionByExam.get(String(exam.exam_id)), now) > 0
            );
        }

        const exams = [...(openExams || []), ...resumeExams];

        const studentClass = String(student.class_name || '')
            .toUpperCase().trim();

        const gradeLevel = String(student.grade_level || student.class_name || '')
            .match(/[0-9]+/)?.[0] || '';

        // Description berisi kelompok yang dipisahkan koma.
        // Jika description kosong, murid dianggap ISLAM.
        const rawDescription = String(student.description || '').trim();

        const studentGroups = rawDescription
            .toUpperCase()
            .split(',')
            .map(group => group.trim())
            .filter(Boolean);

        if (!rawDescription) {
            studentGroups.push('ISLAM');
        }

        const validExams = (exams || []).filter(exam => {
            const targets = String(exam.target_class || '')
                .toUpperCase()
                .split(',')
                .map(target => target.trim())
                .filter(Boolean);

            return targets.some(target => {
                if (target === 'ALL') return true;
                if (target === studentClass) return true;
                if (target === gradeLevel) return true;

                // Target kelompok: ISLAM7, KRISTEN7, PJOK7, IPA7, dll.
                const match = target.match(/^([A-Z_]+)(\d+)$/);

                if (match) {
                    const targetGroup = match[1];
                    const targetGrade = match[2];

                    return (
                        targetGrade === gradeLevel &&
                        studentGroups.includes(targetGroup)
                    );
                }

                return false;
            });
        });

        if (validExams.length === 0) {
            container.innerHTML = `
                <div class="bg-white/40 backdrop-blur-md border border-white/60 rounded-2xl p-4 text-center">
                    <i class="fas fa-calendar-xmark text-purple-500 text-xl mb-1.5"></i>
                    <div class="text-xs font-bold text-slate-700">
                        Belum Ada Jadwal Ujian Aktif
                    </div>
                    <p class="text-[10px] text-slate-500 mt-0.5">
                        Silakan tunggu hingga proktor membuka sesi ujian.
                    </p>
                </div>`;
            return true;
        }

        resumableExamIds = new Set(validExams
            .map(exam => String(exam.exam_id))
            .filter(id => isOpenSession(sessionByExam.get(id))));
        activeExams = new Map(validExams.map(exam => [String(exam.exam_id), exam]));

        let htmlContent = '<div class="space-y-3 text-left">';

        validExams.forEach(exam => {
            const timeRange = formatExamTimeRange(exam.start_time, exam.end_time);
            const session = sessionByExam.get(String(exam.exam_id));
            const remaining = getRemainingSeconds(exam, session, now);
            const view = getExamStatusView(session?.status, remaining);

            htmlContent += `
                <div class="bg-white/60 backdrop-blur-md rounded-2xl p-3.5 border border-white/80 shadow-sm">
                    <div class="flex items-center justify-between mb-2">
                        <span class="inline-flex items-center gap-1.5 ${view.badge} px-2 py-0.5 rounded-full text-[8px] font-black uppercase tracking-widest border">
                            <span class="w-1.5 h-1.5 rounded-full ${view.dot}"></span>
                            ${view.label}
                        </span>
                        <span class="text-[10px] font-bold text-slate-500">
                            <i class="far fa-clock mr-1 text-purple-500"></i>
                            Token ${timeRange}
                        </span>
                    </div>

                    <h4 class="text-xs font-extrabold text-slate-800 mb-2">
                        ${escapeHtml(exam.subject)} (${escapeHtml(exam.duration_minutes)} Menit)
                        ${isOpenSession(session) && remaining > 0 ? `<span class="block text-[10px] font-bold text-amber-700 mt-0.5">Sisa waktu sekitar ${Math.ceil(remaining / 60)} menit</span>` : ''}
                    </h4>

                    ${view.button ? `
                    <div class="space-y-2">
                        <input
                            type="text"
                            id="tokenInput_${escapeHtml(exam.exam_id)}"
                            placeholder="MASUKKAN TOKEN"
                            class="block w-full px-3 py-2 text-center text-xs tracking-[0.2em] text-purple-700 rounded-xl font-black uppercase bg-white/80 border border-white focus:bg-white focus:border-purple-500 outline-none transition-all">

                        <button
                        type="button"
                        data-exam-id="${escapeHtml(exam.exam_id)}"
                        onclick="selectAndStartExam(this.dataset.examId)"

                        class="w-full py-2 bg-gradient-to-r from-violet-600 to-pink-500 hover:opacity-95 text-white font-bold rounded-xl text-xs shadow-md shadow-purple-500/20 transition-all">
                        ${view.button}
                        </button>
                    </div>` : `
                    <p class="text-[10px] font-semibold text-slate-500">${view.note}</p>`}
                </div>`;
        });

        htmlContent += '</div>';
        container.innerHTML = htmlContent;
        return true;

    } catch (err) {
        console.error('Gagal memuat jadwal ujian:', err);

        container.innerHTML = `
            <div class="bg-white/40 backdrop-blur-md border border-white/60 rounded-2xl p-4 text-center">
                <i class="fas fa-triangle-exclamation text-rose-500 text-xl mb-1.5"></i>
                <div class="text-xs font-bold text-slate-700">
                    Gagal Memuat Jadwal Ujian
                </div>
                <p class="text-[10px] text-slate-500 mt-0.5">
                    Server sedang ramai atau koneksi terputus.
                </p>
                <button type="button" onclick="fetchAndRenderActiveExams(examListStudent)" class="mt-3 px-5 py-2.5 rounded-xl bg-purple-600 hover:bg-purple-700 text-white text-xs font-bold">Coba Lagi</button>
            </div>`;
        return false;
    }
}
// Sesi yang sudah dimulai dan belum selesai atau diblokir.
function isOpenSession(session) {
    return session?.status === 'ONLINE' || session?.status === 'AWAY';
}

// Jam server dari header Date, supaya sisa waktu tidak bergantung jam perangkat.
// Cukup dibaca sekali, lalu dihitung maju. Mengembalikan null jika server tidak terjangkau.
let serverClock = null;

async function getServerNow() {
    if (serverClock) {
        // Ambil yang terbesar agar memundurkan jam perangkat tidak menambah waktu.
        const elapsed = Math.max(Date.now() - serverClock.date, performance.now() - serverClock.perf);
        if (elapsed < CLOCK_MAX_AGE_MS) return serverClock.server + elapsed;
    }

    const { data: serverTime, error } = await withRetry(async () => {
        const response = await fetch(`${CONFIG.SUPABASE_URL}/rest/v1/plans?select=code&limit=1`, {
            headers: { apikey: CONFIG.SUPABASE_ANON_KEY },
            cache: 'no-store'
        });
        return { data: Date.parse(response.headers.get('Date')), error: null };
    });

    if (error) {
        console.error('Gagal membaca jam server:', error);
        return null;
    }
    // Server menjawab tanpa jam: satu-satunya pilihan adalah jam perangkat.
    if (!Number.isFinite(serverTime)) return Date.now();

    serverClock = { server: serverTime, date: Date.now(), perf: performance.now() };
    return serverTime;
}

// Setiap siswa mendapat durasi penuh sejak pertama masuk (created_at sesi).
// Masuk lagi melanjutkan sisa waktunya, bukan mengulang dari awal.
function getRemainingSeconds(exam, session, now) {
    const duration = Number(exam.duration_minutes) * 60 || 0;
    const startedAt = Date.parse(session?.created_at);

    if (!isOpenSession(session) || !Number.isFinite(startedAt)) return duration;

    return Math.min(duration, Math.floor(duration - (now - startedAt) / 1000));
}

function getExamStatusView(status, remaining) {
    if (status === 'FINISHED') {
        return {
            label: 'Selesai',
            badge: 'bg-slate-500/10 text-slate-600 border-slate-500/20',
            dot: 'bg-slate-400',
            button: '',
            note: 'Anda sudah menyelesaikan ujian ini.'
        };
    }
    if (status === 'BLOCKED') {
        return {
            label: 'Diblokir',
            badge: 'bg-rose-500/10 text-rose-700 border-rose-500/20',
            dot: 'bg-rose-500',
            button: '',
            note: 'Diblokir karena pelanggaran. Hubungi proktor.'
        };
    }
    if (isOpenSession({ status }) && remaining <= 0) {
        return {
            label: 'Waktu habis',
            badge: 'bg-slate-500/10 text-slate-600 border-slate-500/20',
            dot: 'bg-slate-400',
            button: '',
            note: 'Waktu ujian Anda sudah habis. Hubungi proktor.'
        };
    }
    if (isOpenSession({ status })) {
        return {
            label: 'Belum selesai',
            badge: 'bg-amber-500/10 text-amber-700 border-amber-500/20',
            dot: 'bg-amber-500',
            button: 'Lanjutkan Ujian'
        };
    }
    return {
        label: 'Tersedia',
        badge: 'bg-emerald-500/10 text-emerald-700 border-emerald-500/20',
        dot: 'bg-emerald-500 animate-pulse',
        button: 'Mulai Ujian Ini'
    };
}

// Tanggal ikut ditampilkan jika ujian tidak mulai dan berakhir hari ini.
function formatExamTimeRange(startValue, endValue) {
    const start = new Date(startValue);
    const end = new Date(endValue);
    const today = new Date().toDateString();
    const showDate = start.toDateString() !== today || end.toDateString() !== today;

    const format = date => {
        const time = date.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' });
        if (!showDate) return time;
        return `${date.toLocaleDateString('id-ID', { day: 'numeric', month: 'short' })} ${time}`;
    };

    return `${format(start)} - ${format(end)}`;
}

/* =====================================================
   EXAM RUNTIME CONTROLLER
   ===================================================== */
// Layar tunggu saat mulai ujian. Sesi belum dibuat, jadi waktu ujian belum berjalan.
function showQueue(title, note = '') {
    document.getElementById('queueTitle').textContent = title;
    document.getElementById('queueNote').textContent = note;
    document.getElementById('queueButton').classList.add('hidden');
    document.getElementById('queueScreen').classList.replace('hidden', 'flex');
}

function hideQueue() {
    document.getElementById('queueScreen').classList.replace('flex', 'hidden');
}

const showServerBusy = () => showQueue('Server sedang ramai', 'Mencoba kembali otomatis. Jangan menutup halaman ini.');

async function waitInQueue(ms) {
    const until = Date.now() + ms;
    for (let left = ms; left > 0; left = until - Date.now()) {
        showQueue('Menyiapkan ujian Anda', `Masuk dalam ${Math.ceil(left / 1000)} detik. Waktu ujian belum berjalan.`);
        await wait(Math.min(left, 1000));
    }
}

// Layar penuh bisa tertutup selama menunggu, dan browser hanya mengizinkannya
// dibuka lagi lewat sentuhan siswa.
async function confirmReady(hadFullscreen) {
    const ready = () => !document.hidden && (!hadFullscreen || isIOS || document.fullscreenElement);

    while (!ready()) {
        showQueue('Ujian Anda sudah siap', 'Tekan tombol di bawah untuk masuk.');
        const button = document.getElementById('queueButton');
        button.classList.remove('hidden');
        await new Promise(resolve => { button.onclick = resolve; });
        // Jika layar penuh ditolak, siswa tetap boleh masuk seperti sebelumnya.
        hadFullscreen = await enterFullscreen();
    }
}

async function selectAndStartExam(examId) {
    const exam = activeExams.get(String(examId));
    if (!exam) return;

    const tokenInput = document
        .getElementById(`tokenInput_${examId}`)
        ?.value.toUpperCase().trim() || '';

    if (tokenInput !== String(exam.entry_token || '').toUpperCase().trim()) {
        showNotif('Token ujian salah!', 'error');
        return;
    }

    if (isExamActive || isStartingExam) {
        showNotif('Sesi ujian sedang berjalan.', 'error');
        return;
    }

    isStartingExam = true;

    try {
        // Diminta sebelum proses jaringan, selagi masih dianggap klik pengguna.
        const hadFullscreen = await enterFullscreen();

        sessionData.exam_id = String(examId);
        sessionData.subject = exam.subject || '';
        sessionData.exit_token = exam.exit_token || '';
        examLink = exam.exam_link || '';

        // Yang melanjutkan ujian tidak mengantre karena waktunya sudah berjalan.
        // Begitu juga jika token hampir ditutup.
        const clock = serverClock ? await getServerNow() : null;
        const closingSoon = clock === null || Date.parse(exam.end_time) - clock < 60000;

        if (!resumableExamIds.has(String(examId)) && !closingSoon) {
            await waitInQueue(Math.random() * START_QUEUE_MS);
        }
        showQueue('Membuka ujian...', 'Jangan menutup halaman ini.');

        // Konfigurasi biasanya sudah diambil saat login.
        try {
            await loadExamConfig(showServerBusy);
        } catch (err) {
            console.error(err);
            showNotif('Konfigurasi ujian gagal dimuat.', 'error');
            leaveFullscreen();
            return;
        }

        // Jadwal hanya membatasi kapan token bisa dipakai untuk mulai.
        // Siswa yang sudah mulai melanjutkan sisa durasinya.
        // Semua sesi siswa dibaca sekaligus, termasuk untuk memeriksa perangkat lain.
        const { data: sessions, error: sessionError } = await withRetry(() => db
            .from('exam_sessions')
            .select('exam_id, status, created_at, device_info')
            .eq('school_npsn', sessionData.npsn)
            .eq('student_nisn', sessionData.nisn), showServerBusy);

        if (sessionError) {
            console.error(sessionError);
            showNotif('Sesi gagal diperiksa. Periksa koneksi, lalu coba lagi.', 'error');
            leaveFullscreen();
            return;
        }

        const session = sessions.find(row => String(row.exam_id) === String(examId)) || null;
        const now = await getServerNow();
        const checkedAt = Date.now();

        if (now === null) {
            showNotif('Jam server gagal dibaca. Periksa koneksi, lalu coba lagi.', 'error');
            leaveFullscreen();
            return;
        }

        if (!session && Date.parse(exam.end_time) <= now) {
            showNotif('Waktu akses token ujian ini sudah ditutup.', 'error');
            leaveFullscreen();
            return;
        }

        const remaining = getRemainingSeconds(exam, session, now);

        if (isOpenSession(session) && remaining <= 0) {
            showNotif('Waktu ujian Anda sudah habis. Hubungi proktor.', 'error');
            leaveFullscreen();
            return;
        }

        await confirmReady(hadFullscreen);
        showQueue('Membuka ujian...', 'Jangan menutup halaman ini.');

        // Soal baru ditampilkan setelah sesi berhasil dicatat.
        const saved = await recordSessionToSupabase('ONLINE', sessions);

        if (!saved) {
            // Jika modal keamanan tampil, biarkan modal itu yang menutup sesi.
            if (!window.isForceClosing) {
                showNotif(await getSessionFailureMessage(), 'error');
            }
            leaveFullscreen();
            return;
        }

        const wrapper = document.getElementById('examWrapper');
        const iframe = document.getElementById('examIframe');

        if (wrapper) wrapper.classList.replace('hidden', 'flex');
        if (iframe) iframe.src = examLink;

        isExamActive = true;
        sessionStorage.setItem('smartExam_sedangUjian', '1'); // dibaca layar pembuka
        aktifkanWakeLock();

        startHeartbeat();

        // Siswa baru mendapat durasi penuh. Yang melanjutkan tidak mendapat
        // tambahan waktu dari lamanya sesi disimpan.
        startTimer(session ? remaining - (Date.now() - checkedAt) / 1000 : remaining);

    } finally {
        isStartingExam = false;
        hideQueue();
    }
}

// Membedakan alasan sesi ditolak: sudah selesai, diblokir, atau gagal simpan.
async function getSessionFailureMessage() {
    const fallback = 'Sesi gagal disimpan. Periksa koneksi, lalu coba lagi.';

    // Pesan ini berasal dari trigger lock_closed_session di database.
    if (!String(sessionData.lastSessionError || '').includes('Sesi ujian sudah ditutup')) {
        return fallback;
    }

    try {
        const { data, error } = await db
            .from('exam_sessions')
            .select('status')
            .eq('school_npsn', sessionData.npsn)
            .eq('student_nisn', sessionData.nisn)
            .eq('exam_id', String(sessionData.exam_id))
            .maybeSingle();

        if (error) throw error;

        if (data?.status === 'FINISHED') {
            return 'Anda sudah menyelesaikan ujian ini.';
        }
        if (data?.status === 'BLOCKED') {
            return 'Anda diblokir dari ujian ini karena pelanggaran. Hubungi proktor.';
        }
    } catch (err) {
        console.error('Gagal membaca status sesi:', err);
    }

    return 'Sesi ujian ini sudah ditutup. Hubungi proktor.';
}

// Sisa waktu dihitung dari jam, sehingga tetap benar walau tab sempat tidur.
function startTimer(seconds) {
    clearInterval(timerInterval);
    const startedAt = Date.now();
    const startedPerf = performance.now();
    const limitMs = seconds * 1000;
    const display = document.getElementById('examTimer');

    const tick = () => {
        // Ambil yang terbesar agar memundurkan jam perangkat tidak menambah waktu.
        const elapsed = Math.max(Date.now() - startedAt, performance.now() - startedPerf);
        const timeRemaining = Math.max(0, Math.ceil((limitMs - elapsed) / 1000));

        let h = Math.floor(timeRemaining / 3600);
        let m = Math.floor((timeRemaining % 3600) / 60);
        let s = timeRemaining % 60;

        if (display) {
            display.innerText = `${String(h).padStart(2,'0')}:${String(m).padStart(2,'0')}:${String(s).padStart(2,'0')}`;
        }
        const remainingMinutes = timeRemaining / 60;
        const closeBtn = document.getElementById('btnCloseExam');

        if (closeBtn) {
            if (sessionData.minExitMinutes === 0 || remainingMinutes <= sessionData.minExitMinutes) {
                closeBtn.disabled = false;
                closeBtn.classList.remove('opacity-50', 'cursor-not-allowed');
                closeBtn.classList.add('hover:bg-indigo-700', 'active:scale-95');
            } else {
                closeBtn.disabled = true;
                closeBtn.classList.add('opacity-50', 'cursor-not-allowed');
                closeBtn.classList.remove('hover:bg-indigo-700', 'active:scale-95');
            }
        }

        if (timeRemaining <= 0) {
            clearInterval(timerInterval);
            tampilkanModalWaktuHabis();
        }
    };

    timerInterval = setInterval(tick, 1000);
    tick();
}

function zoomExam(type) {
    const iframe = document.getElementById('examIframe');
    if (!iframe) return;
    if (type === 'in' && currentZoom < 150) currentZoom += 10;
    else if (type === 'out' && currentZoom > 70) currentZoom -= 10;
    const scale = currentZoom / 100;
    iframe.style.transform = `scale(${scale})`;
    iframe.style.width = (100 / scale) + "%";
    iframe.style.height = (100 / scale) + "%";
}

function refreshExam() {
    const iframe = document.getElementById('examIframe');
    if (!iframe) return;
    const url = iframe.src;
    iframe.src = '';
    setTimeout(() => { iframe.src = url; }, 50);
}

function stopAlarm() {
    const audio = document.getElementById('alarmAudio');
    if(audio) {
        audio.pause();
        audio.currentTime = 0;
    }
}

function tampilkanModalWaktuHabis() {
    let countdown = 5;
    const timeUpModal = document.getElementById('timeUpModal');
    if (timeUpModal) timeUpModal.classList.replace('hidden', 'flex');
    const countdownText = document.getElementById('timeUpCountdown');
    if (countdownText) countdownText.innerText = countdown;

    const interval = setInterval(() => {
        countdown--;
        if (countdownText) countdownText.innerText = countdown;
        if (countdown <= 0) {
            clearInterval(interval);
            if (timeUpModal) timeUpModal.classList.replace('flex', 'hidden');
            resetExamSession('FINISHED');
        }
    }, 1000);
}

/* =====================================================
   membaca _config
   ===================================================== */
let configLoaded = { npsn: '', at: 0 };

async function loadExamConfig(onRetry) {
    const npsn = String(sessionData.npsn || '').trim();

    if (!npsn) throw new Error('NPSN sekolah tidak ditemukan.');

    if (configLoaded.npsn === npsn && Date.now() - configLoaded.at < CONFIG_MAX_AGE_MS) return;

    const { data, error } = await withRetry(() => db
        .from('_config')
        .select('school_npsn, key, value')
        .in('school_npsn', [npsn, 'GLOBAL']), onRetry);

    if (error) throw error;

    const config = {};

    // GLOBAL sebagai konfigurasi dasar.
    (data || []).forEach(row => {
        if (String(row.school_npsn).toUpperCase() === 'GLOBAL') {
            config[String(row.key).toLowerCase()] = String(row.value).trim();
        }
    });

    // Konfigurasi sekolah menimpa GLOBAL.
    (data || []).forEach(row => {
        if (String(row.school_npsn).trim() === npsn) {
            config[String(row.key).toLowerCase()] = String(row.value).trim();
        }
    });

    const bool = (value, fallback) => {
        if (value == null || value === '') return fallback;
        return String(value).trim().toUpperCase() === 'TRUE';
    };

    sessionData.allow_multi_device =
        bool(config.allow_multi_device, false);

    sessionData.auto_kick_enabled =
        bool(config.auto_kick_enabled, false);

    sessionData.heartbeat_enabled =
        bool(config.heartbeat_enabled, true);

    sessionData.max_violation =
        String(config.max_violation || 'UNLIMITED').toUpperCase();

    sessionData.minExitMinutes =
        Math.max(0, parseInt(config.min_exit_minutes || '0', 10) || 0);

    configLoaded = { npsn, at: Date.now() };

    console.log('CONFIG AKTIF:', {
        npsn,
        allow_multi_device: sessionData.allow_multi_device,
        auto_kick_enabled: sessionData.auto_kick_enabled,
        max_violation: sessionData.max_violation
    });
}

function getSmartExamDeviceId() {
    let deviceId = localStorage.getItem('smartExam_device_id');

    if (!deviceId) {
        deviceId = crypto.randomUUID();
        localStorage.setItem('smartExam_device_id', deviceId);
    }

    return deviceId;
}
/* =====================================================
   HEARTBEAT & SESSION MANAGEMENT (SUPABASE UPSERT)
   ===================================================== */
// sessions: semua sesi siswa ini yang baru saja dibaca dari database.
async function recordSessionToSupabase(status, sessions) {
    sessionData.lastSessionError = '';

    try {
        const deviceId = getSmartExamDeviceId();

        const deviceInfo = [
            `device_id=${deviceId}`,
            navigator.platform || 'Unknown',
            navigator.userAgent || 'Unknown'
        ].join(' | ');

        if (!sessionData.allow_multi_device) {
            const otherDevice = sessions.filter(isOpenSession).some(row => {
                const match = String(row.device_info || '')
                    .match(/device_id=([^\s|]+)/i);

                // Sesi lama tanpa device_id dianggap berbeda
                // agar tidak otomatis mengambil alih sesi aktif.
                if (!match) return true;

                return match[1] !== deviceId;
            });

            if (otherDevice) {
                handleSessionExpired(
                    'Akun ini sedang digunakan pada perangkat lain.'
                );
                return false;
            }
        }

        // Aman diulang: baris yang sudah tersimpan hanya diperbarui.
        const { data: saved, error } = await withRetry(() => db
            .from('exam_sessions')
            .upsert({
                school_npsn: sessionData.npsn,
                student_nisn: sessionData.nisn,
                student_name: sessionData.student_name,
                student_class: sessionData.student_class,
                room_name: sessionData.room_name || null,
                exam_id: String(sessionData.exam_id),
                subject: sessionData.subject,
                status,
                device_info: deviceInfo,
                last_seen: new Date().toISOString()
            }, {
                onConflict: 'student_nisn,exam_id'
            })
            .select('created_at')
            .maybeSingle(), showServerBusy);

        if (error) throw error;

        // Penanda sesi ini. Sesi baru setelah direset punya created_at berbeda.
        sessionData.session_created_at = saved?.created_at || '';

        return true;

    } catch (err) {
        console.error('Gagal menyimpan/memeriksa sesi:', err);
        sessionData.lastSessionError = String(err?.message || '');
        return false;
    }
}
// Setiap 30 detik memeriksa apakah sesi masih ada, dan setiap 60 detik
// memperbarui statusnya. Sesi tidak dibuat ulang: jika proktor meresetnya,
// siswa dikeluarkan.
function startHeartbeat() {
    if (sessionData.heartbeatInterval) {
        clearInterval(sessionData.heartbeatInterval);
    }

    let ticks = 0;

    sessionData.heartbeatInterval = setInterval(async () => {
        if (!isExamActive) return;

        ticks += 1;
        const examId = String(sessionData.exam_id);
        const createdAt = sessionData.session_created_at;
        const updating = sessionData.heartbeat_enabled && ticks % 2 === 0;
        let query = db.from('exam_sessions');

        if (updating) {
            const isFullscreen =
                !!document.fullscreenElement ||
                !!document.webkitFullscreenElement;
            const away = document.hidden || (!isIOS && !isFullscreen);

            query = query.update({
                status: away ? 'AWAY' : 'ONLINE',
                last_seen: new Date().toISOString()
            });
        } else {
            query = query.select('device_info');
        }

        query = query
            .eq('school_npsn', sessionData.npsn)
            .eq('student_nisn', sessionData.nisn)
            .eq('exam_id', examId);
        if (createdAt) query = query.eq('created_at', createdAt);
        if (updating) query = query.select('device_info');

        const { data, error } = await query;

        // Gangguan koneksi atau sesi yang sudah ditutup bukan tanda reset.
        if (error) {
            console.error('Gagal memeriksa sesi:', error);
            return;
        }

        // Ujian bisa sudah selesai atau berganti selama menunggu jawaban.
        if (!isExamActive || String(sessionData.exam_id) !== examId) return;

        if (data.length === 0) {
            handleSessionExpired(
                'Sesi Anda direset oleh proktor. Silakan login kembali.',
                'Sesi Direset'
            );
            return;
        }

        const device = String(data[0].device_info || '').match(/device_id=([^\s|]+)/i);

        if (!sessionData.allow_multi_device && device && device[1] !== getSmartExamDeviceId()) {
            handleSessionExpired('Akun ini sedang digunakan pada perangkat lain.');
        }
    }, 30000);
}

function handleSessionExpired(message, title = 'Akses Ditolak') {
    if (sessionData.heartbeatInterval) clearInterval(sessionData.heartbeatInterval);
    if (timerInterval) clearInterval(timerInterval);
    isExamActive = false;
    const iframe = document.getElementById('examIframe');
    if (iframe) iframe.src = "about:blank";

    showSecurityModal({
        title,
        subtitle: "Sesi ujian dihentikan.",
        message: message,
        icon: "fa-ban"
    });
}

/* =====================================================
   WAKELOCK & FULLSCREEN LOGIC (iOS COMPATIBLE)
   ===================================================== */
async function aktifkanWakeLock() {
    if ('wakeLock' in navigator) {
        try { sessionData.wakeLock = await navigator.wakeLock.request('screen'); } 
        catch (err) { console.log("WakeLock gagal:", err); }
    }
}

document.addEventListener("visibilitychange", async () => {
    if (sessionData.wakeLock !== null && document.visibilityState === "visible") {
        try { sessionData.wakeLock = await navigator.wakeLock.request('screen'); } catch (err) {}
    }
});

async function enterFullscreen() {
    try {
        const el = document.documentElement;
        if (el.requestFullscreen) { await el.requestFullscreen(); } 
        else if (el.webkitRequestFullscreen) { await el.webkitRequestFullscreen(); }
        return true;
    } catch (err) { return false; }
}

document.addEventListener("fullscreenchange", () => {
    if (document.fullscreenElement) { aktifkanWakeLock(); }
});

function leaveFullscreen() {
    if (document.fullscreenElement) {
        document.exitFullscreen().catch(() => {});
    }
}

/* =====================================================
   SECURITY & VIOLATION LOGIC
   ===================================================== */

/* =====================================================
   1. INISIALISASI VARIABEL KEAMANAN
   ===================================================== */

let iosViolationTimeout = null;
let iosHiddenAt = null;
let violationProcessing = false;


/* =====================================================
   2. FUNGSI BANTUAN: MEMBERSIHKAN STATUS SAAT KEMBALI
   ===================================================== */

function resetIosViolationState() {
    if (iosViolationTimeout) {
        clearTimeout(iosViolationTimeout);
        iosViolationTimeout = null;
    }

    iosHiddenAt = null;
    stopAlarm();
}


/* =====================================================
   3. DETEKSI KEHILANGAN FOKUS (BLUR)
   KHUSUS NON-iOS
   ===================================================== */

window.addEventListener('blur', () => {
    if (!isExamActive || window.isForceClosing) return;

    // Blur iOS diabaikan karena Safari sensitif
    // terhadap interaksi keyboard dan dropdown.
    if (isIOS) return;

    setTimeout(() => {
        if (
            isExamActive &&
            !window.isForceClosing &&
            !document.hasFocus() &&
            document.visibilityState === 'visible'
        ) {
            triggerViolation('Keluar dari Layar (1)');
        }
    }, 300);
});


/* =====================================================
   4. DETEKSI KEMBALI KE HALAMAN UJIAN
   ===================================================== */

function handleExamReturn() {
    if (!isExamActive || window.isForceClosing) return;

    // Pastikan halaman benar-benar sudah terlihat.
    if (document.visibilityState !== 'visible') return;

    if (isIOS && iosHiddenAt !== null) {
        const hiddenDuration = Date.now() - iosHiddenAt;

        resetIosViolationState();

        // Pelanggaran hanya jika meninggalkan ujian
        // selama minimal 8 detik.
        if (hiddenDuration >= 8000) {
            triggerViolation('Pindah Tab (iOS)');
        }

        return;
    }

    stopAlarm();
}

window.addEventListener('focus', handleExamReturn);
window.addEventListener('pageshow', handleExamReturn);


/* =====================================================
   5. DETEKSI PERPINDAHAN TAB / APLIKASI
   ===================================================== */

document.addEventListener('visibilitychange', () => {
    if (!isExamActive || window.isForceClosing) return;

    if (document.visibilityState === 'hidden') {

        if (isIOS) {

            // Catat waktu pertama kali halaman tersembunyi.
            // Tidak langsung memberi alarm atau lock screen.
            if (iosHiddenAt === null) {
                iosHiddenAt = Date.now();
            }

            // Timer cadangan. Jika halaman masih hidden
            // setelah 8 detik, catat pelanggaran.
            if (!iosViolationTimeout) {
                iosViolationTimeout = setTimeout(() => {

                    if (
                        isExamActive &&
                        !window.isForceClosing &&
                        document.visibilityState === 'hidden' &&
                        iosHiddenAt !== null &&
                        Date.now() - iosHiddenAt >= 8000
                    ) {
                        iosHiddenAt = null;
                        iosViolationTimeout = null;

                        triggerViolation('Pindah Tab (iOS)');
                    }

                }, 8000);
            }

        } else {

            // Non-iOS tetap menggunakan deteksi langsung.
            triggerViolation('Pindah Tab (2)');

        }

    } else {

        // Halaman kembali terlihat.
        handleExamReturn();

    }
});


/* =====================================================
   6. DETEKSI PAGEHIDE KHUSUS iOS
   ===================================================== */

if (isIOS) {
    window.addEventListener('pagehide', () => {
        if (!isExamActive || window.isForceClosing) return;

        if (iosHiddenAt === null) {
            iosHiddenAt = Date.now();
        }

        // Jangan langsung menganggap pagehide sebagai pelanggaran.
        // Pemeriksaan dilakukan saat halaman kembali aktif.
    });
}


/* =====================================================
   7. DETEKSI KELUAR FULLSCREEN
   KHUSUS NON-iOS
   ===================================================== */

document.addEventListener('fullscreenchange', () => {
    if (isIOS) return;

    setTimeout(() => {
        if (
            isExamActive &&
            !window.isForceClosing &&
            !document.fullscreenElement &&
            document.visibilityState === 'visible'
        ) {
            triggerViolation('Keluar dari Layar (1)');

            const lockScreen = document.getElementById('lockScreen');

            if (lockScreen) {
                lockScreen.classList.remove('hidden');
                lockScreen.classList.add('flex');
            }
        }
    }, 300);
});


/* =====================================================
   8. FUNGSI UTAMA PENCATATAN PELANGGARAN
   ===================================================== */

async function triggerViolation(type) {
    if (!isExamActive || window.isForceClosing || violationProcessing) return;

    const now = Date.now();

    if (now - lastViolationTime < violationCooldown) return;

    lastViolationTime = now;
    violationProcessing = true;

    const audio = document.getElementById('alarmAudio');

    if (audio) {
        audio.play().catch(() => {});
    }

    // Tampilkan lock screen ketika pelanggaran terkonfirmasi.
    const lockScreen = document.getElementById('lockScreen');

    if (lockScreen) {
        lockScreen.classList.remove('hidden');
        lockScreen.classList.add('flex');
    }

    const normalized = String(type || '').toUpperCase();

    const violationName =
        normalized.includes('PINDAH TAB') ||
        normalized.includes('MINIMIZE')
            ? 'Pindah Tab'
            : 'Keluar Mode Ujian';

    try {

        // Ambil jumlah pelanggaran sebelumnya.
        const { count, error: countError } = await db
            .from('exam_violations')
            .select('id', { count: 'exact', head: true })
            .eq('school_npsn', sessionData.npsn)
            .eq('student_nisn', sessionData.nisn)
            .eq('exam_id', String(sessionData.exam_id));

        if (countError) throw countError;

        const number = (Number(count) || 0) + 1;

        // Periksa batas maksimal pelanggaran.
        const limitText = String(sessionData.max_violation)
            .trim()
            .toUpperCase();

        const limit = Number(limitText);

        const blocked =
            sessionData.auto_kick_enabled &&
            limitText !== 'UNLIMITED' &&
            Number.isFinite(limit) &&
            limit > 0 &&
            number >= limit;

        // Simpan catatan pelanggaran.
        const { error: insertError } = await db
            .from('exam_violations')
            .insert([{
                school_npsn: sessionData.npsn,
                student_nisn: sessionData.nisn,
                student_name: sessionData.student_name,
                student_class: sessionData.student_class || null,
                student_room: sessionData.room_name || null,
                exam_id: String(sessionData.exam_id),
                subject: sessionData.subject || '',
                violation_type: `(${number}) ${violationName}`,
                action_taken: blocked ? 'BLOCKED' : 'WARNING'
            }]);

        if (insertError) throw insertError;

        console.log('PELANGGARAN:', {
            number,
            limit,
            auto_kick: sessionData.auto_kick_enabled,
            blocked
        });

        // Jika batas maksimal tercapai, blokir akun.
        if (blocked) {

            const { error: sessionError } = await db
                .from('exam_sessions')
                .update({
                    status: 'BLOCKED',
                    last_seen: new Date().toISOString()
                })
                .eq('school_npsn', sessionData.npsn)
                .eq('student_nisn', sessionData.nisn)
                .eq('exam_id', String(sessionData.exam_id));

            if (sessionError) throw sessionError;

            const { error: studentError } = await db
                .from('students')
                .update({ account_status: 'INACTIVE' })
                .eq('school_npsn', sessionData.npsn)
                .eq('nisn', sessionData.nisn);

            if (studentError) {
                console.error('Gagal menonaktifkan akun:', studentError);
            }

            handleSessionExpired(
                `Batas maksimal ${limit} pelanggaran telah tercapai. Akun dinonaktifkan.`
            );
        }

    } catch (err) {

        console.error('Gagal mencatat pelanggaran:', err);
        showNotif('Gagal menyimpan data pelanggaran.', 'error');

    } finally {

        violationProcessing = false;

    }
}


/* =====================================================
   9. FUNGSI KEMBALI KE FULLSCREEN / MELANJUTKAN UJIAN
   ===================================================== */

async function kembaliKeFullscreen() {
    const success = await enterFullscreen();

    if (success || isIOS) {

        // Pertahankan fungsi Wake Lock yang sudah ada.
        aktifkanWakeLock();

        const lockScreen = document.getElementById('lockScreen');

        if (lockScreen) {
            lockScreen.classList.add('hidden');
            lockScreen.classList.remove('flex');
        }

        resetIosViolationState();
    }
}

/* =====================================================
   SECURITY MODAL & SESSION TERMINATION
   ===================================================== */
function showSecurityModal({title = "Keamanan Sistem", subtitle = "Aktivitas tidak valid.", message = "Sesi ujian ditutup.", icon = "fa-shield-halved"}) {
    if (window.isForceClosing) return;
    window.isForceClosing = true;

    const iconEl = document.getElementById('securityModalIcon');
    if (iconEl) iconEl.className = `fas ${icon} text-white text-4xl`;
    const titleEl = document.getElementById('securityModalTitle');
    if (titleEl) titleEl.innerText = title;
    const subtitleEl = document.getElementById('securityModalSubtitle');
    if (subtitleEl) subtitleEl.innerText = subtitle;
    const msgEl = document.getElementById('securityModalMessage');
    if (msgEl) msgEl.innerText = message;

    const modal = document.getElementById('securityModal');
    if (modal) {
        modal.classList.remove('hidden');
        modal.classList.add('flex');
    }

    setTimeout(() => {
        resetExamSession();
        if (modal) {
            modal.classList.remove('flex');
            modal.classList.add('hidden');
        }
        window.isForceClosing = false;
    }, 5000);
}

/* =====================================================
   EXIT MODAL & RESET SYSTEM
   ===================================================== */
function closeExam() {
    const modalExit = document.getElementById('modalExit');
    if (modalExit) modalExit.classList.replace('hidden', 'flex');
    const exitInput = document.getElementById('exitTokenInput');
    if (exitInput) exitInput.value = "";
    const errorMsg = document.getElementById('exitErrorMsg');
    if (errorMsg) errorMsg.classList.add('hidden');
    setTimeout(() => exitInput?.focus(), 300);
}

function tutupModalExit() {
    const modalExit = document.getElementById('modalExit');
    if (modalExit) modalExit.classList.replace('flex', 'hidden');
    const stepToken = document.getElementById('stepToken');
    if (stepToken) stepToken.classList.add('hidden');
    const stepConf = document.getElementById('stepConfirmation');
    if (stepConf) stepConf.classList.remove('hidden');
    
    const btnExit = document.getElementById('btnFinalExit');
    if (btnExit) {
        btnExit.disabled = false;
        btnExit.innerHTML = 'KELUAR';
    }
    
    const btnSubmit = document.getElementById('btnCloseExam');
    if (btnSubmit) {
        btnSubmit.disabled = false;
        btnSubmit.innerHTML = 'SAYA SUDAH SUBMIT';
    }

    const exitInput = document.getElementById('exitTokenInput');
    if (exitInput) exitInput.value = "";
    const errorMsg = document.getElementById('exitErrorMsg');
    if (errorMsg) errorMsg.classList.add('hidden');
}

function goToTokenStep(e) {
    if (e) { 
        e.preventDefault(); 
        e.stopPropagation(); 
    }
    const btn = document.getElementById('btnCloseExam');
    if (btn) {
        btn.disabled = true;
        btn.innerHTML = '<i class="fas fa-spinner fa-spin mr-1"></i> MEMPROSES...';
    }
    setTimeout(() => {
        const stepConf = document.getElementById('stepConfirmation');
        if (stepConf) stepConf.classList.add('hidden');
        const stepToken = document.getElementById('stepToken');
        if (stepToken) stepToken.classList.remove('hidden');
        const tokenInput = document.getElementById('exitTokenInput');
        if (tokenInput) { tokenInput.value = ""; tokenInput.focus(); }
        if (btn) { btn.innerHTML = 'SAYA SUDAH SUBMIT'; btn.disabled = false; }
    }, 200);
}

async function konfirmasiKeluar(e) {
    if (e) {
        e.preventDefault();
        e.stopPropagation();
    }

    const inputUser = document
        .getElementById('exitTokenInput')
        ?.value.trim().toUpperCase() || '';

    const tokenSistem = String(sessionData.exit_token || '')
        .trim().toUpperCase();

    const btnExit = document.getElementById('btnFinalExit');

    if (!inputUser) {
        const errorMsg = document.getElementById('exitErrorMsg');
        if (errorMsg) errorMsg.classList.remove('hidden');

        document.getElementById('exitTokenInput')?.focus();
        return;
    }

    if (inputUser !== tokenSistem || !tokenSistem) {
        const errorMsg = document.getElementById('exitErrorMsg');
        if (errorMsg) errorMsg.classList.remove('hidden');

        const tokenInput = document.getElementById('exitTokenInput');

        if (tokenInput) {
            tokenInput.value = '';
            tokenInput.focus();
        }

        return;
    }

    if (btnExit) {
        btnExit.disabled = true;
        btnExit.innerHTML =
            '<i class="fas fa-circle-notch fa-spin mr-1"></i> KELUAR...';
    }

    // Status selesai harus tersimpan sebelum data sesi dibersihkan.
    const saved = await saveSessionStatus('FINISHED');

    if (!saved) {
        showNotif('Gagal menyimpan. Periksa koneksi, lalu tekan KELUAR lagi.', 'error');
        if (btnExit) {
            btnExit.disabled = false;
            btnExit.innerHTML = 'KELUAR';
        }
        return;
    }

    await resetExamSession();
}

async function saveSessionStatus(status) {
    try {
        const { error } = await withRetry(() => db
            .from('exam_sessions')
            .update({
                status,
                last_seen: new Date().toISOString()
            })
            .eq('student_nisn', sessionData.nisn)
            .eq('exam_id', sessionData.exam_id), null, [1000, 2000, 4000]);

        // Sesi yang sudah ditutup di database tidak perlu disimpan ulang.
        if (error && !String(error.message).includes('Sesi ujian sudah ditutup')) {
            throw error;
        }
        return true;
    } catch (err) {
        console.error('Gagal memperbarui status sesi:', err);
        return false;
    }
}

/* =====================================================
   RESET SESSION SETELAH KELUAR UJIAN
   ===================================================== */

async function resetExamSession(finalStatus = null) {
    const currentExamId = sessionData.exam_id;

    // Perbarui status jika memang diminta.
    // Tanpa parameter, status database tidak diubah.
    if (
        finalStatus &&
        currentExamId &&
        sessionData.nisn
    ) {
        if (!(await saveSessionStatus(finalStatus))) {
            showNotif('Status sesi gagal diperbarui.', 'error');
        }
    }

    isExamActive = false;
    sessionStorage.removeItem('smartExam_sedangUjian');
    window.isForceClosing = false;
    violationProcessing = false;

    if (sessionData.heartbeatInterval) {
        clearInterval(sessionData.heartbeatInterval);
        sessionData.heartbeatInterval = null;
    }

    if (timerInterval) {
        clearInterval(timerInterval);
        timerInterval = null;
    }

    if (iosViolationTimeout) {
        clearTimeout(iosViolationTimeout);
        iosViolationTimeout = null;
    }

    stopAlarm();

    // Bagian pelepasan Wake Lock dipertahankan.
    if (sessionData.wakeLock) {
        sessionData.wakeLock.release().catch(() => {});
        sessionData.wakeLock = null;
    }

    if (document.fullscreenElement) {
        document.exitFullscreen().catch(() => {});
    }

    const iframe = document.getElementById('examIframe');
    if (iframe) iframe.src = 'about:blank';

    const examWrapper = document.getElementById('examWrapper');
    if (examWrapper) {
        examWrapper.classList.replace('flex', 'hidden');
    }

   // Tutup layar ujian terkunci agar halaman login terlihat kembali.
   const lockScreen = document.getElementById('lockScreen');
   if (lockScreen) {
    lockScreen.classList.add('hidden');
    lockScreen.classList.remove('flex');
   }

    const studentSection = document.getElementById('studentSection');
    if (studentSection) studentSection.classList.add('hidden');

    const mainLoginCard = document.getElementById('mainLoginCard');
    if (mainLoginCard) mainLoginCard.classList.remove('hidden');

    const examTimer = document.getElementById('examTimer');
    if (examTimer) examTimer.innerText = '00:00:00';

    const exitTokenInput = document.getElementById('exitTokenInput');
    if (exitTokenInput) exitTokenInput.value = '';

    currentZoom = 100;
    correctToken = '';
    examLink = '';

    sessionData.exam_id = '';
    sessionData.subject = '';
    sessionData.exit_token = '';

    tutupModalExit();

    const remember = document.getElementById('rememberId')?.checked;

    if (!remember) {
        localStorage.removeItem('smartExam_id');
        localStorage.removeItem('smartExam_npsn');
        localStorage.removeItem('smartExam_schoolName');

        const studentIdElem = document.getElementById('studentId');
        if (studentIdElem) studentIdElem.value = '';

        const schoolSearchInput =
            document.getElementById('schoolSearchInput');

        if (schoolSearchInput) schoolSearchInput.value = '';

        const selectedNpsnValue =
            document.getElementById('selectedNpsnValue');

        if (selectedNpsnValue) selectedNpsnValue.value = '';

    } else {
        const nisnVal = document.getElementById('studentId')?.value;
        const npsnVal = document.getElementById('selectedNpsnValue')?.value;
        const schoolVal = document.getElementById('schoolSearchInput')?.value;

        if (nisnVal) localStorage.setItem('smartExam_id', nisnVal);
        if (npsnVal) localStorage.setItem('smartExam_npsn', npsnVal);
        if (schoolVal) localStorage.setItem('smartExam_schoolName', schoolVal);
    }
}
/* =====================================================
   SCHOOL AUTOCOMPLETE (MULTI-SCHOOL)
   ===================================================== */
// role: 'student', 'teacher', atau '' untuk kembali ke pilihan peran.
function switchLoginRole(role) {
    const show = (id, visible) => document.getElementById(id)?.classList.toggle('hidden', !visible);
    show('rolePicker', !role);
    show('roleBar', !!role);
    show('loginSection', role === 'student');
    show('teacherLoginSection', role === 'teacher');

    const label = document.getElementById('roleLabel');
    if (label) label.textContent = role === 'teacher' ? 'Guru / Admin Sekolah' : 'Siswa';

    // Hanya peran siswa yang diingat, supaya komputer lab tidak terbuka di login guru.
    if (role === 'student') localStorage.setItem('smartExam_role', 'student');
    else if (!role) localStorage.removeItem('smartExam_role');

    // Alamat mengikuti pilihan agar muat ulang tetap di form yang sama.
    const hash = { student: '#siswa', teacher: '#guru' }[role] || '';
    history.replaceState(history.state, '', location.pathname + location.search + hash);

    if (role === 'student') loadSchoolOptions();
}

// Urutan: tautan langsung (#siswa / #guru), pilihan terakhir di perangkat ini, lalu pilihan peran.
function openRoleFromAddress() {
    const fromHash = { '#siswa': 'student', '#guru': 'teacher' }[location.hash];
    const remembered = localStorage.getItem('smartExam_role') || localStorage.getItem('smartExam_id');
    switchLoginRole(fromHash || (remembered ? 'student' : ''));
}

window.addEventListener('hashchange', openRoleFromAddress);

window.allSchoolsData = null; // null = belum dimuat
let schoolsRequest = null;

// Daftar sekolah baru diminta saat form siswa dibuka, dan cukup sekali.
function loadSchoolOptions() {
    if (window.allSchoolsData || schoolsRequest) return;
    schoolsRequest = fetchSchoolOptions().finally(() => { schoolsRequest = null; });
}

async function fetchSchoolOptions() {
    try {
        const { data: schools, error } = await withRetry(() => db
            .from('schools')
            .select('npsn, school_name')
            .eq('is_active', true));

        if (error) throw error;
        window.allSchoolsData = schools || [];
    } catch (err) {
        console.error("Gagal memuat daftar sekolah:", err);
    }

    // Siswa sudah terlanjur mengetik sebelum daftar tiba.
    const typed = document.getElementById('schoolSearchInput')?.value;
    const chosen = document.getElementById('selectedNpsnValue')?.value;
    if (!typed || chosen) return;
    if (window.allSchoolsData) filterSchools(typed);
    else showSchoolMessage('Daftar sekolah gagal dimuat. Periksa koneksi, lalu ketik lagi.');
}

function showSchoolMessage(text) {
    const dropdown = document.getElementById('schoolDropdown');
    if (!dropdown) return;
    dropdown.innerHTML = `<div class="p-3 text-xs text-slate-500 font-semibold text-center">${escapeHtml(text)}</div>`;
    dropdown.classList.remove('hidden');
}

function filterSchools(keyword) {
    const dropdown = document.getElementById('schoolDropdown');
    const hiddenNpsn = document.getElementById('selectedNpsnValue');
    
    if (hiddenNpsn) hiddenNpsn.value = ""; 

    if (!keyword || keyword.trim() === "") {
        if (dropdown) {
            dropdown.classList.add('hidden');
            dropdown.innerHTML = '';
        }
        return;
    }

    if (!window.allSchoolsData) {
        showSchoolMessage('Memuat daftar sekolah...');
        loadSchoolOptions();
        return;
    }

    const searchLower = keyword.toLowerCase();
    const filtered = window.allSchoolsData.filter(s => 
        s.school_name.toLowerCase().includes(searchLower) || s.npsn.includes(searchLower)
    );

    if (dropdown) {
        dropdown.innerHTML = '';

        if (filtered.length === 0) {
            dropdown.innerHTML = `
                <div class="p-3 text-xs text-rose-500 font-semibold text-center bg-rose-50/50">
                    <i class="fas fa-triangle-exclamation mr-1"></i> Sekolah tidak ditemukan dalam database
                </div>`;
        } else {
            filtered.forEach(school => {
                const item = document.createElement('div');
                item.className = "px-4 py-2.5 text-xs text-slate-700 font-medium hover:bg-purple-50 hover:text-purple-700 cursor-pointer border-b border-slate-50 last:border-none transition-colors";
                item.innerHTML = `${escapeHtml(school.school_name)} <span class="text-slate-400 font-normal">(${escapeHtml(school.npsn)})</span>`;
                
                item.onclick = () => {
                    document.getElementById('schoolSearchInput').value = `${school.school_name} (${school.npsn})`;
                    if (hiddenNpsn) hiddenNpsn.value = school.npsn;
                    dropdown.classList.add('hidden');
                };
                dropdown.appendChild(item);
            });
        }
        dropdown.classList.remove('hidden');
    }
}

document.addEventListener('click', (e) => {
    const inputElem = document.getElementById('schoolSearchInput');
    const dropdownElem = document.getElementById('schoolDropdown');
    if (inputElem && dropdownElem && !inputElem.contains(e.target) && !dropdownElem.contains(e.target)) {
        dropdownElem.classList.add('hidden');
    }
});

/* =====================================================
   KEMBALI KE HALAMAN LOGIN UTAMA (DARI DASHBOARD SISWA)
   ===================================================== */
function logoutToLogin() {
    // Reset variabel sesi penting
    sessionData.npsn = "";
    sessionData.nisn = "";
    sessionData.student_name = "";
    sessionData.exam_id = "";
    sessionData.exit_token = "";

    // Sembunyikan section dashboard siswa
    const studentSection = document.getElementById('studentSection');
    if (studentSection) {
        studentSection.classList.add('hidden');
    }

    // Tampilkan kembali card login utama
    const mainLoginCard = document.getElementById('mainLoginCard');
    if (mainLoginCard) {
        mainLoginCard.classList.remove('hidden');
    }

    // Kosongkan kontainer daftar ujian agar tidak menumpuk
    const examContainer = document.getElementById('examContainer');
    if (examContainer) {
        examContainer.innerHTML = '';
    }

    // Cek status checkbox 'Ingat ID saya'
    const remember = document.getElementById('rememberId')?.checked;

    if (!remember) { 
        localStorage.removeItem('smartExam_id'); 
        localStorage.removeItem('smartExam_npsn');
        localStorage.removeItem('smartExam_schoolName');

        const studentIdElem = document.getElementById('studentId');
        if (studentIdElem) studentIdElem.value = ""; 

        const schoolSearchInput = document.getElementById('schoolSearchInput');
        if (schoolSearchInput) schoolSearchInput.value = "";

        const selectedNpsnValue = document.getElementById('selectedNpsnValue');
        if (selectedNpsnValue) selectedNpsnValue.value = "";
    } else {
        const nisnVal = document.getElementById('studentId')?.value;
        const npsnVal = document.getElementById('selectedNpsnValue')?.value;
        const schoolVal = document.getElementById('schoolSearchInput')?.value;

        if (nisnVal) localStorage.setItem('smartExam_id', nisnVal);
        if (npsnVal) localStorage.setItem('smartExam_npsn', npsnVal);
        if (schoolVal) localStorage.setItem('smartExam_schoolName', schoolVal);
    }

    showNotif('Kembali ke menu login', 'info');
}

openRoleFromAddress();
