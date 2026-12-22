import { createHash, generateKeyPairSync, sign as nodeSign } from "node:crypto";
import { concatHex, bytesToHex, numberToHex, pad, sha256, type Address, type Hex } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";

// Canonical cross-chain addresses used only as probe targets. They are the same on every EVM chain that has them,
// so they are not network values and do not belong in the shared presets.
export const CREATE2_DEPLOYER: Address = "0x4e59b44847b379578588920cA78FbF26c0B4956C";
export const MULTICALL3: Address = "0xcA11bde05977b3631167028862bE2a173976CA11";
export const ENTRY_POINT_V06: Address = "0x5FF137D4b0FDCD49DcA30c7CF57E578a026d2789";
export const ENTRY_POINT_V07: Address = "0x0000000071727De22E5E9d8BAf0edAc6f37da032";

const precompile = (n: string): Address => `0x${n.padStart(40, "0")}`;
export const PRECOMPILE_ADDRESS = {
  ecrecover: precompile("01"),
  sha256: precompile("02"),
  modexp: precompile("05"),
  bn254Add: precompile("06"),
  bn254Mul: precompile("07"),
  bn254Pairing: precompile("08"),
  blake2f: precompile("09"),
  p256verify: precompile("100"),
} as const;

const word = (n: bigint): Hex => numberToHex(n, { size: 32 });

export interface OpcodeProbe {
  feature: string;
  /** Creation code with no `to`: eth_call runs it and returns what it RETURNs. */
  initcode: Hex;
  /** The call must return exactly this, otherwise the opcode is absent. */
  expected: Hex;
}

const FORTY_TWO = word(42n);

// Each probe stores 42, exercises the opcode, and returns the 32-byte result.
export const OPCODE_PROBES: readonly OpcodeProbe[] = [
  // PUSH1 2a, PUSH0, MSTORE, PUSH1 20, PUSH0, RETURN
  { feature: "opcode.PUSH0", initcode: "0x602a5f5260205ff3", expected: FORTY_TWO },
  // mem[0]=42; MCOPY(dest 0x20, src 0, len 0x20); RETURN mem[0x20..0x40)
  { feature: "opcode.MCOPY", initcode: "0x602a6000526020600060205e60206020f3", expected: FORTY_TWO },
  // TSTORE(0, 42); mem[0]=TLOAD(0); RETURN mem[0..0x20)
  { feature: "opcode.TSTORE_TLOAD", initcode: "0x602a60005d60005c60005260206000f3", expected: FORTY_TWO },
];

export interface PrecompileProbe {
  feature: string;
  to: Address;
  data: Hex;
  /** The known correct answer. Absent or wrong output means the feature is absent. */
  expected: Hex;
}

const BN254_P = 21888242871839275222246405745257275088696311157297823662689037894645226208583n;
const modP = (a: bigint): bigint => ((a % BN254_P) + BN254_P) % BN254_P;

function modPow(base: bigint, exp: bigint): bigint {
  let result = 1n;
  let b = modP(base);
  let e = exp;
  while (e > 0n) {
    if (e & 1n) result = modP(result * b);
    b = modP(b * b);
    e >>= 1n;
  }
  return result;
}

/** 2G on BN254 G1 with G = (1, 2), computed here so no curve constant is typed from memory. */
export function bn254GeneratorDoubled(): { x: bigint; y: bigint } {
  const x = 1n;
  const y = 2n;
  const lambda = modP(3n * x * x * modPow(2n * y, BN254_P - 2n));
  const x3 = modP(lambda * lambda - 2n * x);
  const y3 = modP(lambda * (x - x3) - y);
  return { x: x3, y: y3 };
}

// BN254 G2 generator, encoded as the precompile wants it: imaginary part first.
const G2_X_IMAG = 11559732032986387107991004021392285783925812861821192530917403151452391805634n;
const G2_X_REAL = 10857046999023057135944570762232829481370756359578518086990519993285655852781n;
const G2_Y_IMAG = 4082367875863433681332203403145435568316851327593401208105741076214120093531n;
const G2_Y_REAL = 8495653923123431417604973247489272438418190587263600148770280649306958101930n;

export async function buildPrecompileProbes(): Promise<PrecompileProbe[]> {
  const probes: PrecompileProbe[] = [];

  const account = privateKeyToAccount(generatePrivateKey());
  const hash = sha256("0x616263");
  const signature = await account.sign({ hash });
  const vByte = parseInt(signature.slice(130, 132), 16);
  const v = BigInt(vByte < 27 ? vByte + 27 : vByte);
  probes.push({
    feature: "precompile.ecrecover",
    to: PRECOMPILE_ADDRESS.ecrecover,
    data: concatHex([hash, word(v), `0x${signature.slice(2, 66)}`, `0x${signature.slice(66, 130)}`]),
    expected: pad(account.address, { size: 32 }),
  });

  const shaInput: Hex = "0x616263";
  probes.push({ feature: "precompile.sha256", to: PRECOMPILE_ADDRESS.sha256, data: shaInput, expected: sha256(shaInput) });

  // 2^10 mod 1000 = 24
  probes.push({
    feature: "precompile.modexp",
    to: PRECOMPILE_ADDRESS.modexp,
    data: concatHex([word(1n), word(1n), word(2n), "0x02", "0x0a", "0x03e8"]),
    expected: "0x0018",
  });

  const twoG = bn254GeneratorDoubled();
  const doubled = concatHex([word(twoG.x), word(twoG.y)]);
  probes.push({
    feature: "precompile.bn254Add",
    to: PRECOMPILE_ADDRESS.bn254Add,
    data: concatHex([word(1n), word(2n), word(1n), word(2n)]),
    expected: doubled,
  });
  probes.push({
    feature: "precompile.bn254Mul",
    to: PRECOMPILE_ADDRESS.bn254Mul,
    data: concatHex([word(1n), word(2n), word(2n)]),
    expected: doubled,
  });

  // e(G1, G2) * e(-G1, G2) = 1
  const g2 = concatHex([word(G2_X_IMAG), word(G2_X_REAL), word(G2_Y_IMAG), word(G2_Y_REAL)]);
  probes.push({
    feature: "precompile.bn254Pairing",
    to: PRECOMPILE_ADDRESS.bn254Pairing,
    data: concatHex([word(1n), word(2n), g2, word(1n), word(BN254_P - 2n), g2]),
    expected: word(1n),
  });

  // BLAKE2b-512("abc") through the compression function (EIP-152 vector shape): 12 rounds, final block.
  const h = "48c9bdf267e6096a3ba7ca8485ae67bb2bf894fe72f36e3cf1361d5f3af54fa5d182e6ad7f520e511f6c3e2b8c68059b6bbd41fbabd9831f79217e1319cde05b";
  const m = "616263".padEnd(256, "0");
  const t = "0300000000000000" + "0000000000000000";
  probes.push({
    feature: "precompile.blake2f",
    to: PRECOMPILE_ADDRESS.blake2f,
    data: `0x0000000c${h}${m}${t}01`,
    expected: `0x${createHash("blake2b512").update("abc").digest("hex")}`,
  });

  // P256VERIFY (RIP-7212 / EIP-7951): input = hash, r, s, x, y; a valid signature returns 1.
  const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const message = Buffer.from("adiri p256 probe");
  const digest = createHash("sha256").update(message).digest();
  const rs = nodeSign("sha256", message, { key: privateKey, dsaEncoding: "ieee-p1363" });
  const jwk = publicKey.export({ format: "jwk" });
  const x = Buffer.from(jwk.x ?? "", "base64url");
  const y = Buffer.from(jwk.y ?? "", "base64url");
  probes.push({
    feature: "precompile.p256verify",
    to: PRECOMPILE_ADDRESS.p256verify,
    data: concatHex([bytesToHex(digest), bytesToHex(rs), bytesToHex(x), bytesToHex(y)]),
    expected: word(1n),
  });
  return probes;
}
