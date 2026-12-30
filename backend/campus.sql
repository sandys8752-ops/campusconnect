-- Run once in the Supabase SQL editor as the table owner.
-- No login: callers can impersonate any existing user.
begin;
create unique index if not exists campus_unique_signup on public.registrations(event_id,user_id);

create or replace function public.campus_check_signup() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
    ev public.events%rowtype;
begin
    select * into ev from public.events where id=new.event_id for update;
    if not found then raise sqlstate 'PT404' using message='Event not found'; end if;
    if ev.status is distinct from 'open' then
        raise sqlstate 'PT409' using message='Event is closed';
    end if;
    if not exists (select from public.users where id=new.user_id and role in ('student','attendee')) then
        raise sqlstate 'PT403' using message='Select a student';
    end if;
    if exists (select from public.registrations where event_id=ev.id and user_id=new.user_id and id<>new.id) then
        raise sqlstate 'PT409' using message='Already registered';
    end if;
    if ev.capacity is not null and
        (select count(*) from public.registrations where event_id=ev.id and id<>new.id)>=ev.capacity then
        raise sqlstate 'PT409' using message='Event is full';
    end if;
    return new;
end $$;
create or replace trigger campus_check_signup before insert or update of event_id,user_id
on public.registrations for each row execute function public.campus_check_signup();

create or replace function public.campus_event(action text, owner_id uuid, target uuid, fields jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
    ev public.events%rowtype;
begin
    if not exists (select from public.users where id=owner_id and role='organizer') then
        raise sqlstate 'PT403' using message='Select an organizer';
    end if;
    if action='POST' then
        ev.id:=gen_random_uuid();
        ev.organizer_id:=owner_id;
        ev.status:='open';
    else
        select * into ev from public.events where id=target for update;
        if not found then raise sqlstate 'PT404' using message='Event not found'; end if;
        if ev.organizer_id is distinct from owner_id then
            raise sqlstate 'PT403' using message='Only the owning organizer can manage this event';
        end if;
        if action='DELETE' then
            delete from public.registrations where event_id=target;
            delete from public.events where id=target;
            return jsonb_build_object('deleted',target);
        end if;
    end if;
    if fields ? 'title' then ev.title:=trim(fields->>'title'); end if;
    if fields ? 'capacity' then ev.capacity:=(fields->>'capacity')::integer; end if;
    if fields ? 'status' then ev.status:=fields->>'status'; end if;
    if coalesce(ev.title,'')='' or coalesce(ev.status,'') not in ('open','closed') or ev.capacity<1 then
        raise sqlstate 'PT400' using message='Check title, status and capacity';
    end if;
    if action='POST' then
        insert into public.events(id,organizer_id,title,capacity,status)
        values(ev.id,owner_id,ev.title,ev.capacity,ev.status);
    elsif action='PATCH' then
        if ev.capacity < (select count(*) from public.registrations where event_id=target) then
            raise sqlstate 'PT409' using message='Capacity is below the applicant count';
        end if;
        update public.events set title=ev.title,capacity=ev.capacity,status=ev.status where id=target;
    else
        raise sqlstate 'PT400' using message='Invalid action';
    end if;
    return to_jsonb(ev);
end $$;

create or replace function public.campus_cancel(student uuid, target uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
    delete from public.registrations where id=target and user_id=student;
    if not found then raise sqlstate 'PT404' using message='Registration not found'; end if;
    return jsonb_build_object('deleted',target);
end $$;
create or replace function public.campus_signup(student uuid, target uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
    signup public.registrations%rowtype;
begin
    insert into public.registrations(id,user_id,event_id,created_at)
    values(gen_random_uuid(),student,target,now()) returning * into signup;
    return to_jsonb(signup);
exception when unique_violation then
    raise sqlstate 'PT409' using message='Already registered';
end $$;

revoke execute on function public.campus_signup(uuid,uuid), public.campus_event(text,uuid,uuid,jsonb), public.campus_cancel(uuid,uuid) from public;
grant execute on function public.campus_signup(uuid,uuid), public.campus_event(text,uuid,uuid,jsonb), public.campus_cancel(uuid,uuid) to anon;
notify pgrst, 'reload schema';
commit;
