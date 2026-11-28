-- Sign-in sessions. The browser holds a random token in an httpOnly cookie; the database
-- only stores its SHA-256 hash, so a leaked database (or backup) can't be used to sign in.
create table sessions (
  id text primary key, -- hex SHA-256 of the cookie's token
  user_id uuid not null references users(id) on delete cascade,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null
);

create index sessions_by_user on sessions (user_id);
create index sessions_by_expiry on sessions (expires_at);
