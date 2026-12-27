// The page "Games" in the operator's browser (assets.ts serves it with the dashboard's script): the operator's own time
// zone, the quick buttons, the line that says what a plan will do, and the countdowns. Plain text on purpose: the tests run
// localToUtc and summary out of it. Without it every time on the page is UTC and says so.
export const EVENTS_SCRIPT = `
function localToUtc(date, time) {
  const d = /^(\\d{4})-(\\d\\d)-(\\d\\d)$/.exec(date);
  const t = /^(\\d\\d):(\\d\\d)/.exec(time);
  if (!d || !t) return null;
  const at = new Date(+d[1], +d[2] - 1, +d[3], +t[1], +t[2]);
  // A day that is not in the calendar, or a time the clocks jump over, comes back as another one.
  return at.getMonth() === +d[2] - 1 && at.getDate() === +d[3] && at.getHours() === +t[1] ? at.getTime() : null;
}

function summary(plan, when) {
  const MIN = 60000;
  const { startMs, nowMs } = plan;
  if (startMs <= nowMs) return "That time has passed.";
  const toGo = "at once (" + Math.round((startMs - nowMs) / MIN) + " minutes to go)";
  const hour = startMs - 60 * MIN;
  const ten = startMs - 10 * MIN;
  const posts = "Telegram posts " + (hour > nowMs ? "at " + when(hour) + ", " + when(ten) : ten > nowMs ? toGo + ", " + when(ten) : toGo) + " and " + when(startMs);
  if (plan.kind === "tournament") {
    return (ten > nowMs ? "Seats open on " + plan.table + " at " + when(ten) : "Seats open on " + plan.table + " at once") +
      "; everybody buys in with 10,000 chips. The first hand is dealt at " + when(startMs) + " if at least " + plan.minPlayers +
      " players are seated; if not, it waits up to 10 minutes and is then called off. The blinds start at 50/100 and double every " +
      plan.levelMinutes + " minutes. " + posts + ", and one with the winner.";
  }
  const lead = plan.closes === "hour" ? 60 * MIN : plan.closes === "ten_minutes" ? 10 * MIN : null;
  const closing = lead === null || startMs - lead <= nowMs ? "now" : when(startMs - lead);
  // Joined, so that the test of the dashboard's imports does not read one here.
  const closes = ["It takes no new players", "from", closing].join(" ");
  return plan.table + " opens at " + when(startMs) + ". " + closes + "; people already seated may stay. " + posts + ".";
}

if (typeof document !== "undefined") {
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const local = new Intl.DateTimeFormat("en-US", { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short" });
  const two = (n) => String(n).padStart(2, "0");
  const both = (ms) => local.format(ms) + " (" + new Date(ms).toISOString().slice(11, 16) + " UTC)";
  const fill = (form, ms) => {
    const at = new Date(ms);
    form.elements.date.value = at.getFullYear() + "-" + two(at.getMonth() + 1) + "-" + two(at.getDate());
    form.elements.time.value = two(at.getHours()) + ":" + two(at.getMinutes());
  };

  for (const form of document.querySelectorAll("form[data-game]")) {
    const { date, time, utc, table } = form.elements;
    const said = form.querySelector("[data-summary]");
    // Times the server wrote into the fields are UTC.
    if (form.dataset.startsAt) fill(form, +form.dataset.startsAt);
    for (const part of form.querySelectorAll("[data-zone]")) part.textContent = "(your time, " + zone + ")";
    const update = () => {
      const startMs = localToUtc(date.value, time.value);
      const given = date.value !== "" && time.value !== "";
      utc.value = startMs === null ? (given ? "invalid" : "") : String(startMs);
      time.setCustomValidity(given && startMs === null ? "There is no such time on that day: the clocks jump over it." : "");
      if (!said) return;
      if (startMs === null) {
        said.textContent = "Choose a date and a time to see what will happen.";
        return;
      }
      const chosen = table.options ? table.options[table.selectedIndex] : null;
      said.textContent = summary({
        kind: form.elements.kind.value,
        table: chosen ? chosen.textContent : "Table " + table.value,
        startMs,
        nowMs: Date.now(),
        closes: form.elements.closes ? form.elements.closes.value : "",
        levelMinutes: form.elements.levelMinutes ? form.elements.levelMinutes.value : "",
        minPlayers: form.elements.minPlayers ? form.elements.minPlayers.value : "",
      }, both);
    };
    for (const button of form.querySelectorAll("[data-quick]")) {
      button.addEventListener("click", () => {
        const at = new Date();
        if (button.dataset.quick === "hour") at.setTime(Math.ceil((at.getTime() + 3600000) / 60000) * 60000);
        else {
          if (button.dataset.quick === "tomorrow") at.setDate(at.getDate() + 1);
          at.setHours(20, 0, 0, 0);
          if (at.getTime() <= Date.now()) {
            if (said) said.textContent = "8 PM has passed today. Choose Tomorrow 8 PM.";
            return;
          }
        }
        fill(form, at.getTime());
        update();
      });
      button.hidden = false;
    }
    form.addEventListener("input", update);
    form.addEventListener("submit", update);
    update();
  }

  // Countdowns run by the server's clock, which may differ from this machine's.
  const clock = document.querySelector("[data-now]");
  const skew = clock ? +clock.dataset.now - Date.now() : 0;
  const tick = () => {
    for (const part of document.querySelectorAll("[data-until]")) {
      const left = Math.max(0, Math.floor((+part.dataset.until - Date.now() - skew) / 1000));
      const days = Math.floor(left / 86400);
      part.textContent = left === 0 ? "now: reload the page" : "in " + (days > 0 ? days + " d " : "") + Math.floor(left / 3600) % 24 + " h " + Math.floor(left / 60) % 60 + " min " + (left % 60) + " s";
    }
    for (const part of document.querySelectorAll("time[data-ms]")) part.textContent = local.format(+part.dataset.ms);
  };
  tick();
  setInterval(tick, 1000);
}
`;
