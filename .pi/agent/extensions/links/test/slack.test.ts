import assert from "node:assert/strict";
import { test } from "node:test";
import { slackChip } from "../slack.ts";

const slackUrl = (value: string) => new URL(value);

test("labels Slack message permalinks without looking up or retaining message content", () => {
  const chip = slackChip(slackUrl("https://app.slack.com/archives/C0123456789/p1234567890123456"));
  assert.deepEqual(chip, {
    key: "slack:C0123456789:p1234567890123456",
    label: "\u{f04b1} Slack · Channel message",
  });
  assert.equal(chip?.lookup, undefined);
});

test("recognizes Slack thread permalinks in both archive and app routes", () => {
  const archive = slackChip(
    slackUrl("https://acme.slack.com/archives/C0123456789/p1234567890123456?thread_ts=1234567890.123456&cid=C0123456789"),
  );
  const app = slackChip(slackUrl("https://app.slack.com/client/T0123456789/C0123456789/thread/C0123456789-1234567890.123456"));
  assert.equal(archive?.label, "\u{f04b1} Slack · Channel thread");
  assert.equal(app?.label, "\u{f04b1} Slack · Channel thread");
  assert.equal(slackChip(slackUrl("https://app.slack.com/client/T0123456789/C0123456789/thread/not-a-thread-id")), undefined);
  assert.equal(slackChip(slackUrl("https://app.slack.com/client/T0123456789/C0123456789/thread/C0987654321-1234567890.123456")), undefined);
});

test("labels DMs and keeps ambiguous G-prefixed conversations generic", () => {
  const permalink = "https://acme.slack.com/archives";
  const thread = "thread_ts=1234567890.123456";
  assert.equal(slackChip(slackUrl(`${permalink}/D0123456789/p1234567890123456`))?.label, "\u{f04b1} Slack · DM message");
  assert.equal(slackChip(slackUrl(`${permalink}/D0123456789/p1234567890123456?${thread}`))?.label, "\u{f04b1} Slack · DM thread");
  assert.equal(slackChip(slackUrl(`${permalink}/G0123456789/p1234567890123456?${thread}`))?.label, "\u{f04b1} Slack · Thread");
});

test("labels links to a channel or DM without a message", () => {
  assert.deepEqual(slackChip(slackUrl("https://acme.slack.com/archives/C0123456789")), {
    key: "slack:C0123456789",
    label: "\u{f04b1} Slack · Channel",
  });
  assert.equal(slackChip(slackUrl("https://app.slack.com/client/T0123456789/D0123456789/"))?.label, "\u{f04b1} Slack · DM");
  assert.equal(slackChip(slackUrl("https://acme.slack.com/archives/G0123456789"))?.label, "\u{f04b1} Slack · Conversation");
});

test("ignores non-permalinks, non-Slack hosts, and non-HTTPS URLs", () => {
  assert.equal(slackChip(slackUrl("https://app.slack.com/client/T0123456789")), undefined);
  assert.equal(slackChip(slackUrl("https://acme.slack.com/archives/general")), undefined);
  assert.equal(slackChip(slackUrl("https://evil.example/archives/C0123456789/p1234567890123456")), undefined);
  assert.equal(slackChip(slackUrl("http://acme.slack.com/archives/C0123456789/p1234567890123456")), undefined);
  assert.equal(slackChip(slackUrl("https://acme.slack.com.evil.example/archives/C0123456789/p1234567890123456")), undefined);
});
