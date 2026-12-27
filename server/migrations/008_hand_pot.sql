-- The settled pot of a hand: what every seat committed, the uncalled bet left out. Rows from before this migration keep NULL.
-- Nullable and without a default, so adding it does not rewrite the table, and a server that does not know it still inserts.
alter table hands add column pot_wei numeric(78,0);
