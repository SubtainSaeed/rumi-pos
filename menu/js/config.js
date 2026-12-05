/* Cloud connection for online ordering. Filled in when the café's Supabase project is created.
   The anon key is public by design: it can only read the menu and call place_online_order /
   online_order_status (enforced by database permissions and RLS). Leave empty to show the menu only. */
var RUMI_CLOUD = { url: "", anonKey: "" };
