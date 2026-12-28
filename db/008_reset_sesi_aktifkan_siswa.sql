-- Perbaikan "Reset sesi" di dashboard guru: siswa yang diblokir sistem ikut diaktifkan lagi,
-- supaya bisa login setelah sesinya dihapus.
-- Jalankan sekali di SQL Editor, setelah 007. Aman dijalankan ulang.
begin;

-- Hapus sesi: p_nisn null = semua sesi sekolah. Siswa bisa masuk ujian lagi.
-- Log pelanggaran tidak dihapus. Siswa yang dinonaktifkan sekolah tidak disentuh.
create or replace function public.guru_reset_sessions(p_nisn text, p_exam_id text) returns int
language plpgsql security definer set search_path = '' as $$
declare
  v_npsn text := public.guru_npsn();
  v_count int;
begin
  perform public.guru_require(v_npsn, 'reset_session');

  -- Harus sebelum sesi dihapus: sesi BLOCKED adalah tanda siswa diblokir sistem.
  update public.students t set account_status = 'ACTIVE'
  where t.school_npsn = v_npsn and t.account_status = 'INACTIVE'
    and exists (select 1 from public.exam_sessions m
                where m.school_npsn = v_npsn and m.student_nisn = t.nisn and m.status = 'BLOCKED'
                  and (p_nisn is null or m.student_nisn = p_nisn)
                  and (p_exam_id is null or m.exam_id::text = p_exam_id));

  delete from public.exam_sessions where school_npsn = v_npsn
    and (p_nisn is null or student_nisn = p_nisn)
    and (p_exam_id is null or exam_id::text = p_exam_id);
  get diagnostics v_count = row_count;
  return v_count;
end $$;

revoke execute on function public.guru_reset_sessions(text, text) from public, anon;
grant execute on function public.guru_reset_sessions(text, text) to authenticated;

commit;
