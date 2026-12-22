-- All wei columns are NUMERIC(78,0): bigint holds only ~9.2 TEL in wei. Addresses are stored lowercase.

create table players (
  address text primary key check (address ~ '^0x[0-9a-f]{40}$'),
  username text not null,
  username_key text not null,
  -- Self-declared and display-only. Never read it for auth, geo-blocking, KYC or any eligibility check (PLAN 3.7).
  country char(2) not null,
  show_on_leaderboards boolean not null default true,
  -- Written by the compliance mirror / back office (PLAN 3.7), never by the player.
  excluded_reason text null check (excluded_reason in ('staff', 'self_excluded', 'compliance')),
  created_at timestamptz not null default now(),
  constraint players_username_key_unique unique (username_key)
);

create table siwe_nonces (
  nonce text primary key,
  address text not null,
  message text not null,
  expires_at timestamptz not null
);

create table sessions (
  token_hash text primary key,
  address text not null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null
);

create table hands (
  hand_id text primary key,
  table_id text not null,
  ended_at timestamptz not null,
  big_blind_wei numeric(78,0) not null,
  source text not null check (source in ('seed', 'chain'))
);

create table player_hand_facts (
  hand_id text not null references hands (hand_id),
  address text not null,
  ended_at timestamptz not null,
  vpip boolean not null,
  pfr boolean not null,
  three_bet_opp boolean not null,
  three_bet boolean not null,
  cbet_opp boolean not null,
  cbet boolean not null,
  agg_postflop int not null,
  calls_postflop int not null,
  saw_flop boolean not null,
  went_to_showdown boolean not null,
  won_at_showdown boolean not null,
  won_when_saw_flop boolean not null,
  net_wei numeric(78,0) not null,
  net_centi_bb numeric(78,0) not null,
  primary key (hand_id, address)
);

create index player_hand_facts_address_ended_at_idx on player_hand_facts (address, ended_at);
create index player_hand_facts_ended_at_idx on player_hand_facts (ended_at);
create index sessions_expires_at_idx on sessions (expires_at);
