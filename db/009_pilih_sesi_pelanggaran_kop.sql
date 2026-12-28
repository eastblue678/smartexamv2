-- Dashboard guru: reset sesi terpilih, hapus pelanggaran terpilih, buka blokir, dan kop berita acara.
-- Jalankan sekali di SQL Editor, setelah 007 (008 boleh dilewati). Aman dijalankan ulang.
-- Tidak mengubah struktur tabel dan tidak menghapus data saat dijalankan.
--
-- Aturan:
--   * Buka blokir      : siswa aktif lagi, SEMUA pelanggaran dan sesinya dihapus.
--   * Reset sesi       : hanya sesi terpilih yang dihapus. Status blokir tidak berubah.
--   * Hapus pelanggaran: hanya yang terpilih. Jika pelanggaran siswa terblokir habis,
--                        siswa aktif lagi dan sesi yang diblokir dihapus.
begin;

-- blocked = diblokir sistem karena pelanggaran, bukan dinonaktifkan manual oleh guru.
create or replace function public.guru_list_students() returns json
language sql stable security definer set search_path = '' as $$
  select coalesce(json_agg(x order by x.class_name, x.full_name), '[]'::json) from (
    select nisn, full_name, class_name, room_name, grade_level, description, account_status,
      nisn in (select m.student_nisn from public.exam_sessions m
               where m.school_npsn = public.guru_npsn() and m.status = 'BLOCKED' and m.student_nisn is not null)
      or (account_status = 'INACTIVE'
          and nisn in (select v.student_nisn from public.exam_violations v
                       where v.school_npsn = public.guru_npsn() and v.action_taken = 'BLOCKED' and v.student_nisn is not null)
      ) as blocked
    from public.students where school_npsn = public.guru_npsn()) x
$$;

-- ---------- Buka blokir ----------

create or replace function public.guru_unblock_students(p_nisns text[]) returns int
language plpgsql security definer set search_path = '' as $$
declare
  v_npsn text := public.guru_npsn();
  v_count int;
begin
  perform public.guru_require(v_npsn, 'reset_session');
  update public.students set account_status = 'ACTIVE'
  where school_npsn = v_npsn and nisn = any (p_nisns);
  get diagnostics v_count = row_count;
  delete from public.exam_violations where school_npsn = v_npsn and student_nisn = any (p_nisns);
  delete from public.exam_sessions where school_npsn = v_npsn and student_nisn = any (p_nisns);
  return v_count;
end $$;

create or replace function public.guru_unblock_student(p_nisn text) returns void
language sql security definer set search_path = '' as $$
  select public.guru_unblock_students(array[p_nisn])
$$;

-- ---------- Reset sesi ----------

-- p_sessions: [{"nisn": "...", "exam_id": "..."}]
create or replace function public.guru_reset_session_list(p_sessions json) returns int
language plpgsql security definer set search_path = '' as $$
declare
  v_npsn text := public.guru_npsn();
  v_count int;
begin
  perform public.guru_require(v_npsn, 'reset_session');
  delete from public.exam_sessions m
  using json_to_recordset(p_sessions) as x(nisn text, exam_id text)
  where m.school_npsn = v_npsn and m.student_nisn = x.nisn and m.exam_id::text = x.exam_id;
  get diagnostics v_count = row_count;
  return v_count;
end $$;

-- p_nisn null = semua sesi sekolah.
create or replace function public.guru_reset_sessions(p_nisn text, p_exam_id text) returns int
language plpgsql security definer set search_path = '' as $$
declare
  v_npsn text := public.guru_npsn();
  v_count int;
begin
  perform public.guru_require(v_npsn, 'reset_session');
  delete from public.exam_sessions where school_npsn = v_npsn
    and (p_nisn is null or student_nisn = p_nisn)
    and (p_exam_id is null or exam_id::text = p_exam_id);
  get diagnostics v_count = row_count;
  return v_count;
end $$;

-- ---------- Hapus pelanggaran ----------

-- p_ids null = semua pelanggaran sekolah.
create or replace function public.guru_delete_violations(p_ids text[]) returns int
language plpgsql security definer set search_path = '' as $$
declare
  v_npsn text := public.guru_npsn();
  v_nisns text[];
  v_count int;
begin
  perform public.guru_require(v_npsn, 'violations');

  -- Siswa terblokir yang pelanggarannya ikut dihapus. Harus dicari sebelum dihapus.
  select array_agg(distinct v.student_nisn) into v_nisns
  from public.exam_violations v
  where v.school_npsn = v_npsn and (p_ids is null or v.id::text = any (p_ids))
    and (exists (select 1 from public.exam_sessions m where m.school_npsn = v_npsn
                 and m.student_nisn = v.student_nisn and m.status = 'BLOCKED')
      or exists (select 1 from public.exam_violations b where b.school_npsn = v_npsn
                 and b.student_nisn = v.student_nisn and b.action_taken = 'BLOCKED'));

  delete from public.exam_violations
  where school_npsn = v_npsn and (p_ids is null or id::text = any (p_ids));
  get diagnostics v_count = row_count;

  -- Hanya yang pelanggarannya sudah habis.
  select array_agg(n) into v_nisns from unnest(v_nisns) n
  where not exists (select 1 from public.exam_violations v
                    where v.school_npsn = v_npsn and v.student_nisn = n);

  update public.students set account_status = 'ACTIVE'
  where school_npsn = v_npsn and nisn = any (v_nisns);
  delete from public.exam_sessions
  where school_npsn = v_npsn and student_nisn = any (v_nisns) and status = 'BLOCKED';
  return v_count;
end $$;

create or replace function public.guru_clear_violations() returns int
language sql security definer set search_path = '' as $$
  select public.guru_delete_violations(null)
$$;

-- ---------- Kop berita acara ----------

create or replace function public.guru_get_letterhead() returns json
language sql stable security definer set search_path = '' as $$
  select json_build_object(
    'school_name', school_name, 'education_department', education_department, 'address', address,
    -- Alamat dummy untuk login bukan kontak sekolah.
    'email', case when email like '%@smartexam.id' then null else email end,
    'website', website, 'logo_url', logo_url)
  from public.schools where npsn = public.guru_npsn()
$$;

create or replace function public.guru_save_letterhead(
  p_department text, p_address text, p_email text, p_website text, p_logo text
) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_npsn text := public.guru_npsn();
  v_logo text := nullif(trim(coalesce(p_logo, '')), '');
begin
  perform public.guru_require(v_npsn, 'violations');
  if length(concat(p_department, p_address, p_email, p_website)) > 800 then
    raise exception 'Isian kop terlalu panjang';
  end if;
  if v_logo is not null and (length(v_logo) > 300000
     or v_logo !~ '^(https://|data:image/(png|jpeg|webp);base64,)') then
    raise exception 'Logo tidak valid atau terlalu besar';
  end if;
  update public.schools set
    education_department = nullif(trim(p_department), ''), address = nullif(trim(p_address), ''),
    email = nullif(trim(p_email), ''), website = nullif(trim(p_website), ''), logo_url = v_logo
  where npsn = v_npsn;
end $$;

-- ---------- Hak akses ----------
do $$
declare
  f text;
begin
  foreach f in array array[
    'guru_list_students()', 'guru_unblock_students(text[])', 'guru_unblock_student(text)',
    'guru_reset_session_list(json)', 'guru_reset_sessions(text, text)',
    'guru_delete_violations(text[])', 'guru_clear_violations()',
    'guru_get_letterhead()', 'guru_save_letterhead(text, text, text, text, text)'
  ] loop
    execute format('revoke execute on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;

commit;
