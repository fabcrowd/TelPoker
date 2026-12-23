// Opens the private admin dashboard: an SSH tunnel to the API host, then http://127.0.0.1:4300 in the browser.
// The dashboard has no public address. Whoever holds the SSH key can open it, and nobody else.
// Close it with Ctrl+C. Another host, port or key: ADMIN_SSH_HOST, ADMIN_SSH_PORT, ADMIN_SSH_KEY.
import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { homedir } from "node:os";
import { join } from "node:path";

const PORT = 4300;
const URL_SHOWN = `http://127.0.0.1:${PORT}`;
const WAIT_MS = 30_000;
const POLL_MS = 500;
const host = process.env.ADMIN_SSH_HOST ?? "root@153.79.232.241";
const sshPort = process.env.ADMIN_SSH_PORT ?? "22022";
const key = process.env.ADMIN_SSH_KEY ?? join(homedir(), ".ssh", "telcoinpoker_vps");

/** False only when something already listens there. A machine without IPv6 has nothing listening on ::1. */
const isFree = (address) =>
  new Promise((resolve) => {
    const probe = createServer();
    probe.once("error", (error) => resolve(error.code === "EADDRNOTAVAIL" || error.code === "EAFNOSUPPORT"));
    probe.listen(PORT, address, () => probe.close(() => resolve(true)));
  });
// Without this check another program's page on the same port would pass for the dashboard.
if (!(await isFree("127.0.0.1")) || !(await isFree("::1"))) {
  console.error(`Port ${PORT} is already in use on this computer: the dashboard may be open in another window. Close that program first.`);
  process.exit(1);
}

const answers = () => fetch(`http://127.0.0.1:${PORT}/healthz`, { signal: AbortSignal.timeout(2_000) }).then((r) => r.ok, () => false);

function openBrowser() {
  const [command, args] =
    process.platform === "win32" ? ["explorer.exe", [URL_SHOWN]] : process.platform === "darwin" ? ["open", [URL_SHOWN]] : ["xdg-open", [URL_SHOWN]];
  spawn(command, args, { stdio: "ignore", detached: true }).on("error", () => undefined).unref();
}

const args = ["-N", "-i", key, "-p", sshPort, "-L", `127.0.0.1:${PORT}:127.0.0.1:${PORT}`];
const options = ["ExitOnForwardFailure=yes", "IdentitiesOnly=yes", "ServerAliveInterval=30", "ServerAliveCountMax=3"];
const ssh = spawn("ssh", [...args, ...options.flatMap((o) => ["-o", o]), host], { stdio: ["inherit", "inherit", "inherit"] });
let ended = false;
let failed = false;
ssh.on("error", (error) => {
  console.error(`ssh could not start: ${error.message}`);
  process.exit(1);
});
ssh.on("close", (code) => {
  ended = true;
  console.log("The tunnel is closed.");
  process.exit(failed ? 1 : (code ?? 0));
});
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => ssh.kill());

const deadline = Date.now() + WAIT_MS;
let up = false;
while (!up && !ended && Date.now() < deadline) {
  await new Promise((resolve) => setTimeout(resolve, POLL_MS));
  up = !ended && (await answers());
}
if (up) {
  console.log(`The dashboard is open at ${URL_SHOWN}. Keep this window open; Ctrl+C closes the tunnel.`);
  if (!process.argv.includes("--no-browser")) openBrowser();
} else if (!ended) {
  console.error(`No answer through SSH within ${WAIT_MS / 1000} s. Either SSH did not log in, or the admin service is not running on the host (docs/LAUNCH.md section 9).`);
  failed = true;
  ssh.kill();
}
