-- Scheduled tables and tournaments (PLAN 3.18). The operator's dashboard writes events; the game server reads them.
create table table_events (
  id integer generated always as identity primary key,
  table_id integer not null check (table_id > 0),
  kind text not null check (kind in ('open', 'tournament')),
  name text not null check (char_length(name) between 1 and 40),
  starts_at timestamptz not null,
  -- From when the table takes no new players.
  closes_at timestamptz not null check (closes_at <= starts_at),
  level_minutes integer null check (level_minutes in (5, 8, 10)),
  min_players integer null check (min_players between 2 and 6),
  created_by text not null,
  created_at timestamptz not null,
  called_off_at timestamptz null,
  call_off_reason text null,
  started_at timestamptz null,
  finished_at timestamptz null,
  check ((kind = 'tournament') = (level_minutes is not null)),
  check ((kind = 'tournament') = (min_players is not null)),
  check ((called_off_at is null) = (call_off_reason is null)),
  check (called_off_at is null or finished_at is null)
);

-- One event per table that is still to come or running. The repo finishes an opening whose time has passed before it plans.
create unique index table_events_one_ahead on table_events (table_id) where finished_at is null and called_off_at is null;

create table tournament_results (
  event_id integer not null references table_events (id),
  address text not null check (address ~ '^0x[0-9a-f]{40}$'),
  place integer not null check (place >= 1),
  reason text not null check (reason in ('won', 'out_of_chips', 'left', 'removed')),
  -- Wei the player took from the table.
  chips numeric(78,0) not null check (chips >= 0),
  at timestamptz not null,
  primary key (event_id, address)
);
