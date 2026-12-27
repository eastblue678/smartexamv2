-- Tahap 1: paket, akun guru (Supabase Auth), pendaftaran sekolah.
-- Jalankan sekali di SQL Editor SEBELUM kode branch ini dipakai.
begin;

-- ---------- Paket ----------
create table public.plans (
  code text primary key,
  name text not null,
  sort_order int not null,
  max_students int not null,
  max_exams int,            -- null = tanpa batas
  max_exams_per_day int,    -- null = tanpa batas
  features text[] not null default '{}'
);

insert into public.plans values
 ('free', 'Free', 1, 150, 1, 1, '{reset_session}'),
 ('plus', 'Plus', 2, 500, 20, 4, '{reset_session,import_students,violations,exam_settings}'),
 ('pro',  'Pro',  3, 1500, null, null,
   '{reset_session,import_students,violations,exam_settings,multi_device,live_monitor,reports,multi_user}');

alter table public.plans enable row level security;
create policy "Semua bisa membaca paket" on public.plans for select using (true);
revoke insert, update, delete on public.plans from anon, authenticated;

update public.schools set plan_type = 'free'
where plan_type is null or plan_type not in (select code from public.plans);
alter table public.schools alter column plan_type set not null;
alter table public.schools add constraint schools_plan_fk
  foreign key (plan_type) references public.plans (code);

-- ---------- Akun guru ----------
alter table public.users add column auth_id uuid unique references auth.users (id) on delete cascade;
alter table public.users alter column password drop not null;

-- Pendaftaran sekarang hanya lewat fungsi di bawah.
drop policy if exists "Izinkan publik daftar user" on public.users;
drop policy if exists "Izinkan publik daftar sekolah" on public.schools;

create function public.register_school(
  p_npsn text, p_school_name text, p_operator_name text, p_whatsapp text
) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_email text;
begin
  if auth.uid() is null then
    raise exception 'Silakan masuk terlebih dahulu';
  end if;
  if coalesce(p_npsn, '') !~ '^[0-9]{8}$' then
    raise exception 'NPSN harus 8 angka';
  end if;
  if length(trim(coalesce(p_school_name, ''))) not between 3 and 120
     or length(trim(coalesce(p_operator_name, ''))) not between 3 and 80 then
    raise exception 'Nama sekolah atau nama admin tidak valid';
  end if;

  select email into v_email from auth.users where id = auth.uid();

  if exists (select 1 from public.users where auth_id = auth.uid()) then
    raise exception 'Akun ini sudah terhubung dengan sekolah';
  end if;
  if exists (select 1 from public.users where lower(email) = lower(v_email)) then
    raise exception 'Email sudah dipakai akun lama. Hubungi pengelola';
  end if;
  if exists (select 1 from public.schools where npsn = p_npsn) then
    raise exception 'NPSN sudah terdaftar';
  end if;

  -- is_active = false: menunggu persetujuan pengelola.
  insert into public.schools (npsn, school_name, email, operator_name, whatsapp_number, plan_type, is_active)
  values (p_npsn, trim(p_school_name), v_email, trim(p_operator_name), p_whatsapp, 'free', false);

  insert into public.users (school_npsn, school_name, operator_name, email, role, password, auth_id, is_active)
  values (p_npsn, trim(p_school_name), trim(p_operator_name), v_email, 'admin', null, auth.uid(), true);
end $$;

-- Data akun yang sedang masuk. Hasil null berarti belum punya sekolah.
create function public.get_my_account() returns json
language sql stable security definer set search_path = '' as $$
  select json_build_object(
    'operator_name', u.operator_name,
    'npsn', s.npsn,
    'school_name', s.school_name,
    'is_active', coalesce(s.is_active, false) and coalesce(u.is_active, false),
    'plan', row_to_json(p),
    -- Angka hanya diisi untuk sekolah yang sudah disetujui.
    'students', case when s.is_active then
        (select count(*) from public.students x where x.school_npsn = s.npsn) end,
    'exams', case when s.is_active then
        (select count(*) from public.exams x where x.school_npsn = s.npsn) end
  )
  from public.users u
  join public.schools s on s.npsn = u.school_npsn
  join public.plans p on p.code = s.plan_type
  where u.auth_id = auth.uid()
$$;

revoke execute on function public.register_school(text, text, text, text) from public, anon;
revoke execute on function public.get_my_account() from public, anon;
grant execute on function public.register_school(text, text, text, text) to authenticated;
grant execute on function public.get_my_account() to authenticated;

commit;
