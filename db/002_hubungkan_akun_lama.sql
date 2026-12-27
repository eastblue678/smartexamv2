-- Untuk sekolah yang dibuat sebelum ada login guru.
-- 1. Supabase > Authentication > Users > Add user: pakai email yang sama dengan
--    di tabel users, beri password baru, centang auto confirm.
-- 2. Ganti daftar NPSN di bawah, lalu jalankan.
update public.users u
set auth_id = a.id, password = null
from auth.users a
where lower(a.email) = lower(u.email)
  and u.auth_id is null
  and u.school_npsn in ('NPSN_1', 'NPSN_2', 'NPSN_3')
returning u.school_npsn, u.email;
