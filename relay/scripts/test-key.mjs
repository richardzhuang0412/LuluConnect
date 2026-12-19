// The tooling's way past BLOCK_UNOFFICIAL_CLIENTS (core/official.js): the header X-LuluPet-Test-Key with the value of the Worker
// secret RELAY_TEST_KEY. The value lives in ~/LuluPet-keys/relay-test-key (override: $LULUPET_RELAY_TEST_KEY_FILE); it is read here
// and put in a header, never printed, logged or committed. Without the file the tools send nothing (fine against a relay that is not blocking).
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

export const TEST_HEADER = "X-LuluPet-Test-Key";
export function testKeyFile() { return process.env.LULUPET_RELAY_TEST_KEY_FILE || join(homedir(), "LuluPet-keys", "relay-test-key"); }
/** {"X-LuluPet-Test-Key": key} or {} when there is no key file. */
export function testKeyHeaders() {
  try {
    const key = readFileSync(testKeyFile(), "utf8").trim();
    return key ? { [TEST_HEADER]: key } : {};
  } catch { return {}; }
}
