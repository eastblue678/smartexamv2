-- Halaman pengelola: aktifkan sekolah dan ganti paket.
-- Jalankan sekali di SQL Editor, setelah 001.
begin;

-- Daftar akun pengelola. Tidak ada policy: tidak bisa dibaca atau diisi dari browser.
create table public.app_owners (
  auth_id uuid primary key references auth.users (id) on delete cascade
);
alter table public.app_owners enable row level security;
revoke all on public.app_owners from anon, authenticated;

create function public.owner_list_schools() returns json
language plpgsql stable security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.app_owners where auth_id = auth.uid()) then
    raise exception 'Akun ini bukan pengelola';
  end if;
  return (
    select coalesce(json_agg(json_build_object(
      'npsn', s.npsn,
      'school_name', s.school_name,
      'operator_name', s.operator_name,
      'whatsapp', s.whatsapp_number,
      'plan', s.plan_type,
      'is_active', coalesce(s.is_active, false)
    ) order by coalesce(s.is_active, false), s.school_name), '[]'::json)
    from public.schools s
  );
end $$;

create function public.owner_set_school(p_npsn text, p_active boolean, p_plan text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.app_owners where auth_id = auth.uid()) then
    raise exception 'Akun ini bukan pengelola';
  end if;
  if p_active is null or not exists (select 1 from public.plans where code = p_plan) then
    raise exception 'Data tidak valid';
  end if;

  update public.schools set is_active = p_active, plan_type = p_plan where npsn = p_npsn;
  if not found then
    raise exception 'Sekolah tidak ditemukan';
  end if;
  if p_active then
    update public.users set is_active = true where school_npsn = p_npsn;
  end if;
end $$;

revoke execute on function public.owner_list_schools() from public, anon;
revoke execute on function public.owner_set_school(text, boolean, text) from public, anon;
grant execute on function public.owner_list_schools() to authenticated;
grant execute on function public.owner_set_school(text, boolean, text) to authenticated;

commit;

-- SETELAH itu: buat akun Anda di Authentication > Users > Add user
-- (email asli Anda, password kuat, centang Auto Confirm User),
-- lalu ganti email di bawah dan jalankan:
--
-- insert into public.app_owners (auth_id)
-- select id from auth.users where email = 'EMAIL_ANDA';
