-- Tombol "Atur password" di panel pengelola.
-- Jalankan sekali di SQL Editor, setelah 004.
begin;

-- Hasil 'ok' = password tersimpan dan akun terhubung.
-- Hasil 'no_login' = akun login belum ada; panel membuatnya lalu memanggil lagi.
create function public.owner_set_password(p_npsn text, p_password text) returns text
language plpgsql security definer set search_path = '' as $$
declare
  v_email text := p_npsn || '@smartexam.id';
  v_auth uuid;
  v_row bigint;
begin
  perform public.owner_guard(p_npsn);
  if p_npsn !~ '^[0-9]{8}$' then
    raise exception 'NPSN harus 8 angka';
  end if;
  if length(coalesce(p_password, '')) < 8 or octet_length(p_password) > 72 then
    raise exception 'Password 8 sampai 72 karakter';
  end if;

  select id, auth_id into v_row, v_auth from public.users
  where school_npsn = p_npsn
  order by (auth_id is null), (role is distinct from 'admin'), id limit 1;

  if v_auth is null then
    select id into v_auth from auth.users where email = v_email;
    if v_auth is null then return 'no_login'; end if;
  end if;
  if exists (select 1 from public.app_owners where auth_id = v_auth) then
    raise exception 'Akun pengelola tidak bisa diubah dari sini';
  end if;

  update auth.users
  set encrypted_password = extensions.crypt(p_password, extensions.gen_salt('bf')),
      email_confirmed_at = coalesce(email_confirmed_at, now())
  where id = v_auth;
  -- Perangkat yang masih masuk dengan password lama dikeluarkan.
  delete from auth.sessions where user_id = v_auth;

  if v_row is null then
    insert into public.users (school_npsn, school_name, operator_name, email, role, auth_id, is_active)
    select npsn, school_name, operator_name, v_email, 'admin', v_auth, true
    from public.schools where npsn = p_npsn;
  else
    update public.users u
    set auth_id = v_auth, password = null, is_active = true,
        email = (select a.email from auth.users a where a.id = v_auth)
    where u.id = v_row;
  end if;

  insert into public.owner_log (npsn, action, detail)
  values (p_npsn, 'Password', 'Password login guru diatur ulang');
  return 'ok';
end $$;

revoke execute on function public.owner_set_password(text, text) from public, anon;
grant execute on function public.owner_set_password(text, text) to authenticated;

commit;
