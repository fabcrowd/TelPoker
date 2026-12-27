// The dashboard's pages beyond the overview, in one list, so that the real process and the preview run the same ones.
import { chainPage } from "./chain/page";
import { chatPage } from "./chat";
import type { PageModule } from "./context";
import { ecosystemPage } from "./ecosystem";
import { eventsPage } from "./events/page";
import { adminsPage } from "./pass/admins";
import { playersPage } from "./players/list";
import { profilePage } from "./players/profile";
import { supportActions, supportSection } from "./players/support";

/** The support actions come before the profile that shows their forms. */
export const MODULES: readonly PageModule[] = [supportActions, playersPage, profilePage([supportSection]), ecosystemPage, chainPage, chatPage, adminsPage, eventsPage];
