// Links the globally installed Pi packages into .pi/node_modules so tests and tsc resolve the same
// versions the running Pi loads extensions against.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, rmSync, symlinkSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const globalRoot = execFileSync("npm", ["root", "-g"], { encoding: "utf8" }).trim();
const pi = join(globalRoot, "@earendil-works", "pi-coding-agent");
if (!existsSync(pi)) throw new Error(`Pi is not installed globally under ${globalRoot}`);

const links = {
  "@earendil-works/pi-coding-agent": pi,
  "@earendil-works/pi-ai": join(pi, "node_modules/@earendil-works/pi-ai"),
  "@earendil-works/pi-tui": join(pi, "node_modules/@earendil-works/pi-tui"),
  "@earendil-works/pi-agent-core": join(pi, "node_modules/@earendil-works/pi-agent-core"),
  typebox: join(pi, "node_modules/typebox"),
};

for (const [name, target] of Object.entries(links)) {
  if (!existsSync(target)) throw new Error(`missing ${target}`);
  const at = join(root, "node_modules", name);
  mkdirSync(dirname(at), { recursive: true });
  rmSync(at, { recursive: true, force: true });
  symlinkSync(target, at);
}
console.log(`linked ${Object.keys(links).length} Pi packages from ${pi}`);
