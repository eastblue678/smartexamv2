-- Dashboard guru: data siswa, jadwal ujian, pantau sesi, log pelanggaran, pengaturan ujian.
-- Jalankan sekali di SQL Editor, setelah 006. Tidak mengubah struktur tabel dan tidak menghapus data.
--
-- Semua akses dashboard guru lewat fungsi di bawah. Setiap fungsi:
--   * hanya untuk akun guru yang masuk (authenticated) dan sekolahnya sudah aktif,
--   * hanya membaca/menulis data sekolah milik akun itu,
--   * memeriksa batas dan fitur paket (tabel plans) di server, bukan di browser.
begin;

-- ---------- Pembantu ----------

-- NPSN sekolah milik akun yang sedang masuk. Gagal jika belum masuk atau belum aktif.
create function public.guru_npsn() returns text
language plpgsql stable security definer set search_path = '' as $$
declare
  v_npsn text;
begin
  select u.school_npsn into v_npsn
  from public.users u join public.schools s on s.npsn = u.school_npsn
  where u.auth_id = auth.uid()
    and coalesce(u.is_active, false) and coalesce(s.is_active, false);
  if v_npsn is null then
    raise exception 'Akun belum aktif atau belum masuk';
  end if;
  return v_npsn;
end $$;

-- Paket yang berlaku (paket berbayar yang lewat masa aktif dianggap Free).
create function public.guru_plan(p_npsn text) returns public.plans
language sql stable security definer set search_path = '' as $$
  select p.* from public.schools s
  join public.plans p on p.code =
    case when s.plan_expires_at < now() then 'free' else s.plan_type end
  where s.npsn = p_npsn
$$;

create function public.guru_require(p_npsn text, p_feature text) returns void
language plpgsql stable security definer set search_path = '' as $$
begin
  if not (p_feature = any ((public.guru_plan(p_npsn)).features)) then
    raise exception 'Fitur ini tidak tersedia di paket sekolah Anda';
  end if;
end $$;

-- ---------- Ringkasan ----------

create function public.guru_overview() returns json
language plpgsql stable security definer set search_path = '' as $$
declare
  v_npsn text := public.guru_npsn();
  v_today date := (now() at time zone 'Asia/Jakarta')::date;
begin
  return json_build_object(
    'students', (select count(*) from public.students where school_npsn = v_npsn),
    'exams', (select count(*) from public.exams where school_npsn = v_npsn),
    'exams_today', (select count(*) from public.exams where school_npsn = v_npsn
        and (start_time at time zone 'Asia/Jakarta')::date = v_today),
    'exams_running', (select count(*) from public.exams where school_npsn = v_npsn
        and now() between start_time and end_time),
    'online', (select count(*) from public.exam_sessions where school_npsn = v_npsn
        and status in ('ONLINE', 'AWAY') and last_seen > now() - interval '3 minutes'),
    'violations_today', (select count(*) from public.exam_violations where school_npsn = v_npsn
        and (created_at at time zone 'Asia/Jakarta')::date = v_today),
    'blocked', (select count(*) from public.exam_sessions where school_npsn = v_npsn and status = 'BLOCKED'),
    'today', (select coalesce(json_agg(x order by x.start_time), '[]'::json) from (
        select exam_id, subject, target_class, start_time, end_time, duration_minutes
        from public.exams where school_npsn = v_npsn
          and (start_time at time zone 'Asia/Jakarta')::date <= v_today
          and (end_time at time zone 'Asia/Jakarta')::date >= v_today
        order by start_time limit 8) x),
    'activity', (select coalesce(json_agg(a order by a.at desc), '[]'::json) from (
        (select 'violation' as kind, created_at as at, student_name as name, subject,
                violation_type as detail, action_taken as status
         from public.exam_violations where school_npsn = v_npsn
         order by created_at desc limit 8)
        union all
        (select 'session', last_seen, student_name, subject, null, status
         from public.exam_sessions where school_npsn = v_npsn
         order by last_seen desc limit 8)
        order by at desc limit 8) a)
  );
end $$;

-- ---------- Data siswa ----------

create function public.guru_list_students() returns json
language sql stable security definer set search_path = '' as $$
  select coalesce(json_agg(x order by x.class_name, x.full_name), '[]'::json) from (
    select nisn, full_name, class_name, room_name, grade_level, description, account_status
    from public.students where school_npsn = public.guru_npsn()) x
$$;

-- p_old_nisn null = tambah siswa baru.
create function public.guru_save_student(
  p_old_nisn text, p_nisn text, p_full_name text, p_class text,
  p_room text, p_grade text, p_description text
) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_npsn text := public.guru_npsn();
  v_nisn text := trim(coalesce(p_nisn, ''));
begin
  if v_nisn !~ '^[0-9A-Za-z._-]{3,30}$' then
    raise exception 'Id peserta 3-30 karakter (angka/huruf)';
  end if;
  if length(trim(coalesce(p_full_name, ''))) not between 2 and 120 then
    raise exception 'Nama siswa tidak valid';
  end if;
  if v_nisn is distinct from p_old_nisn
     and exists (select 1 from public.students where nisn = v_nisn) then
    raise exception 'Id peserta % sudah dipakai', v_nisn;
  end if;

  if p_old_nisn is null then
    if (select count(*) from public.students where school_npsn = v_npsn)
       >= (public.guru_plan(v_npsn)).max_students then
      raise exception 'Kuota siswa paket sudah penuh';
    end if;
    insert into public.students (nisn, school_npsn, full_name, class_name, room_name, grade_level, description, account_status)
    values (v_nisn, v_npsn, trim(p_full_name), nullif(trim(p_class), ''), nullif(trim(p_room), ''),
            nullif(trim(p_grade), ''), nullif(trim(p_description), ''), 'ACTIVE');
  else
    update public.students set
      nisn = v_nisn, full_name = trim(p_full_name), class_name = nullif(trim(p_class), ''),
      room_name = nullif(trim(p_room), ''), grade_level = nullif(trim(p_grade), ''),
      description = nullif(trim(p_description), '')
    where school_npsn = v_npsn and nisn = p_old_nisn;
    if not found then raise exception 'Siswa tidak ditemukan'; end if;
  end if;
end $$;

create function public.guru_delete_students(p_nisns text[]) returns int
language plpgsql security definer set search_path = '' as $$
declare
  v_npsn text := public.guru_npsn();
  v_count int;
begin
  delete from public.students where school_npsn = v_npsn and nisn = any (p_nisns);
  get diagnostics v_count = row_count;
  return v_count;
end $$;

-- Aktif/nonaktifkan akun siswa (mis. siswa pindah). Tidak menyentuh sesi ujian.
create function public.guru_set_student_status(p_nisn text, p_active boolean) returns void
language plpgsql security definer set search_path = '' as $$
begin
  update public.students set account_status = case when p_active then 'ACTIVE' else 'INACTIVE' end
  where school_npsn = public.guru_npsn() and nisn = p_nisn;
end $$;

-- p_rows: [{nisn, full_name, class_name, room_name, description}]. Id yang sudah ada di
-- sekolah ini diperbarui; Id milik sekolah lain dilewati.
create function public.guru_import_students(p_rows json, p_grade text) returns json
language plpgsql security definer set search_path = '' as $$
declare
  v_npsn text := public.guru_npsn();
  v_max int;
  v_row json;
  v_nisn text;
  v_added int := 0;
  v_updated int := 0;
  v_skipped int := 0;
begin
  perform public.guru_require(v_npsn, 'import_students');
  v_max := (public.guru_plan(v_npsn)).max_students;
  if json_array_length(p_rows) > 2000 then raise exception 'Maksimal 2000 baris sekali impor'; end if;

  for v_row in select * from json_array_elements(p_rows) loop
    v_nisn := trim(coalesce(v_row->>'nisn', ''));
    if v_nisn !~ '^[0-9A-Za-z._-]{3,30}$' or length(trim(coalesce(v_row->>'full_name', ''))) < 2 then
      v_skipped := v_skipped + 1;
    elsif exists (select 1 from public.students where nisn = v_nisn and school_npsn = v_npsn) then
      update public.students set full_name = trim(v_row->>'full_name'),
        class_name = nullif(trim(v_row->>'class_name'), ''), room_name = nullif(trim(v_row->>'room_name'), ''),
        description = nullif(trim(v_row->>'description'), ''), grade_level = nullif(trim(p_grade), '')
      where nisn = v_nisn and school_npsn = v_npsn;
      v_updated := v_updated + 1;
    elsif exists (select 1 from public.students where nisn = v_nisn)
       or (select count(*) from public.students where school_npsn = v_npsn) >= v_max then
      v_skipped := v_skipped + 1;
    else
      insert into public.students (nisn, school_npsn, full_name, class_name, room_name, grade_level, description, account_status)
      values (v_nisn, v_npsn, trim(v_row->>'full_name'), nullif(trim(v_row->>'class_name'), ''),
              nullif(trim(v_row->>'room_name'), ''), nullif(trim(p_grade), ''),
              nullif(trim(v_row->>'description'), ''), 'ACTIVE');
      v_added := v_added + 1;
    end if;
  end loop;
  return json_build_object('added', v_added, 'updated', v_updated, 'skipped', v_skipped);
end $$;

-- ---------- Jadwal ujian ----------

create function public.guru_list_exams() returns json
language sql stable security definer set search_path = '' as $$
  select coalesce(json_agg(x order by x.start_time desc), '[]'::json) from (
    select exam_id, subject, target_class, start_time, end_time, duration_minutes,
           exam_link, entry_token, exit_token
    from public.exams where school_npsn = public.guru_npsn()) x
$$;

-- p_exam_id null = jadwal baru.
create function public.guru_save_exam(
  p_exam_id bigint, p_subject text, p_target_class text, p_start timestamptz, p_end timestamptz,
  p_duration int, p_link text, p_entry_token text, p_exit_token text
) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_npsn text := public.guru_npsn();
  v_plan public.plans := public.guru_plan(v_npsn);
  v_day date := (p_start at time zone 'Asia/Jakarta')::date;
begin
  if length(trim(coalesce(p_subject, ''))) not between 2 and 100
     or length(trim(coalesce(p_target_class, ''))) not between 1 and 200 then
    raise exception 'Mata pelajaran atau target kelas tidak valid';
  end if;
  if p_start is null or p_end is null or p_end <= p_start then
    raise exception 'Waktu selesai harus setelah waktu mulai';
  end if;
  if p_duration is null or p_duration not between 1 and 600 then
    raise exception 'Durasi 1-600 menit';
  end if;
  if coalesce(p_link, '') !~* '^https?://' then
    raise exception 'Link ujian harus diawali http:// atau https://';
  end if;
  if length(trim(coalesce(p_entry_token, ''))) < 3 or length(trim(coalesce(p_exit_token, ''))) < 3 then
    raise exception 'Token masuk dan token keluar minimal 3 karakter';
  end if;

  if v_plan.max_exams_per_day is not null and (
      select count(*) from public.exams where school_npsn = v_npsn
        and exam_id is distinct from p_exam_id
        and (start_time at time zone 'Asia/Jakarta')::date = v_day) >= v_plan.max_exams_per_day then
    raise exception 'Batas % jadwal per hari untuk paket % sudah tercapai', v_plan.max_exams_per_day, v_plan.name;
  end if;

  if p_exam_id is null then
    if v_plan.max_exams is not null
       and (select count(*) from public.exams where school_npsn = v_npsn) >= v_plan.max_exams then
      raise exception 'Batas % jadwal untuk paket % sudah tercapai. Hapus jadwal lama atau tingkatkan paket', v_plan.max_exams, v_plan.name;
    end if;
    insert into public.exams (school_npsn, subject, target_class, target_type, start_time, end_time,
                              duration_minutes, exam_link, entry_token, exit_token)
    values (v_npsn, trim(p_subject), upper(regexp_replace(trim(p_target_class), '\s*,\s*', ',', 'g')), 'CLASS',
            p_start, p_end, p_duration, trim(p_link), upper(trim(p_entry_token)), upper(trim(p_exit_token)));
  else
    update public.exams set subject = trim(p_subject),
      target_class = upper(regexp_replace(trim(p_target_class), '\s*,\s*', ',', 'g')),
      start_time = p_start, end_time = p_end, duration_minutes = p_duration, exam_link = trim(p_link),
      entry_token = upper(trim(p_entry_token)), exit_token = upper(trim(p_exit_token))
    where school_npsn = v_npsn and exam_id = p_exam_id;
    if not found then raise exception 'Jadwal tidak ditemukan'; end if;
  end if;
end $$;

create function public.guru_delete_exams(p_ids bigint[]) returns int
language plpgsql security definer set search_path = '' as $$
declare
  v_count int;
begin
  delete from public.exams where school_npsn = public.guru_npsn() and exam_id = any (p_ids);
  get diagnostics v_count = row_count;
  return v_count;
end $$;

-- ---------- Sesi & pelanggaran ----------

create function public.guru_list_sessions() returns json
language plpgsql stable security definer set search_path = '' as $$
declare
  v_npsn text := public.guru_npsn();
begin
  perform public.guru_require(v_npsn, 'live_monitor');
  return (select coalesce(json_agg(x order by x.last_seen desc), '[]'::json) from (
    select student_nisn, student_name, student_class, room_name, exam_id, subject, status,
           split_part(device_info, ' | ', 2) as device, last_seen
    from public.exam_sessions where school_npsn = v_npsn) x);
end $$;

-- Buka blokir satu siswa: akun aktif lagi, sesi diblokir dan pelanggarannya dihapus
-- supaya siswa bisa mengulang ujian tanpa langsung terblokir lagi.
create function public.guru_unblock_student(p_nisn text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_npsn text := public.guru_npsn();
begin
  perform public.guru_require(v_npsn, 'reset_session');
  update public.students set account_status = 'ACTIVE' where school_npsn = v_npsn and nisn = p_nisn;
  delete from public.exam_violations v where v.school_npsn = v_npsn and v.student_nisn = p_nisn
    and exists (select 1 from public.exam_sessions m where m.school_npsn = v_npsn and m.status = 'BLOCKED'
                and m.student_nisn = p_nisn and m.exam_id::text = v.exam_id::text);
  delete from public.exam_sessions where school_npsn = v_npsn and student_nisn = p_nisn and status = 'BLOCKED';
end $$;

-- Hapus sesi: p_nisn null = semua sesi sekolah. Siswa bisa masuk ujian lagi.
create function public.guru_reset_sessions(p_nisn text, p_exam_id text) returns int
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

create function public.guru_list_violations() returns json
language plpgsql stable security definer set search_path = '' as $$
declare
  v_npsn text := public.guru_npsn();
begin
  perform public.guru_require(v_npsn, 'violations');
  return (select coalesce(json_agg(x order by x.created_at desc), '[]'::json) from (
    select id, created_at, student_nisn, student_name, student_class, student_room,
           exam_id, subject, violation_type, action_taken
    from public.exam_violations where school_npsn = v_npsn
    order by created_at desc limit 2000) x);
end $$;

create function public.guru_clear_violations() returns int
language plpgsql security definer set search_path = '' as $$
declare
  v_npsn text := public.guru_npsn();
  v_count int;
begin
  perform public.guru_require(v_npsn, 'violations');
  delete from public.exam_violations where school_npsn = v_npsn;
  get diagnostics v_count = row_count;
  return v_count;
end $$;

-- ---------- Pengaturan ujian (_config) ----------

create function public.guru_get_settings() returns json
language sql stable security definer set search_path = '' as $$
  select coalesce(json_object_agg(c.key, c.value), '{}'::json) from (
    select distinct on (lower(key)) lower(key) as key, value
    from public._config where school_npsn in (public.guru_npsn(), 'GLOBAL')
    order by lower(key), (school_npsn = 'GLOBAL')) c
$$;

create function public.guru_save_settings(
  p_max_violation text, p_auto_kick boolean, p_min_exit int, p_multi_device boolean
) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_npsn text := public.guru_npsn();
  v_plan public.plans;
  v_max text := upper(trim(coalesce(p_max_violation, 'UNLIMITED')));
begin
  perform public.guru_require(v_npsn, 'exam_settings');
  v_plan := public.guru_plan(v_npsn);
  if v_max <> 'UNLIMITED' and (v_max !~ '^[0-9]{1,2}$' or v_max::int < 1) then
    raise exception 'Batas pelanggaran 1-99 atau UNLIMITED';
  end if;
  if p_min_exit is null or p_min_exit not between 0 and 600 then
    raise exception 'Minimal waktu keluar 0-600 menit';
  end if;

  delete from public._config where school_npsn = v_npsn
    and lower(key) in ('max_violation', 'auto_kick_enabled', 'min_exit_minutes', 'allow_multi_device');
  insert into public._config (school_npsn, key, value) values
    (v_npsn, 'max_violation', v_max),
    (v_npsn, 'auto_kick_enabled', case when p_auto_kick then 'TRUE' else 'FALSE' end),
    (v_npsn, 'min_exit_minutes', p_min_exit::text),
    -- Multi perangkat hanya untuk paket yang punya fitur multi_device.
    (v_npsn, 'allow_multi_device',
       case when p_multi_device and 'multi_device' = any (v_plan.features) then 'TRUE' else 'FALSE' end);
end $$;

-- ---------- Hak akses ----------
do $$
declare
  f text;
begin
  foreach f in array array[
    'guru_npsn()', 'guru_plan(text)', 'guru_require(text, text)'
  ] loop
    execute format('revoke execute on function public.%s from public, anon, authenticated', f);
  end loop;

  foreach f in array array[
    'guru_overview()', 'guru_list_students()',
    'guru_save_student(text, text, text, text, text, text, text)',
    'guru_delete_students(text[])', 'guru_set_student_status(text, boolean)',
    'guru_import_students(json, text)', 'guru_list_exams()',
    'guru_save_exam(bigint, text, text, timestamptz, timestamptz, int, text, text, text)',
    'guru_delete_exams(bigint[])', 'guru_list_sessions()', 'guru_unblock_student(text)',
    'guru_reset_sessions(text, text)', 'guru_list_violations()', 'guru_clear_violations()',
    'guru_get_settings()', 'guru_save_settings(text, boolean, int, boolean)'
  ] loop
    execute format('revoke execute on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;

commit;
