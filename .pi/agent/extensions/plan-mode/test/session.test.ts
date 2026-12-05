import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import {
  createFauxCore,
  fauxAssistantMessage,
  fauxToolCall,
  getCurrentSystemPrompt,
  getCurrentTools,
  type FauxResponseFactory,
} from "@earendil-works/pi-ai";
import {
  createAgentSession,
  createCodemodeExtension,
  DefaultResourceLoader,
  type ExtensionCommandContext,
  ModelRuntime,
  SessionManager,
  SettingsManager,
} from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { registerPlanMode } from "../index.ts";
import { CONTRACT, replay } from "../state.ts";
import { PLAN_DOCUMENT } from "../view.ts";

const markdown = "# Retry the uploader\n\n- Add jitter.\n- Cap total time at 30s.\n";

test(
  "Pi SDK blocks direct and nested mutations, pins the approved Markdown, and keeps provider prompt/tools stable",
  { timeout: 12_000 },
  async t => {
    const cwd = mkdtempSync(join(tmpdir(), "pi-plan-session-"));
    t.after(() => rmSync(cwd, { recursive: true, force: true }));
    const settingsManager = SettingsManager.inMemory({ compaction: { enabled: false, keepRecentTokens: 100 } });
    const manager = SessionManager.inMemory(cwd);
    const faux = createFauxCore({ provider: "plan-faux", models: [{ id: "mock", name: "Mock" }] });
    const model = faux.getModel();
    const workingFile = join(cwd, "work.md");
    const widgets: unknown[] = [];
    const notices: string[] = [];
    const observed: { system: string | undefined; tools: string; contractCount: number }[] = [];
    let readCalls = 0;
    let questions = 0;
    let decision: string | undefined;
    const menus: string[][] = [];
    let firstKeptEntryId: string | undefined;
    writeFileSync(join(cwd, "plan-mode.local.json"), JSON.stringify({ allowTools: ["mcp__mock__read", "write"] }));
    const resourceLoader = new DefaultResourceLoader({
      cwd,
      agentDir: cwd,
      settingsManager,
      noExtensions: true,
      noSkills: true,
      noPromptTemplates: true,
      noContextFiles: true,
      additionalExtensionPaths: ["builtin:codemode"],
      extensionFactories: [
        { name: "codemode", factory: createCodemodeExtension({ models: false }), builtin: true },
        pi => registerPlanMode(pi, cwd),
        pi => {
          pi.registerProvider(model.provider, {
            baseUrl: model.baseUrl,
            apiKey: "test",
            api: model.api,
            streamSimple: faux.streamSimple,
            models: [model],
          });
          pi.on("session_before_compact", () =>
            firstKeptEntryId ? { compaction: { summary: "Fixture summary", firstKeptEntryId, tokensBefore: 100 } } : undefined,
          );
          pi.registerTool({
            name: "mcp__mock__read",
            label: "Mock read",
            description: "read only",
            exposure: "codemode",
            parameters: Type.Object({}),
            async execute() {
              readCalls++;
              return { content: [{ type: "text", text: "mock result" }], details: undefined };
            },
          });
          pi.registerTool({
            name: "ask_user_question",
            label: "Ask",
            description: "ask",
            exposure: "model-only",
            parameters: Type.Object({}),
            async execute() {
              questions++;
              return { content: [{ type: "text", text: "30s" }], details: undefined };
            },
          });
        },
      ],
    });
    await resourceLoader.reload();
    const modelRuntime = await ModelRuntime.create({
      authPath: join(cwd, "auth.json"),
      modelsPath: null,
      modelsStorePath: join(cwd, "models-store.json"),
      refreshOnCreate: false,
    });
    const { session } = await createAgentSession({
      cwd,
      agentDir: cwd,
      settingsManager,
      resourceLoader,
      modelRuntime,
      model,
      sessionManager: manager,
      tools: ["+codemode"],
    });
    t.after(() => session.dispose());
    const uiContext = {
      setWidget(_key: string, rows: unknown) {
        widgets.push(rows);
      },
      notify(message: string) {
        notices.push(message);
      },
      select: async (_title: string, options: string[]) => {
        menus.push(options);
        return decision;
      },
    } as unknown as ExtensionCommandContext["ui"];
    await session.bindExtensions({ mode: "rpc", uiContext });

    const invoke = async (prompt: string) => {
      await session.prompt(prompt);
      await session.waitForIdle();
    };
    const ask =
      (response: ReturnType<typeof fauxAssistantMessage>): FauxResponseFactory =>
      context => {
        observed.push({
          system: getCurrentSystemPrompt(context.messages),
          tools: JSON.stringify(getCurrentTools(context.messages)),
          contractCount: manager.buildSessionProjection().messages.filter(msg => msg.role === "custom" && msg.customType === CONTRACT)
            .length,
        });
        return response;
      };
    const outputs = () =>
      manager
        .getBranch()
        .flatMap(entry => (entry.type === "message" && entry.message.role === "toolResult" ? entry.message.content : []))
        .map(content => (content.type === "text" ? content.text : ""))
        .join("\n");
    faux.setResponses([
      ask(fauxAssistantMessage("Normal")),
      ask(
        fauxAssistantMessage([
          fauxToolCall("write", { path: workingFile, content: "blocked" }),
          fauxToolCall("bash", { command: "echo changed > blocked.md" }),
          fauxToolCall("ask_user_question", {}),
          fauxToolCall("codemode", {
            code: `try { await tools.write({path: "nested.md", content: "blocked"}); } catch(e) { text(String(e)); }\ntext(await tools.mcp__mock__read({}));`,
          }),
          fauxToolCall("plan", { action: "draft", content: markdown }),
        ]),
      ),
      fauxAssistantMessage(fauxToolCall("plan", { action: "submit" })),
      fauxAssistantMessage(fauxToolCall("plan", { action: "draft", content: "# Unrequested changes" })),
      fauxAssistantMessage("Waiting for approval"),
      fauxAssistantMessage("Thirty seconds is the current limit."),
      ask(fauxAssistantMessage(fauxToolCall("write", { path: workingFile, content: "implemented" }))),
      fauxAssistantMessage("Implemented"),
      ask(fauxAssistantMessage("Done reviewing")),
    ]);
    await invoke("Normal prompt");
    await invoke("/plan");
    assert.equal(menus.length, 0);
    assert.equal(replay(manager.getBranch()).state?.kind, "planning");
    decision = "Exit Plan Mode";
    await invoke("/plan");
    assert.deepEqual(menus.at(-1), ["Exit Plan Mode"]);
    assert.equal(replay(manager.getBranch()).state?.kind, "off");
    decision = undefined;
    await invoke("/plan retry the uploader");
    const submitted = replay(manager.getBranch()).state;
    assert.equal(submitted?.kind, "review", [JSON.stringify(notices), outputs(), String(faux.state.callCount)].join("\n"));
    assert.match(String(widgets.at(-1)), /r1 awaiting approval.*\/plan approve.*reply to revise/);
    assert.match(outputs(), /Wait for a user reply requesting changes/);
    assert.equal(readCalls, 1, outputs());
    assert.equal(questions, 1, outputs());
    assert.match(outputs(), /^Plan mode is read-only: write/m);
    assert.match(outputs(), /Error: Plan mode is read-only: write/);
    assert.match(outputs(), /Plan mode only allows a narrow set/);
    assert.match(outputs(), /mock result/);
    assert.ok(!existsSync(workingFile) && !existsSync(join(cwd, "nested.md")));
    assert.ok(submitted && submitted.kind === "review");
    const revisionPath = join(cwd, "plans", submitted.plan.id, "r1.md");
    const document = manager.getBranch().find(entry => entry.type === "custom" && entry.customType === PLAN_DOCUMENT);
    assert.ok(document?.type === "custom");
    assert.deepEqual(document.data, {
      title: "Plan r1 · Retry the uploader · awaiting approval",
      note: undefined,
      content: markdown,
    });
    assert.ok(manager.buildSessionProjection().messages.every(msg => msg.role !== "custom" || msg.customType === CONTRACT));

    await invoke("Why thirty seconds?");
    assert.deepEqual(replay(manager.getBranch()).state, submitted);
    assert.equal(readFileSync(join(cwd, "plans", submitted.plan.id, "draft.md"), "utf8"), markdown);
    await invoke("/plan approve");
    assert.match(String(widgets.at(-1)), /r1 approved/);
    assert.ok(existsSync(workingFile));
    await invoke("/plan check");
    assert.ok(
      manager
        .getBranch()
        .some(
          entry =>
            entry.type === "message" &&
            entry.message.role === "user" &&
            JSON.stringify(entry.message.content).includes("Review the work against approved plan r1"),
        ),
    );
    assert.deepEqual(
      observed.map(item => item.contractCount),
      [0, 1, 3, 3],
    );
    assert.ok(observed[0]?.system && observed[0]?.tools.includes('"name":"plan"'));
    assert.ok(observed.every(item => item.system === observed[0]?.system && item.tools === observed[0]?.tools));

    chmodSync(revisionPath, 0o600);
    writeFileSync(revisionPath, "Unapproved content");
    faux.setResponses([fauxAssistantMessage(fauxToolCall("read", { path: revisionPath })), fauxAssistantMessage("Warned")]);
    await invoke("Read the plan");
    assert.match(outputs(), /Warning: approved plan r1 is changed on disk/);
    await invoke("/plan check");
    assert.match(notices.at(-1) ?? "", /changed on disk/);
    unlinkSync(revisionPath);
    decision = "Restore missing revision";
    await invoke("/plan");
    assert.ok(existsSync(revisionPath));
    const approvedLeaf = manager.getLeafId();
    assert.ok(approvedLeaf);
    const r2 = markdown + "- Keep tests deterministic.\n";
    const r3 = r2.replace("30s", "10s");
    faux.setResponses([
      fauxAssistantMessage(fauxToolCall("plan", { action: "read_draft" })),
      fauxAssistantMessage(fauxToolCall("plan", { action: "draft", content: r2 })),
      fauxAssistantMessage(fauxToolCall("plan", { action: "submit" })),
      fauxAssistantMessage("Waiting for approval"),
      fauxAssistantMessage(fauxToolCall("plan", { action: "draft", content: r3 })),
      fauxAssistantMessage(fauxToolCall("plan", { action: "submit" })),
      fauxAssistantMessage("Waiting for approval"),
      context => {
        assert.ok(JSON.stringify(context.messages).includes("Implement approved plan r3"));
        return fauxAssistantMessage(fauxToolCall("write", { path: workingFile, content: "implemented r3" }));
      },
      fauxAssistantMessage("Implemented r3"),
    ]);
    const selectionsBeforeSubmit = menus.length;
    await invoke("/plan revise Add deterministic tests to the plan");
    assert.equal(menus.length, selectionsBeforeSubmit);
    assert.match(String(widgets.at(-1)), /r1 approved.*r2 awaiting approval/);
    decision = "Show submitted revision";
    await invoke("/plan");
    assert.deepEqual(menus.at(-1), ["Approve and start work", "Show submitted revision", "Exit Plan Mode"]);
    assert.match(notices.at(-1) ?? "", /Plan r2.*awaiting approval.*Keep tests deterministic/s);
    assert.doesNotMatch(notices.at(-1) ?? "", /\/plan approve/);
    assert.equal(replay(manager.getBranch()).state?.kind, "review");
    await invoke("Cap total time at 10s instead.");
    assert.match(String(widgets.at(-1)), /r1 approved.*r3 awaiting approval/);
    assert.equal(readFileSync(join(cwd, "plans", submitted.plan.id, "r2.md"), "utf8"), r2);
    assert.equal(readFileSync(join(cwd, "plans", submitted.plan.id, "r3.md"), "utf8"), r3);
    decision = "Approve and start work";
    await invoke("/plan");
    assert.match(String(widgets.at(-1)), /r3 approved/);
    assert.equal(readFileSync(workingFile, "utf8"), "implemented r3");
    const kickoff = manager
      .getBranch()
      .findLast(entry => entry.type === "custom_message" && entry.customType === "local-plan.implement.v1");
    assert.ok(kickoff?.type === "custom_message");
    assert.equal(kickoff.display, false);
    assert.equal(
      kickoff.content,
      `Implement approved plan r3. Read ${JSON.stringify(join(cwd, "plans", submitted.plan.id, "r3.md"))} first.`,
    );
    assert.ok(
      !manager
        .getBranch()
        .some(
          entry =>
            entry.type === "message" &&
            entry.message.role === "user" &&
            JSON.stringify(entry.message.content).includes("Implement approved plan"),
        ),
    );

    assert.equal((await session.navigateTree(approvedLeaf)).cancelled, false);
    assert.match(String(widgets.at(-1)), /r1 approved/);
    firstKeptEntryId = approvedLeaf;
    await session.compact();
    assert.equal(
      manager.buildSessionProjection().messages.some(msg => msg.role === "custom" && msg.customType === CONTRACT),
      false,
    );
    faux.setResponses([ask(fauxAssistantMessage("Still reviewing r1"))]);
    await invoke("Continue reviewing");
    assert.equal(observed.at(-1)?.contractCount, 1);
    assert.ok(
      manager
        .buildSessionProjection()
        .messages.some(msg => msg.role === "custom" && msg.customType === CONTRACT && String(msg.content).includes("revision r1")),
    );

    await invoke("/plan stop");
    assert.match(String(widgets.at(-1)), /r1 approved/);
    await invoke("/plan revise");
    await invoke("/plan stop");
    assert.equal(replay(manager.getBranch()).state?.kind, "approved");
    assert.doesNotMatch(String(widgets.at(-1)), /read-only/);
    assert.match(String(widgets.at(-1)), /r1 approved/);

    await invoke("/plan revise");
    await invoke("/plan clear");
    assert.equal(replay(manager.getBranch()).state?.kind, "planning");
    assert.match(String(widgets.at(-1)), /read-only/);
    assert.doesNotMatch(String(widgets.at(-1)), /r1 approved/);
    await invoke("/plan stop");
    assert.equal(replay(manager.getBranch()).state?.kind, "off");
    assert.equal(widgets.at(-1), undefined);
    assert.ok(existsSync(revisionPath));

    assert.equal((await session.navigateTree(approvedLeaf)).cancelled, false);
    await invoke("/plan clear");
    assert.equal(replay(manager.getBranch()).state?.kind, "off");
    assert.equal(widgets.at(-1), undefined);
    assert.ok(existsSync(revisionPath));
  },
);
