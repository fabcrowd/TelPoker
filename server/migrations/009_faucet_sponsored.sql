-- A claim paid straight into the lobby balance calls PlayerVault.sponsorDeposit: this is that vault, and null for a
-- plain transfer. A sponsored transaction that reverts moved no TEL, so its row is released; a plain one stays failed.
alter table faucet_claims add column sponsor_vault text null;
