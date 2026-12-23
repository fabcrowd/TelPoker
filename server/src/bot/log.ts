// JSON lines, in the shape of the table service's log (src/main.ts).
export interface Logger {
  info(fields: object, msg: string): void;
  warn(fields: object, msg: string): void;
  error(fields: object, msg: string): void;
  /** A logger that puts `fields` on every line. */
  child(fields: object): Logger;
}

export function createLogger(write: (line: string) => void = (line) => void process.stderr.write(line), bound: object = {}): Logger {
  const at = (level: string) => (fields: object, msg: string): void => write(`${JSON.stringify({ level, msg, ...bound, ...fields })}\n`);
  return { info: at("info"), warn: at("warn"), error: at("error"), child: (fields) => createLogger(write, { ...bound, ...fields }) };
}

const MAX_REASON = 300;

/** The first line of an error, with anything as long as a key or a signature removed. */
export function reason(error: unknown): string {
  const record = error as { shortMessage?: unknown; message?: unknown } | null;
  const raw = typeof record?.shortMessage === "string" ? record.shortMessage : typeof record?.message === "string" ? record.message : String(error);
  return (raw.split("\n")[0] ?? "error").replace(/(0x)?[0-9a-fA-F]{64,}/g, "[hex]").slice(0, MAX_REASON);
}
