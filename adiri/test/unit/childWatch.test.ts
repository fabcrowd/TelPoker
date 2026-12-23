import { spawn, type ChildProcess } from "node:child_process";
import { EventEmitter } from "node:events";
import { describe, expect, it } from "vitest";
import { childExitFailure, ChildWatch, forkNodeWarning, type ChildExit } from "../../src/table/browser/childWatch.js";
import { childWatch, SERVER_STOPPED_LINE, stopAtClose, stopChild, stopServer, uncleanStopProblem, type Child } from "../../src/table/browser/children.js";

const LIBUV_EXIT = 3221226505;
const exit = (over: Partial<ChildExit> = {}): ChildExit => ({
  name: "house bots", code: 1, signal: null, tail: ["bot 1 connecting to the table", "last words"], stoppedByRun: false, ...over,
});

describe("is a child's exit a failure of the run", () => {
  it("is not when the run stopped the child itself", () => {
    expect(childExitFailure(exit({ stoppedByRun: true }), "win32", "v24.15.0")).toBeNull();
  });

  it("is when the child ended by itself, with any exit code, and names the child, the code and the output", () => {
    for (const code of [0, 1]) {
      const message = childExitFailure(exit({ code }), "linux", "v22.0.0");
      expect(message).toContain(`house bots exited with code ${code}`);
      expect(message).toContain("bot 1 connecting to the table\nlast words");
    }
  });

  it("names the signal of a child that was killed without an exit code", () => {
    expect(childExitFailure(exit({ code: null, signal: "SIGSEGV" }), "linux", "v22.0.0")).toContain("house bots exited on signal SIGSEGV");
  });

  it("says what exit code 3221226505 is on Windows with Node 24.15.0", () => {
    const message = childExitFailure(exit({ code: LIBUV_EXIT }), "win32", "v24.15.0");
    expect(message).toContain("nodejs/node issue 63620");
    expect(message).toContain("fixed in Node 24.16.0");
  });

  it("says nothing about libuv on another version, another platform or another code", () => {
    for (const [code, platform, version] of [[LIBUV_EXIT, "win32", "v24.16.0"], [LIBUV_EXIT, "linux", "v24.15.0"], [1, "win32", "v24.15.0"]] as const) {
      expect(childExitFailure(exit({ code }), platform, version)).not.toContain("63620");
    }
  });
});

describe("the warning a fork run prints before it starts", () => {
  it("is one line on Windows with Node 24.15.0", () => {
    const line = forkNodeWarning("win32", "v24.15.0");
    expect(line).toContain("nodejs/node issue 63620");
    expect(line).not.toContain("\n");
  });

  it("is absent on an unaffected version or platform", () => {
    expect(forkNodeWarning("win32", "v24.16.0")).toBeNull();
    expect(forkNodeWarning("win32", "v24.14.0")).toBeNull();
    expect(forkNodeWarning("linux", "v24.15.0")).toBeNull();
  });
});

/** A real child that writes one line and then ends with `code`, or stays up when `code` is null. */
function childOf(name: string, code: number | null): Child {
  const then = code === null ? "setInterval(() => undefined, 1000)" : `setTimeout(() => process.exit(${code}), 100)`;
  const proc = spawn(process.execPath, ["-e", `process.stdout.write("hello\\n"); ${then}`], { stdio: ["pipe", "pipe", "ignore"] });
  const child: Child = { name, proc, tail: [] };
  proc.stdout?.on("data", (data: Buffer) => child.tail.push(data.toString("utf8").trim()));
  return child;
}
/** A server that waits for the stop line on stdin, then exits with `code`, after the clean-stop line when `clean`. */
function serverOf(code: number, clean: boolean): Child {
  const say = clean ? `process.stdout.write(${JSON.stringify(`${SERVER_STOPPED_LINE}\n`)});` : "";
  const proc = spawn(process.execPath, ["-e", `process.stdin.once("data", () => { ${say} process.exitCode = ${code}; process.stdin.destroy(); })`], { stdio: ["pipe", "pipe", "ignore"] });
  const child: Child = { name: "server", proc, tail: [] };
  proc.stdout?.on("data", (data: Buffer) => child.tail.push(data.toString("utf8").trim()));
  return child;
}
/** A child whose exit and close the test emits itself. */
function fakeChild(name: string): { child: Child; proc: EventEmitter } {
  const proc = new EventEmitter();
  return { child: { name, proc: proc as unknown as ChildProcess, tail: [] }, proc };
}
const exited = (child: Child): Promise<void> => new Promise((resolve) => void child.proc.once("close", () => resolve()));
const never = (): Promise<never> => new Promise<never>(() => undefined);

describe("a run watching its children", () => {
  it("fails a step that would never end as soon as a child dies, and says so at once", async () => {
    const printed: string[] = [];
    const watch = new ChildWatch((line) => printed.push(line), stopChild);
    watch.add(childOf("web", 7));
    await expect(watch.guard(never)).rejects.toThrow(/web exited with code 7[\s\S]*hello/);
    expect(printed.join("\n")).toContain("web exited with code 7");
  });

  it("reports the death in place of the step that failed because of it", async () => {
    const watch = new ChildWatch(() => undefined, stopChild);
    const child = childOf("server", 3);
    watch.add(child);
    const step = async (): Promise<void> => {
      await exited(child);
      throw new Error("fetch failed");
    };
    await expect(watch.guard(step)).rejects.toThrow("server exited with code 3");
    expect(watch.withDeath("fetch failed")).toMatch(/^server exited with code 3[\s\S]*fetch failed$/);
  });

  it("does not let a run pass whose last step ended after a child died", async () => {
    const watch = new ChildWatch(() => undefined, stopChild);
    const child = childOf("server", 0);
    watch.add(child);
    await expect(watch.guard(() => exited(child))).rejects.toThrow("server exited with code 0");
  });

  it("stops a child that is started after the run has already failed", async () => {
    const watch = new ChildWatch(() => undefined, stopChild);
    watch.add(childOf("web", 1));
    await expect(watch.guard(never)).rejects.toThrow();
    const late = childOf("house bots", null);
    const closed = exited(late);
    watch.add(late);
    await closed;
  });

  it("leaves the run's result alone when nothing died", async () => {
    const watch = new ChildWatch(() => undefined, stopChild);
    await expect(watch.guard(async () => "done")).resolves.toBe("done");
    expect(watch.withDeath(undefined)).toBeUndefined();
    expect(watch.withDeath("layout problems: 1")).toBe("layout problems: 1");
  });

  it("throws from check only once a child has died, so that abandoned steps can end themselves", async () => {
    const watch = new ChildWatch(() => undefined, stopChild);
    expect(() => watch.check()).not.toThrow();
    expect(watch.failed).toBe(false);
    watch.add(childOf("web", 2));
    await expect(watch.guard(never)).rejects.toThrow();
    expect(() => watch.check()).toThrow("web exited with code 2");
    expect(watch.failed).toBe(true);
  });

  it("leaves a late child alone in a run that does not guard its steps", async () => {
    const killed: string[] = [];
    const watch = new ChildWatch(() => undefined, (child) => void killed.push(child.name));
    const first = childOf("web", 1);
    watch.add(first);
    await exited(first);
    watch.add(fakeChild("server").child);
    expect(killed).toEqual([]);
  });

  it("waits for the dead child's output when the steps end between its exit and its close", async () => {
    const watch = new ChildWatch(() => undefined, stopChild);
    const { child, proc } = fakeChild("web");
    watch.add(child);
    const result = watch.guard(async () => {
      proc.emit("exit", 1, null);
      setTimeout(() => {
        child.tail.push("last words");
        proc.emit("close");
      }, 20);
    });
    await expect(result).rejects.toThrow(/web exited with code 1[\s\S]*last words/);
  });

  it("does not repeat a death that the run's failure already names", async () => {
    const watch = new ChildWatch(() => undefined, stopChild);
    watch.add(childOf("web", 4));
    const death = await watch.guard(never).catch((e: unknown) => (e as Error).message);
    const failure = `${death}\n--- web output (tail) ---`;
    expect(watch.withDeath(failure)).toBe(failure);
  });

  it("does not count a child the run stops itself, by kill or by the server's stdin", async () => {
    const killed = childOf("web", null);
    const asked = serverOf(0, true);
    childWatch.add(killed);
    childWatch.add(asked);
    const closed = [exited(killed), exited(asked)];
    stopChild(killed);
    expect(await stopServer(asked, () => undefined, 10_000)).toBe("graceful");
    await Promise.all(closed);
    expect(childWatch.withDeath(undefined)).toBeUndefined();
  });
});

describe("a server's stop at the end of a run", () => {
  it("fails the run when it was unclean, and tells the run how it went", async () => {
    const outcome = await stopAtClose(serverOf(1, false), "open", "fork", () => undefined);
    expect(outcome).toBe("unclean");
    expect(uncleanStopProblem(outcome)).toContain("unclean stop");
  });

  it("is no problem when clean, or forced on purpose", async () => {
    expect(uncleanStopProblem(await stopAtClose(serverOf(0, true), "open", "fork", () => undefined))).toBeNull();
    expect(uncleanStopProblem(await stopAtClose(serverOf(0, true), "scripted", "fork", () => undefined))).toBeNull();
  });
});
