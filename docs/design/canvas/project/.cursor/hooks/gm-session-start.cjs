/** Auto-installed Global Mind hook — do not edit; overwritten on session start. */
const path = require("path");
const home = process.env.USERPROFILE || process.env.HOME || "";
require(path.join(home, ".cursor", "hooks", "global-mind-session-start.js"));
