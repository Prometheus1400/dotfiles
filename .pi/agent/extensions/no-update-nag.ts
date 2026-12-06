// No "new version" / "package updates available" notices at startup.
// `pi update` still updates everything; only the startup check is silenced.
import { DefaultPackageManager, type ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { flag, group, readSettings, section } from "./lib/settings.ts";

export const settings = section(
  "startupUpdates",
  group({
    checkVersion: flag(false, "Allow Pi's startup version check"),
    checkPackages: flag(false, "Allow startup package update checks"),
  }),
);

const stateKey = Symbol.for("kaleb.startup-updates");
type StartupUpdateState = {
  readonly originalSkipVersionCheck: string | undefined;
  readonly originalPackageCheck: typeof DefaultPackageManager.prototype.checkForAvailableUpdates;
  readonly suppressedPackageCheck: typeof DefaultPackageManager.prototype.checkForAvailableUpdates;
  versionCheckSuppressed: boolean;
  packageCheckSuppressed: boolean;
};
const runtime = globalThis as typeof globalThis & { [stateKey]?: StartupUpdateState };

export default function (pi: ExtensionAPI) {
  const { checkVersion, checkPackages } = readSettings(pi, settings);
  const state = (runtime[stateKey] ??= {
    originalSkipVersionCheck: process.env.PI_SKIP_VERSION_CHECK,
    originalPackageCheck: DefaultPackageManager.prototype.checkForAvailableUpdates,
    suppressedPackageCheck: async () => [],
    versionCheckSuppressed: false,
    packageCheckSuppressed: false,
  });

  if (checkVersion) {
    if (state.versionCheckSuppressed && process.env.PI_SKIP_VERSION_CHECK === "1") {
      if (state.originalSkipVersionCheck === undefined) delete process.env.PI_SKIP_VERSION_CHECK;
      else process.env.PI_SKIP_VERSION_CHECK = state.originalSkipVersionCheck;
    }
    state.versionCheckSuppressed = false;
  } else {
    // pi reads this each time it checks, so setting it while extensions load is early enough.
    process.env.PI_SKIP_VERSION_CHECK = "1";
    state.versionCheckSuppressed = true;
  }

  if (checkPackages) {
    if (state.packageCheckSuppressed && DefaultPackageManager.prototype.checkForAvailableUpdates === state.suppressedPackageCheck) {
      DefaultPackageManager.prototype.checkForAvailableUpdates = state.originalPackageCheck;
    }
    state.packageCheckSuppressed = false;
  } else {
    // The package check has no switch short of PI_OFFLINE, which also stops catalog refreshes and /bug uploads.
    DefaultPackageManager.prototype.checkForAvailableUpdates = state.suppressedPackageCheck;
    state.packageCheckSuppressed = true;
  }
}
