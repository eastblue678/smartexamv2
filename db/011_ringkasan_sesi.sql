-- Jumlah sesi ujian untuk Ringkasan Paket di dashboard guru.
-- Jalankan sekali di Supabase SQL Editor setelah db/010. Aman dijalankan ulang.
-- Isinya sama dengan guru_overview di db/007, ditambah 'sessions'.

create or replace function public.guru_overview() returns json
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
    'sessions', (select count(*) from public.exam_sessions where school_npsn = v_npsn),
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
