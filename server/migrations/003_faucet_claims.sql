-- One test-TEL claim per account. A row has three states: reserved (no tx_hash), sent (tx_hash, not confirmed) and
-- confirmed. A transfer that failed, reverted or was given up removes its row.
create table faucet_claims (
  address text primary key check (address ~ '^0x[0-9a-f]{40}$'),
  amount_wei numeric(78,0) not null,
  tx_hash text null,
  client_key text not null,
  created_at timestamptz not null,
  confirmed_at timestamptz null check (confirmed_at is null or tx_hash is not null)
);

create index faucet_claims_created_at_idx on faucet_claims (created_at);
