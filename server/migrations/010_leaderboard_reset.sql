-- The leaderboard starts over without deleting anything: it counts hands that ended at or after `since`.
-- To reset it again: update leaderboard_reset set since = now();
create table leaderboard_reset (
  only_row boolean primary key default true check (only_row),
  since timestamptz not null default now()
);
insert into leaderboard_reset default values;

-- What a hand counts for the leaderboard: only chips that moved between people (src/stats/people.ts), computed when the
-- hand is stored. Null on a house bot's row and on hands stored before this; a null never counts as a result.
alter table player_hand_facts add column people_net_wei numeric null;
alter table player_hand_facts add column people_net_centi_bb numeric null;
-- True when another person was dealt into the hand: only those hands count towards BB/100 and its minimum.
alter table player_hand_facts add column with_people boolean null;
