-- Display-only, written by the player. Null means the automatic portrait, drawn from the username (PLAN 3.11).
alter table players add column portrait text null check (portrait ~ '^([0-9]{1,2}\.){5}[0-9]{1,2}$');
