
create table if not exists public.ai_usage (
  id         bigint generated always as identity primary key,
  user_id    uuid not null references public.profiles (id) on delete cascade,
  feature    text not null,
  created_at timestamptz not null default now()
);
create index if not exists ai_usage_user_feature_idx on public.ai_usage (user_id, feature, created_at desc);
alter table public.ai_usage enable row level security;
revoke all on public.ai_usage from anon, authenticated;

create or replace function public.consume_ai_quota(p_user uuid, p_feature text, p_limit integer, p_window_seconds integer)
returns boolean
language plpgsql security definer
set search_path = ''
as $$
declare
  v_count integer;
begin
  perform pg_advisory_xact_lock(hashtextextended(p_user::text || ':' || p_feature, 0));
  delete from public.ai_usage where user_id = p_user and created_at < now() - interval '2 days';
  select count(*) into v_count from public.ai_usage
   where user_id = p_user and feature = p_feature
     and created_at > now() - make_interval(secs => p_window_seconds);
  if v_count >= p_limit then
    return false;
  end if;
  insert into public.ai_usage (user_id, feature) values (p_user, p_feature);
  return true;
end;
$$;
revoke execute on function public.consume_ai_quota(uuid, text, integer, integer) from public, anon, authenticated;
grant execute on function public.consume_ai_quota(uuid, text, integer, integer) to service_role;

create or replace function public.grade_insights()
returns jsonb
language plpgsql stable
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_result jsonb;
begin
  if v_uid is null then
    raise exception 'Not signed in.' using errcode = '42501';
  end if;

  with base as (
    select r.course_id, r.code, r.title, r.credits, r.term_name,
           r.earned, r.possible, r.graded_items, r.percentage,
           (select coalesce(sum(a.max_points), 0) from public.assignments a
             where a.course_id = r.course_id and a.is_published) as total_possible,
           (select avg(100.0 * x.score / nullif(x.max_points, 0))
              from (select g2.score, a2.max_points
                      from public.grades g2
                      join public.submissions s2 on s2.id = g2.submission_id and s2.student_id = v_uid
                      join public.assignments a2 on a2.id = s2.assignment_id and a2.course_id = r.course_id
                     where g2.released_at is not null
                     order by g2.graded_at desc limit 3) x) as recent_pct,
           (select round(100.0 * count(*) filter (where at.status in ('present', 'late')) / nullif(count(*), 0), 1)
              from public.attendance at where at.student_id = v_uid and at.course_id = r.course_id) as attendance_pct,
           (select count(*) from public.attendance at where at.student_id = v_uid and at.course_id = r.course_id) as sessions,
           (select count(*) from public.assignments a
             where a.course_id = r.course_id and a.is_published and a.due_at < now()
               and not exists (select 1 from public.submissions s where s.assignment_id = a.id and s.student_id = v_uid)) as overdue,
           (select count(*) from public.assignments a
             where a.course_id = r.course_id and a.is_published and (a.due_at is null or a.due_at >= now())
               and not exists (select 1 from public.submissions s where s.assignment_id = a.id and s.student_id = v_uid)) as upcoming
    from public.course_results r
    where r.student_id = v_uid and r.graded_items > 0
  ),
  proj as (
    select b.*,
           b.total_possible - b.possible as remaining,
           least(100, greatest(0, coalesce(0.6 * b.recent_pct + 0.4 * b.percentage, b.percentage))) as blend
    from base b
  ),
  calc as (
    select p.*,
           case when p.total_possible > 0
                then round(100 * (p.earned + greatest(p.remaining, 0) * p.blend / 100) / p.total_possible, 1)
                else p.percentage end as projected,
           case when p.total_possible > 0 then round(100 * (p.earned + greatest(p.remaining, 0)) / p.total_possible, 1) else p.percentage end as best_case,
           case when p.total_possible > 0 then round(100 * p.earned / p.total_possible, 1) else p.percentage end as worst_case
    from proj p
  ),
  fin as (
    select c.*,
           (select min(t) from unnest(array[40, 45, 50, 55, 60, 65, 70, 75, 80]) t where t > c.projected) as next_threshold
    from calc c
  ),
  res as (
    select f.*,
           case when f.next_threshold is not null and f.remaining > 0
                then round(100 * (f.next_threshold / 100.0 * f.total_possible - f.earned) / f.remaining, 1) end as needed_avg_pct
    from fin f
  )
  select jsonb_build_object(
    'courses', coalesce(jsonb_agg(jsonb_build_object(
        'course_id', o.course_id, 'code', o.code, 'title', o.title, 'credits', o.credits, 'term', o.term_name,
        'current_pct', o.percentage, 'graded_items', o.graded_items,
        'recent_pct', round(o.recent_pct, 1),
        'projected_pct', o.projected, 'projected_letter', public.letter_grade(o.projected),
        'best_case_pct', o.best_case, 'worst_case_pct', o.worst_case,
        'remaining_points', greatest(o.remaining, 0),
        'next_letter', case when o.next_threshold is not null then public.letter_grade(o.next_threshold) end,
        'next_threshold_pct', o.next_threshold,
        'needed_avg_pct', o.needed_avg_pct,
        'next_reachable', case when o.needed_avg_pct is null then null else o.needed_avg_pct <= 100 end,
        'attendance_pct', o.attendance_pct, 'sessions', o.sessions,
        'overdue', o.overdue, 'upcoming', o.upcoming,
        'risk', case when o.projected < 40 or coalesce(o.attendance_pct, 100) < 75 or o.overdue >= 2 then 'at_risk'
                     when o.projected < 55 or coalesce(o.attendance_pct, 100) < 85 or o.overdue >= 1 then 'watch'
                     else 'on_track' end
      ) order by o.code), '[]'::jsonb),
    'current_gpa', (select round(sum(grade_point * credits) / nullif(sum(credits), 0), 2)
                      from public.course_results where student_id = v_uid and grade_point is not null),
    'projected_gpa', round(sum(public.grade_point(o.projected) * o.credits) / nullif(sum(o.credits), 0), 2)
  ) into v_result
  from res o;

  return v_result;
end;
$$;
revoke execute on function public.grade_insights() from public, anon;
grant execute on function public.grade_insights() to authenticated;
