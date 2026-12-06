import assert from "node:assert/strict";
import { test } from "node:test";
import { jenkinsChip } from "../jenkins.ts";
import { defaultChipOptions, renderChips } from "../chips.ts";

const devHost = "ci.example.com";
const hosts = [devHost, "ci-prod.example.com"];
const options = { ...defaultChipOptions, jenkinsHosts: hosts };
const jenkinsUrl = (path: string) => new URL(`https://${devHost}${path}`);

test("parses a top-level Jenkins build as an immediate URL-only chip", () => {
  const chip = jenkinsChip(jenkinsUrl("/job/TypeCheck/211371/"), hosts);
  assert.deepEqual(chip, {
    key: `jenkins:${devHost}:TypeCheck#211371`,
    label: "\u{f013} Jenkins · TypeCheck #211371",
  });
  assert.equal(chip?.lookup, undefined);
});

test("parses nested Jenkins jobs and safely decodes job names", () => {
  const nested = jenkinsChip(jenkinsUrl("/job/Acme/job/app/job/PR-6827/12/"), hosts);
  const encoded = jenkinsChip(jenkinsUrl("/job/Build%20Pipeline/123"), hosts);
  assert.equal(nested?.key, `jenkins:${devHost}:Acme/app/PR-6827#12`);
  assert.equal(nested?.label, "\u{f013} Jenkins · Acme/app/PR-6827 #12");
  assert.equal(encoded?.key, `jenkins:${devHost}:Build Pipeline#123`);
});

test("renders links on every configured controller without changing their destination", () => {
  const path = "/job/Platform/job/CopyToExternal/278/";
  const url = `https://ci-prod.example.com${path}`;
  assert.equal(
    renderChips(url, () => undefined, options),
    `[\u{f013} Jenkins · Platform/CopyToExternal #278](${url})`,
  );
  assert.notEqual(jenkinsChip(new URL(url), hosts)?.key, jenkinsChip(jenkinsUrl(path), hosts)?.key);
});

test("accepts normal build tabs while keeping labels tied to the build path", () => {
  const consoleTab = jenkinsChip(jenkinsUrl("/job/app/job/main/42/console"), hosts);
  assert.equal(consoleTab?.key, `jenkins:${devHost}:app/main#42`);
  assert.equal(consoleTab?.label, "\u{f013} Jenkins · app/main #42");
  assert.equal(jenkinsChip(jenkinsUrl("/job/app/job/main/42/console/output"), hosts), undefined);
});

test("rejects non-allowlisted controllers and malformed or unsafe build paths", () => {
  assert.equal(jenkinsChip(new URL("https://other.example.com/job/Job/123/"), hosts), undefined);
  assert.equal(jenkinsChip(new URL("http://ci.example.com/job/Job/123/"), hosts), undefined);
  assert.equal(jenkinsChip(new URL("https://ci.example.com.evil.example/job/Job/123/"), hosts), undefined);
  assert.equal(jenkinsChip(jenkinsUrl("/job/%2e%2e/123/"), hosts), undefined);
  assert.equal(jenkinsChip(jenkinsUrl("/job/Build%C2%85Name/123/"), hosts), undefined);
  assert.equal(jenkinsChip(jenkinsUrl("/job/Build%E2%80%AEName/123/"), hosts), undefined);
  assert.equal(jenkinsChip(jenkinsUrl("/job/Job/not-a-build/"), hosts), undefined);
  assert.equal(jenkinsChip(jenkinsUrl("/job/Job/0/"), hosts), undefined);
});
