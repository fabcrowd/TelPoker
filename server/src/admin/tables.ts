// What the dashboard calls a table. A replacement keeps the number people know (TABLE_NUMBERS), and the operator needs the
// id too, which everything technical uses.

/** Table id to the number people know it by, for replacement tables only. */
export type TableNumbers = ReadonlyMap<number, number>;

/** `tableId:number,tableId:number`, as the game server reads it (config.ts), which the dashboard does not import. */
export function parseTableNumbers(value: string): Map<number, number> {
  const bad = (message: string): Error => new Error(`Invalid config key TABLE_NUMBERS: ${message}`);
  const numbers = new Map<number, number>();
  for (const entry of value.split(",").map((v) => v.trim()).filter(Boolean)) {
    const match = /^([1-9][0-9]{0,8}):([1-9][0-9]{0,8})$/.exec(entry);
    if (match === null) throw bad("must be comma-separated tableId:number entries, both from 1");
    const [table, number] = [Number(match[1]), Number(match[2])];
    if (numbers.has(table)) throw bad(`table ${table} is listed twice`);
    if ([...numbers.values()].includes(number)) throw bad(`number ${number} is given twice`);
    numbers.set(table, number);
  }
  // The dashboard has no TABLE_IDS: the tables it knows to be in service are the ones listed.
  for (const [table, number] of numbers) if (number !== table && numbers.has(number)) throw bad(`number ${number} is the id of another table in service`);
  return numbers;
}

/** "Table 8 (id 17)", "Table 9", or "Table 8 (id 8, replaced)" for a table whose number another one has now. */
export function tableLabel(numbers: TableNumbers, id: number): string {
  const number = numbers.get(id);
  if (number !== undefined) return number === id ? `Table ${id}` : `Table ${number} (id ${id})`;
  return [...numbers.values()].includes(id) ? `Table ${id} (id ${id}, replaced)` : `Table ${id}`;
}

/** A table the game server has named: its own name stays without the setting. */
export const liveName = (numbers: TableNumbers, table: { id: number; name: string }): string => (numbers.size === 0 ? table.name : tableLabel(numbers, table.id));

/** The label inside a sentence. */
export const tableInText = (numbers: TableNumbers, id: number): string => tableLabel(numbers, id).replace("T", "t");

/** A cell of a column headed "Table", which without the setting shows what it always did. */
export const tableCell = (numbers: TableNumbers, stored: string): string =>
  numbers.size === 0 ? stored : tableLabel(numbers, Number(stored.slice(stored.lastIndexOf(":") + 1)));
