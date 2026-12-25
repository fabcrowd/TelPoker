-- What a player's own hand history shows. All of it is public on chain once a hand has settled, and a hand is written
-- only then. Cards are the table protocol's numbers 0..51 joined with commas; an empty board means none was dealt.
-- Rows from before this migration keep NULL.
alter table hands add column board text;
alter table hands add column settle_tx_hash text;
alter table hands add column rake_wei numeric(78,0);
alter table player_hand_facts add column hole_cards text;
