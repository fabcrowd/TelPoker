import { createKeyFile, defaultKeyFile } from "../src/key.js";

// Creates the Adiri test key outside the repo and prints only its address. Refuses to overwrite an existing key.
try {
  const address = createKeyFile();
  process.stdout.write(`ADIRI test wallet created: ${address}\nKey file: ${defaultKeyFile()}\n`);
} catch (error) {
  process.stderr.write(`${error instanceof Error ? error.message : "keygen failed"}\n`);
  process.exitCode = 1;
}
