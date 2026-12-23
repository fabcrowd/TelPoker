-- The one chat room of the site (PLAN 3.11). Off chain: a message changes no money, seat or hand.
-- Messages older than the retention time are deleted by the server. removed_at hides a message that a moderator took down.
create table chat_messages (
  id integer generated always as identity primary key,
  address text not null references players (address),
  body text not null check (char_length(body) between 1 and 200),
  created_at timestamptz not null default now(),
  removed_at timestamptz null,
  removed_by text null,
  check ((removed_at is null) = (removed_by is null))
);

create index chat_messages_created_at_idx on chat_messages (created_at);

-- A player who may not write until the given time. A later mute replaces the earlier one.
create table chat_mutes (
  address text primary key references players (address),
  muted_until timestamptz not null,
  muted_by text not null
);
