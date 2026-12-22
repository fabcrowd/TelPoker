import { describe, expect, it, vi } from "vitest";
import { rpcReader } from "./readClient";

interface Sent {
  id: number;
  method: string;
}

/** An endpoint that answers each request with its method name; `batch` decides how it treats an array. */
function endpoint(batch: (list: Sent[]) => Response) {
  const bodies: (Sent | Sent[])[] = [];
  const fetcher = vi.fn(async (_url: string, init: { body: string }) => {
    const body = JSON.parse(init.body) as Sent | Sent[];
    bodies.push(body);
    return Array.isArray(body) ? batch(body) : new Response(JSON.stringify({ id: body.id, result: body.method }));
  });
  return { reader: rpcReader("https://rpc.example", fetcher as unknown as typeof fetch), bodies };
}
const both = (reader: ReturnType<typeof rpcReader>) => Promise.allSettled([reader.request({ method: "eth_getBalance" }), reader.request({ method: "eth_call" })]);
const values = (list: PromiseSettledResult<unknown>[]) => list.map((r) => (r.status === "fulfilled" ? r.value : String(r.reason)));

describe("rpcReader batches", () => {
  it("sends reads made together as one request and matches the answers by id", async () => {
    const { reader, bodies } = endpoint((list) => new Response(JSON.stringify([...list].reverse().map((r) => ({ id: r.id, result: r.method })))));
    expect(values(await both(reader))).toEqual(["eth_getBalance", "eth_call"]);
    expect(bodies).toHaveLength(1);
  });

  it("fails only the read whose answer is an error or is missing", async () => {
    const { reader } = endpoint((list) => new Response(JSON.stringify([{ id: list[0]!.id, result: "0x1" }, { id: list[1]!.id, error: { message: "reverted" } }])));
    expect(values(await both(reader))).toEqual(["0x1", "Error: reverted"]);
    const { reader: short } = endpoint((list) => new Response(JSON.stringify([{ id: list[0]!.id, result: "0x1" }])));
    expect((await both(short)).map((r) => r.status)).toEqual(["fulfilled", "rejected"]);
  });

  it("sends the reads one by one, from then on too, when the endpoint takes no batch", async () => {
    for (const refuse of [() => new Response(JSON.stringify({ error: { message: "no batch" } })), () => new Response("no", { status: 400 })]) {
      const { reader, bodies } = endpoint(refuse);
      expect(values(await both(reader))).toEqual(["eth_getBalance", "eth_call"]);
      expect(values(await both(reader))).toEqual(["eth_getBalance", "eth_call"]);
      expect(bodies.filter(Array.isArray)).toHaveLength(1);
      expect(bodies).toHaveLength(5);
    }
  });

  it("fails every read, with no extra requests, when the endpoint is down or limits the rate", async () => {
    for (const status of [503, 429]) {
      const { reader, bodies } = endpoint(() => new Response("no", { status }));
      expect((await both(reader)).map((r) => r.status)).toEqual(["rejected", "rejected"]);
      expect(bodies).toHaveLength(1);
    }
  });
});
