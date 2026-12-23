// The smallest safe HTML builder: every inserted value is escaped unless it was made by html`` itself.
const MARK = Symbol("html");
export interface Html {
  readonly [MARK]: string;
}
type Value = Html | string | number | null | false | readonly Html[];

const ESCAPES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };

function text(value: Value): string {
  if (value === null || value === false) return "";
  if (typeof value === "string" || typeof value === "number") return String(value).replace(/[&<>"']/g, (c) => ESCAPES[c] as string);
  return Array.isArray(value) ? value.map(text).join("") : (value as Html)[MARK];
}

export function html(parts: TemplateStringsArray, ...values: Value[]): Html {
  return { [MARK]: parts.reduce((out, part, i) => out + text(values[i - 1] ?? null) + part) };
}

export const render = (page: Html): string => page[MARK];
