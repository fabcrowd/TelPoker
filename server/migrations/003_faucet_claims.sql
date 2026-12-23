-- One test-TEL claim per account. A row has three states: reserved (no transfer), sent (nonce, hash and signed bytes,
-- stored before the transfer is broadcast, not confirmed) and confirmed. A row is removed only when its transfer can
-- never land (reverted, or its nonce used by another transaction) or was never broadcast. raw_tx is the signed
-- transaction as broadcast, public data: the same bytes are sent again when the node may not have them.
create table faucet_claims (
  address text primary key check (address ~ '^0x[0-9a-f]{40}$'),
  amount_wei numeric(78,0) not null,
  nonce integer null,
  tx_hash text null,
  raw_tx text null,
  broadcast_at timestamptz null,
  client_key text not null,
  created_at timestamptz not null,
  confirmed_at timestamptz null check (confirmed_at is null or tx_hash is not null),
  check ((nonce is null) = (tx_hash is null)),
  check ((nonce is null) = (raw_tx is null)),
  check ((nonce is null) = (broadcast_at is null))
);

create index faucet_claims_created_at_idx on faucet_claims (created_at);
