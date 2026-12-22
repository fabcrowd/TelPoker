-- Every leaderboard and profile request asks whether seeded hands exist. Without them, that read the whole table.
create index hands_seed_idx on hands (source) where source = 'seed';
