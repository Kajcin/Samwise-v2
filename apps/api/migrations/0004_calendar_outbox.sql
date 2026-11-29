-- Google Calendar events waiting to catch up with their tasks. Replaces the old pg_net
-- webhook, which lost a change whenever the Edge Function or Google was unreachable.
--
-- A change to a task (or to what its event says: plant name, bed name, places, language)
-- queues the task here, in the same transaction. The API's calendar worker then brings
-- the event in line with the task as it is by then: creates or updates it while the task
-- exists, deletes it once the task is gone. One row per task; queuing it again only
-- bumps its revision, so a worker that synced an older revision leaves the row for
-- another round. Only users with a working connection get rows.
create sequence calendar_outbox_revision_seq;

create table calendar_outbox (
  task_id uuid primary key, -- no foreign key: the task may already be deleted
  user_id uuid not null references users(id) on delete cascade,
  -- The task's event id when it was queued; needed to delete the event once the task is gone.
  event_id text,
  revision bigint not null default nextval('calendar_outbox_revision_seq'),
  attempts int not null default 0,
  next_attempt_at timestamptz not null default now(),
  last_error text
);

create index calendar_outbox_by_next_attempt on calendar_outbox (next_attempt_at);
create index calendar_outbox_by_user on calendar_outbox (user_id);
