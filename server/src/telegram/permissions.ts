// What a person muted for flooding may do: nothing. Telegram lifts it when the mute's time is over.
const all = (allowed: boolean) => ({
  can_send_messages: allowed,
  can_send_audios: allowed,
  can_send_documents: allowed,
  can_send_photos: allowed,
  can_send_videos: allowed,
  can_send_video_notes: allowed,
  can_send_voice_notes: allowed,
  can_send_polls: allowed,
  can_send_other_messages: allowed,
  can_add_web_page_previews: allowed,
  can_react_to_messages: allowed,
  can_change_info: allowed,
  can_invite_users: allowed,
  can_edit_tag: allowed,
  can_pin_messages: allowed,
  can_manage_topics: allowed,
});

export const MUTED = all(false);
