-- Paket baru (Free 100, Plus 300, Pro 500, Ultra tanpa batas), impor Excel untuk semua paket,
-- dan foto siswa untuk paket Pro dan Ultra.
-- Jalankan sekali di SQL Editor, setelah 009. Aman dijalankan ulang. Tidak menghapus data siswa atau jadwal:
-- sekolah yang sudah melewati batas baru tetap menyimpan datanya, hanya tidak bisa menambah.
begin;

-- ---------- Paket ----------
alter table public.plans alter column max_students drop not null;  -- null = tanpa batas
alter table public.plans add column if not exists max_import int;   -- baris per sekali impor

insert into public.plans (code, name, sort_order, max_students, max_exams, max_exams_per_day, features)
select 'ultra', 'Ultra', 4, null, null, null, features from public.plans where code = 'pro'
on conflict (code) do nothing;

update public.plans set max_students = 100, max_import = 100, max_exams = 1 where code = 'free';
update public.plans set max_students = 300, max_import = 300, max_exams = 5 where code = 'plus';
update public.plans set max_students = 500, max_import = 500, max_exams = null, max_exams_per_day = null where code = 'pro';
update public.plans set max_students = null, max_import = 1000, max_exams = null, max_exams_per_day = null where code = 'ultra';

update public.plans set features = array_append(features, 'import_students')
where not 'import_students' = any (features);
update public.plans set features = array_append(features, 'student_photo')
where code in ('pro', 'ultra') and not 'student_photo' = any (features);

-- ---------- Impor siswa ----------
-- p_rows: [{nisn, full_name, class_name, room_name, description}]. Id yang sudah ada di
-- sekolah ini diperbarui; Id milik sekolah lain dilewati.
create or replace function public.guru_import_students(p_rows json, p_grade text) returns json
language plpgsql security definer set search_path = '' as $$
declare
  v_npsn text := public.guru_npsn();
  v_plan public.plans := public.guru_plan(v_npsn);
  v_limit int := coalesce(v_plan.max_import, 100);
  v_row json;
  v_nisn text;
  v_added int := 0;
  v_updated int := 0;
  v_skipped int := 0;
begin
  perform public.guru_require(v_npsn, 'import_students');
  if json_array_length(p_rows) > v_limit then
    raise exception 'Paket % maksimal % siswa sekali impor', v_plan.name, v_limit;
  end if;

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
       or (v_plan.max_students is not null
           and (select count(*) from public.students where school_npsn = v_npsn) >= v_plan.max_students) then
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

-- ---------- Foto siswa ----------
-- Tabel terpisah tanpa policy: foto hanya bisa dibaca guru sekolahnya lewat fungsi di bawah,
-- tidak ikut terbaca dari halaman siswa.
create table if not exists public.student_photos (
  school_npsn text not null,
  nisn text not null,
  photo text not null,
  updated_at timestamptz not null default now(),
  primary key (school_npsn, nisn)
);
alter table public.student_photos enable row level security;
revoke all on public.student_photos from anon, authenticated;

-- Hasil: {"nisn": "data:image/..."} untuk siswa yang punya foto.
create or replace function public.guru_student_photos(p_nisns text[]) returns json
language plpgsql stable security definer set search_path = '' as $$
declare
  v_npsn text := public.guru_npsn();
begin
  perform public.guru_require(v_npsn, 'student_photo');
  return (select coalesce(json_object_agg(nisn, photo), '{}'::json)
          from public.student_photos where school_npsn = v_npsn and nisn = any (p_nisns[1:100]));
end $$;

-- p_photo null = hapus foto.
create or replace function public.guru_save_student_photo(p_nisn text, p_photo text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_npsn text := public.guru_npsn();
begin
  perform public.guru_require(v_npsn, 'student_photo');
  if not exists (select 1 from public.students where school_npsn = v_npsn and nisn = p_nisn) then
    raise exception 'Siswa tidak ditemukan';
  end if;
  if p_photo is null then
    delete from public.student_photos where school_npsn = v_npsn and nisn = p_nisn;
    return;
  end if;
  if length(p_photo) > 120000 or p_photo !~ '^data:image/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$' then
    raise exception 'Foto tidak valid atau terlalu besar';
  end if;
  insert into public.student_photos (school_npsn, nisn, photo) values (v_npsn, p_nisn, p_photo)
  on conflict (school_npsn, nisn) do update set photo = excluded.photo, updated_at = now();
end $$;

-- Foto mengikuti siswanya: ikut terhapus, dan ikut pindah saat Id peserta diganti.
create or replace function public.student_photo_sync() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'DELETE' then
    delete from public.student_photos where school_npsn = old.school_npsn and nisn = old.nisn;
  elsif (new.school_npsn, new.nisn) is distinct from (old.school_npsn, old.nisn) then
    update public.student_photos set school_npsn = new.school_npsn, nisn = new.nisn
    where school_npsn = old.school_npsn and nisn = old.nisn;
  end if;
  return null;
end $$;
drop trigger if exists student_photo_sync on public.students;
create trigger student_photo_sync after delete or update of nisn, school_npsn on public.students
  for each row execute function public.student_photo_sync();

-- ---------- Hak akses ----------
revoke execute on function public.student_photo_sync() from public, anon, authenticated;
revoke execute on function public.guru_import_students(json, text) from public, anon;
revoke execute on function public.guru_student_photos(text[]) from public, anon;
revoke execute on function public.guru_save_student_photo(text, text) from public, anon;
grant execute on function public.guru_import_students(json, text) to authenticated;
grant execute on function public.guru_student_photos(text[]) to authenticated;
grant execute on function public.guru_save_student_photo(text, text) to authenticated;

commit;
