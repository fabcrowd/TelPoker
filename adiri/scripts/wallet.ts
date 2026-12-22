import { formatEther } from "viem";
import { createReadClient } from "../src/client.js";
import { addressOfKeyFile } from "../src/key.js";
import { explorerRoot, ADIRI } from "../src/network.js";

// Prints the test wallet's address, balance and nonce on real Adiri, so the owner knows where to send faucet TEL
// and the funded run can be started once the balance is above zero. Never prints the key.
async function main(): Promise<void> {
  const address = addressOfKeyFile();
  const client = createReadClient("real");
  const [chainId, balance, nonce] = await Promise.all([
    client.getChainId(),
    client.getBalance({ address }),
    client.getTransactionCount({ address }),
  ]);
  if (chainId !== ADIRI.chainId) throw new Error(`the RPC reports chain ${chainId}, the Adiri preset is ${ADIRI.chainId}`);
  process.stdout.write(
    `ADIRI test wallet ${address}\nbalance ${formatEther(balance)} TEL (${balance} wei), nonce ${nonce}, chain ${chainId}\n${explorerRoot(ADIRI)}/address/${address}\n`,
  );
}

main().catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? error.message : "wallet read failed"}\n`);
  process.exitCode = 1;
});
