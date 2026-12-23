-- Confirmed test-TEL transfers set aside from faucet_claims, so that an account which received less than the current
-- claim amount can claim the difference in a new row there. What an account received is the sum of these rows and its
-- confirmed row in faucet_claims. These rows are never changed or removed; they count in the daily caps by created_at.
create table faucet_claims_settled (
  address text not null check (address ~ '^0x[0-9a-f]{40}$'),
  amount_wei numeric(78,0) not null,
  nonce integer not null,
  tx_hash text not null unique,
  client_key text not null,
  created_at timestamptz not null,
  confirmed_at timestamptz not null
);

create index faucet_claims_settled_address_idx on faucet_claims_settled (address);
create index faucet_claims_settled_created_at_idx on faucet_claims_settled (created_at);
