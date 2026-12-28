-- Akun di public.users hanya aktif jika sekolahnya sudah diaktifkan.
-- Jalankan sekali di SQL Editor, setelah 005.
begin;

-- Akun milik sekolah yang belum aktif selalu nonaktif.
create function public.user_follows_school() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from public.schools
             where npsn = new.school_npsn and not coalesce(is_active, false)) then
    new.is_active := false;
  end if;
  return new;
end $$;
create trigger trg_user_follows_school before insert or update on public.users
for each row execute function public.user_follows_school();

-- Mengaktifkan atau menonaktifkan sekolah ikut mengubah akunnya.
create function public.school_status_to_users() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  update public.users set is_active = coalesce(new.is_active, false)
  where school_npsn = new.npsn;
  return new;
end $$;
create trigger trg_school_status after update of is_active on public.schools
for each row when (old.is_active is distinct from new.is_active)
execute function public.school_status_to_users();

-- Rapikan data yang sudah ada.
update public.users u set is_active = coalesce(s.is_active, false)
from public.schools s where s.npsn = u.school_npsn;

commit;
