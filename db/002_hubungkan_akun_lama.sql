-- Untuk sekolah yang dibuat sebelum ada login guru.
-- 1. Supabase > Authentication > Users > Add user: isi email NPSN@smartexam.id
--    (contoh 12345678@smartexam.id), beri password baru, centang auto confirm.
-- 2. Ganti daftar NPSN di bawah, lalu jalankan.
update public.users u
set auth_id = a.id, email = a.email, password = null
from auth.users a
where a.email = u.school_npsn || '@smartexam.id'
  and u.auth_id is null
  and u.school_npsn in ('NPSN_1', 'NPSN_2', 'NPSN_3')
returning u.school_npsn, u.email;
