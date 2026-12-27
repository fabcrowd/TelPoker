-- Who started a tournament, and what the server needs after a restart to place them (PLAN 3.18): the chain's seats alone
-- cannot tell a player who lost every chip from one who left.
create table tournament_entrants (
  event_id integer not null references table_events (id),
  address text not null check (address ~ '^0x[0-9a-f]{40}$'),
  -- Where they sat at the start: the last way to choose a winner among those who go out together.
  seat smallint not null,
  -- The stack at the start of the hand `hand_id`, or the start stack before any.
  stack numeric(78,0) not null check (stack >= 0),
  -- What that hand's settlement leaves, written before it is sent; it counts unless the chain voided the hand.
  stack_after numeric(78,0) null check (stack_after >= 0),
  hand_id text null,
  -- The server removed the seat (offline, timed out, no session key), as against the player leaving.
  removed boolean not null default false,
  primary key (event_id, address)
);
