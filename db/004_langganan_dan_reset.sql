-- Masa aktif paket, ringkasan per sekolah, reset sesi/pelanggaran, riwayat perubahan.
-- Jalankan sekali di SQL Editor, setelah 001 dan 003. Tidak menghapus data apa pun.
begin;

alter table public.schools add column billing_cycle text check (billing_cycle in ('monthly', 'yearly'));
alter table public.schools add column plan_expires_at timestamptz;  -- null = tanpa batas waktu

create table public.owner_log (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  npsn text not null,
  action text not null,
  detail text not null
);
alter table public.owner_log enable row level security;
revoke all on public.owner_log from anon, authenticated;

-- Pemeriksaan hak + pencatatan. Hanya dipakai fungsi di bawah.
create function public.owner_guard(p_npsn text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.app_owners where auth_id = auth.uid()) then
    raise exception 'Akun ini bukan pengelola';
  end if;
  if p_npsn is not null and not exists (select 1 from public.schools where npsn = p_npsn) then
    raise exception 'Sekolah tidak ditemukan';
  end if;
end $$;

create function public.owner_dashboard() returns json
language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.owner_guard(null);
  return json_build_object(
    'schools', (select coalesce(json_agg(x order by x.is_active, x.school_name), '[]'::json) from (
      select s.npsn, s.school_name, s.whatsapp_number as whatsapp,
        coalesce(s.is_active, false) as is_active,
        s.plan_type as plan, s.billing_cycle, s.plan_expires_at,
        coalesce(s.operator_name,
          (select u.operator_name from public.users u where u.school_npsn = s.npsn limit 1)) as operator_name,
        (select count(*) from public.users u where u.school_npsn = s.npsn) as accounts,
        (select count(*) from public.users u where u.school_npsn = s.npsn and u.auth_id is not null) as logins,
        (select count(*) from public.students t where t.school_npsn = s.npsn) as students,
        (select count(*) from public.students t where t.school_npsn = s.npsn and t.account_status = 'INACTIVE') as inactive_students,
        (select count(*) from public.exams e where e.school_npsn = s.npsn) as exams,
        (select count(*) from public.exam_sessions m where m.school_npsn = s.npsn) as sessions,
        (select count(*) from public.exam_sessions m where m.school_npsn = s.npsn and m.status in ('ONLINE', 'AWAY')) as online,
        (select count(*) from public.exam_sessions m where m.school_npsn = s.npsn and m.status = 'BLOCKED') as blocked,
        (select count(*) from public.exam_violations v where v.school_npsn = s.npsn) as violations
      from public.schools s
    ) x),
    'log', (select coalesce(json_agg(y), '[]'::json) from (
      select l.at, l.npsn, l.action, l.detail, s.school_name
      from public.owner_log l left join public.schools s on s.npsn = l.npsn
      order by l.id desc limit 50
    ) y)
  );
end $$;

create function public.owner_set_active(p_npsn text, p_active boolean) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform public.owner_guard(p_npsn);
  if p_active is null then raise exception 'Data tidak valid'; end if;
  update public.schools set is_active = p_active where npsn = p_npsn;
  if p_active then
    update public.users set is_active = true where school_npsn = p_npsn;
  end if;
  insert into public.owner_log (npsn, action, detail) values (p_npsn,
    case when p_active then 'Aktivasi' else 'Nonaktifkan' end,
    case when p_active then 'Sekolah diaktifkan' else 'Sekolah dinonaktifkan' end);
end $$;

-- p_until = hari terakhir paket berlaku (WIB). Paket Free tidak punya masa aktif.
create function public.owner_set_plan(p_npsn text, p_plan text, p_cycle text, p_until date) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_paid boolean := p_plan is distinct from 'free';
begin
  perform public.owner_guard(p_npsn);
  if not exists (select 1 from public.plans where code = p_plan) then
    raise exception 'Paket tidak dikenal';
  end if;
  if v_paid and (p_cycle is null or p_cycle not in ('monthly', 'yearly')
      or p_until is null or p_until < (now() at time zone 'Asia/Jakarta')::date) then
    raise exception 'Pilih periode dan tanggal berakhir yang belum lewat';
  end if;
  update public.schools set
    plan_type = p_plan,
    billing_cycle = case when v_paid then p_cycle end,
    plan_expires_at = case when v_paid then (p_until + 1)::timestamp at time zone 'Asia/Jakarta' end
  where npsn = p_npsn;
  insert into public.owner_log (npsn, action, detail) values (p_npsn, 'Paket',
    case when v_paid then
      initcap(p_plan) || ', ' || case p_cycle when 'monthly' then 'bulanan' else 'tahunan' end
      || ', sampai ' || to_char(p_until, 'DD-MM-YYYY')
    else 'Free' end);
end $$;

-- p_mode: 'blocked' (buka blokir), 'sessions' (semua sesi), 'violations' (log pelanggaran)
create function public.owner_reset(p_npsn text, p_mode text) returns json
language plpgsql security definer set search_path = '' as $$
declare
  v_students int := 0;
  v_sessions int := 0;
  v_violations int := 0;
begin
  perform public.owner_guard(p_npsn);
  if p_mode is null or p_mode not in ('blocked', 'sessions', 'violations') then
    raise exception 'Jenis reset tidak dikenal';
  end if;

  if p_mode in ('blocked', 'sessions') then
    -- Hanya siswa yang diblokir sistem. Siswa yang dinonaktifkan sekolah tidak disentuh.
    update public.students t set account_status = 'ACTIVE'
    where t.school_npsn = p_npsn and t.account_status = 'INACTIVE' and (
      exists (select 1 from public.exam_sessions m where m.school_npsn = p_npsn
              and m.student_nisn = t.nisn and m.status = 'BLOCKED')
      or exists (select 1 from public.exam_violations v where v.school_npsn = p_npsn
              and v.student_nisn = t.nisn and v.action_taken = 'BLOCKED'));
    get diagnostics v_students = row_count;
  end if;

  if p_mode = 'blocked' then
    -- Pelanggaran pada sesi yang dibuka ikut dihapus, supaya tidak langsung terblokir lagi.
    delete from public.exam_violations v where v.school_npsn = p_npsn and exists (
      select 1 from public.exam_sessions m where m.school_npsn = p_npsn and m.status = 'BLOCKED'
        and m.student_nisn = v.student_nisn and m.exam_id::text = v.exam_id::text);
    get diagnostics v_violations = row_count;
    delete from public.exam_sessions where school_npsn = p_npsn and status = 'BLOCKED';
    get diagnostics v_sessions = row_count;
  elsif p_mode = 'sessions' then
    delete from public.exam_sessions where school_npsn = p_npsn;
    get diagnostics v_sessions = row_count;
  else
    delete from public.exam_violations where school_npsn = p_npsn;
    get diagnostics v_violations = row_count;
  end if;

  insert into public.owner_log (npsn, action, detail) values (p_npsn,
    case p_mode when 'blocked' then 'Buka blokir' when 'sessions' then 'Reset sesi' else 'Reset pelanggaran' end,
    format('%s sesi dihapus, %s pelanggaran dihapus, %s siswa dipulihkan', v_sessions, v_violations, v_students));

  return json_build_object('sessions', v_sessions, 'violations', v_violations, 'students', v_students);
end $$;

drop function public.owner_list_schools();
drop function public.owner_set_school(text, boolean, text);

-- Paket berbayar yang lewat masa aktif diperlakukan sebagai Free.
create or replace function public.get_my_account() returns json
language sql stable security definer set search_path = '' as $$
  select json_build_object(
    'operator_name', u.operator_name,
    'npsn', s.npsn,
    'school_name', s.school_name,
    'is_active', coalesce(s.is_active, false) and coalesce(u.is_active, false),
    'plan', row_to_json(p),
    'billing_cycle', s.billing_cycle,
    'plan_expires_at', s.plan_expires_at,
    'students', case when s.is_active then
        (select count(*) from public.students x where x.school_npsn = s.npsn) end,
    'exams', case when s.is_active then
        (select count(*) from public.exams x where x.school_npsn = s.npsn) end
  )
  from public.users u
  join public.schools s on s.npsn = u.school_npsn
  join public.plans p on p.code =
    case when s.plan_expires_at < now() then 'free' else s.plan_type end
  where u.auth_id = auth.uid()
$$;

revoke execute on function public.owner_guard(text) from public, anon, authenticated;
revoke execute on function public.owner_dashboard() from public, anon;
revoke execute on function public.owner_set_active(text, boolean) from public, anon;
revoke execute on function public.owner_set_plan(text, text, text, date) from public, anon;
revoke execute on function public.owner_reset(text, text) from public, anon;
grant execute on function public.owner_dashboard() to authenticated;
grant execute on function public.owner_set_active(text, boolean) to authenticated;
grant execute on function public.owner_set_plan(text, text, text, date) to authenticated;
grant execute on function public.owner_reset(text, text) to authenticated;

commit;
