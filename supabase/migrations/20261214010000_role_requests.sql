alter table public.profiles
  add column requested_role public.app_role
  check (requested_role in ('teacher', 'admin'));

create index profiles_requested_role_idx on public.profiles (requested_role)
  where requested_role is not null;

create or replace function private.handle_new_user()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
declare
  v_role public.app_role;
  v_dept uuid;
  v_requested public.app_role;
  v_name text;
  v_admin uuid;
begin
  begin
    v_role := coalesce(nullif(new.raw_app_meta_data ->> 'role', ''), 'student')::public.app_role;
  exception when invalid_text_representation then
    v_role := 'student';
  end;

  if new.raw_user_meta_data ->> 'requested_role' in ('teacher', 'admin') then
    v_requested := (new.raw_user_meta_data ->> 'requested_role')::public.app_role;
  end if;
  if v_requested is not null and v_requested = v_role then
    v_requested := null;
  end if;

  select id into v_dept from public.departments
  where code = upper(new.raw_app_meta_data ->> 'department_code');

  v_name := coalesce(new.raw_user_meta_data ->> 'full_name', new.raw_app_meta_data ->> 'full_name', '');

  insert into public.profiles (id, email, full_name, role, department_id, institution_id, requested_role)
  values (
    new.id,
    coalesce(new.email, ''),
    v_name,
    v_role,
    v_dept,
    nullif(new.raw_app_meta_data ->> 'institution_id', ''),
    v_requested
  );

  insert into public.notification_preferences (user_id) values (new.id);

  if v_requested is not null then
    for v_admin in select id from public.profiles where role = 'admin' and status = 'active' loop
      perform private.notify(
        v_admin, 'system',
        'New ' || v_requested::text || ' access request',
        coalesce(nullif(v_name, ''), coalesce(new.email, 'A new user')) || ' asked for ' || v_requested::text
          || ' access. Review it on the Users page.',
        null, false
      );
    end loop;
  end if;

  return new;
end;
$$;

create or replace function private.guard_profile_update()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  if private.is_privileged_caller() then
    return new;
  end if;

  if not private.is_admin() then
    if new.role is distinct from old.role
       or new.status is distinct from old.status
       or new.department_id is distinct from old.department_id
       or new.institution_id is distinct from old.institution_id
       or new.email is distinct from old.email
       or new.requested_role is distinct from old.requested_role
       or new.id is distinct from old.id then
      raise exception 'Only an administrator can change role, requested role, status, department, institution ID or email.'
        using errcode = '42501';
    end if;
  end if;

  if old.role = 'admin' and (new.role <> 'admin' or new.status <> 'active')
     and (select count(*) from public.profiles where role = 'admin' and status = 'active' and id <> old.id) = 0 then
    raise exception 'Cannot remove the last active administrator.' using errcode = '42501';
  end if;

  return new;
end;
$$;
