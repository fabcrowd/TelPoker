-- A room for each table beside the Global room (PLAN 3.11). Null is the Global room, so every older message stays in it.
alter table chat_messages add column table_id integer null check (table_id > 0);

-- The newest messages of one room.
create index chat_messages_room_idx on chat_messages (table_id, id desc) where removed_at is null;
