import { StringEnum } from "@earendil-works/pi-ai";
import { getAgentDir, type ExtensionAPI, type ExtensionContext } from "@earendil-works/pi-coding-agent";
import { join } from "node:path";
import { Type } from "typebox";
import { inline } from "../lib/text.ts";
import { publishToolPresentation, renderTranscriptNotice } from "../quiet-transcript/api.ts";
import { allowedTools, blockPlanningCall, targetsPlans } from "./policy.ts";
import {
  approved,
  CONTRACT,
  contractFor,
  contractMatches,
  hasReplySinceSnapshot,
  LEGACY_CONTRACT,
  planRef,
  readOnly,
  RECEIPT,
  replay,
  STATE,
  type PlanRef,
  type PlanState,
} from "./state.ts";
import { createPlanStore, planTitle, type Revision } from "./store.ts";
import { PLAN_DOCUMENT, pinRow, renderPlanDocument, type Pin, type PlanDocument } from "./view.ts";

const actions = {
  approve: "Approve the submitted revision and start work",
  show: "Show the draft or revision in the transcript",
  check: "Check the work against the approved plan",
  revise: "Revise the pinned plan; optionally include feedback",
  edit: "Edit the submitted draft",
  open: "Open a saved draft",
  stop: "Exit Plan Mode and keep any approved pin",
  clear: "Unpin the approved plan",
};
const parameters = Type.Object({
  action: StringEnum(["read_draft", "draft", "submit"] as const),
  content: Type.Optional(Type.String({ description: "Complete Markdown; required for draft." })),
  title: Type.Optional(Type.String({ description: "Optional draft title; otherwise the first heading is used." })),
  note: Type.Optional(Type.String({ description: "Optional one-line note shown with the submitted plan." })),
});
const widget = "local-plan";
const errorMessage = (error: unknown) => (error instanceof Error ? error.message : String(error));
const textResult = (text: string) => [{ type: "text" as const, text }];

export default function planMode(pi: ExtensionAPI) {
  registerPlanMode(pi, getAgentDir());
}

export function registerPlanMode(pi: ExtensionAPI, agentDir: string) {
  const root = join(agentDir, "plans");
  const store = createPlanStore(root);
  const localFile = join(agentDir, "plan-mode.local.json");
  let state: PlanState = { kind: "off" };
  let used = false;
  let allowed = new Set<string>();
  let seenDraft: string | undefined;
  let repaint: (() => void) | undefined;
  let pin: Pin | undefined;

  const check = (id: string, revision: Revision) => {
    try {
      const disk = store.read(id, revision.n);
      if (!disk) return { health: "missing" } as const;
      if (disk.sha256 !== revision.sha256) return { health: "changed on disk" } as const;
      return { health: "ok", content: disk.content } as const;
    } catch {
      return { health: "unreadable" } as const;
    }
  };

  const draw = (ctx: ExtensionContext) => {
    if (!ctx.hasUI) return;
    const current = state;
    const ref = planRef(current);
    if (current.kind === "off") {
      pin = undefined;
      ctx.ui.setWidget(widget, undefined);
      repaint = undefined;
      return;
    }
    const base = approved(current)?.revision;
    const revision = base ?? (current.kind === "review" ? current.submitted : undefined);
    const health = ref && revision ? check(ref.id, revision).health : "ok";
    const submittedHealth = current.kind === "review" && base ? check(current.plan.id, current.submitted).health : health;
    const pendingStatus =
      current.kind === "review" ? `r${current.submitted.n} ${submittedHealth === "ok" ? "awaiting approval" : submittedHealth}` : undefined;
    const status = base ? `r${base.n} approved` : (pendingStatus ?? "planning");
    pin = {
      title: ref?.title ?? "New plan",
      path: ref && store.path(ref.id, revision?.n),
      status: health === "ok" ? status : `r${revision?.n} ${health}`,
      color: health !== "ok" ? "warning" : current.kind === "approved" ? "success" : "accent",
      extra:
        current.kind === "approved"
          ? undefined
          : current.kind === "review"
            ? `${base ? `${pendingStatus} · ` : ""}${submittedHealth === "ok" ? "/plan approve · " : ""}reply to revise`
            : base
              ? "revising · read-only"
              : "read-only",
    };
    const opts = { placement: "aboveEditor" } as const;
    if (ctx.mode !== "tui") return ctx.ui.setWidget(widget, [pinRow(pin, Infinity, undefined, false)], opts);
    if (repaint) return repaint();
    ctx.ui.setWidget(
      widget,
      (tui, theme) => {
        repaint = () => tui.requestRender();
        return {
          render: width => (pin && width > 0 ? [pinRow(pin, width, theme)] : []),
          invalidate() {},
          dispose() {
            repaint = undefined;
          },
        };
      },
      opts,
    );
  };

  const transition = (next: PlanState, ctx: ExtensionContext, receipt?: string) => {
    pi.appendEntry(STATE, next);
    state = next;
    used = true;
    if (receipt) pi.appendEntry(RECEIPT, receipt);
    draw(ctx);
  };

  const restore = (ctx: ExtensionContext) => {
    const branch = ctx.sessionManager.getBranch();
    const snapshot = replay(branch);
    state = snapshot.state ?? { kind: "off" };
    used =
      !!snapshot.state ||
      branch.some(entry => entry.type === "custom_message" && (entry.customType === CONTRACT || entry.customType === LEGACY_CONTRACT));
    seenDraft = undefined;
    allowed = allowedTools(pi, ctx, localFile);
    if (snapshot.invalid) ctx.ui.notify("Plan mode: skipped an unreadable session snapshot.", "warning");
    draw(ctx);
  };

  const missingContract = (ctx: ExtensionContext) => {
    if (!used) return;
    const expected = contractFor(state, store.path);
    const messages = ctx.sessionManager.buildSessionProjection().messages;
    const latest = messages.findLast(msg => msg.role === "custom" && (msg.customType === CONTRACT || msg.customType === LEGACY_CONTRACT));
    if (
      latest?.role === "custom" &&
      latest.customType === CONTRACT &&
      contractMatches(latest.details, expected.details) &&
      latest.content === expected.content
    )
      return;
    return expected;
  };

  pi.on("session_start", (_event, ctx) => {
    repaint = undefined;
    restore(ctx);
    if (pi.getCommands().filter(command => command.source === "extension" && /^plan(?::\d+)?$/.test(command.name)).length > 1) {
      ctx.ui.notify("More than one extension owns /plan. Remove the other Plan mode package and /reload.", "warning");
    }
  });
  pi.on("session_tree", (_event, ctx) => restore(ctx));
  pi.on("before_agent_start", (_event, ctx) => {
    draw(ctx);
    const message = missingContract(ctx);
    if (message) return { message };
  });
  pi.on("session_compact", (event, ctx) => {
    if (event.reason === "manual") return;
    const contract = missingContract(ctx);
    if (contract) pi.sendMessage(contract, { triggerTurn: false });
  });

  pi.on("tool_call", async (event, ctx) => {
    const { toolName, input } = event;
    if ((toolName === "edit" || toolName === "write") && targetsPlans(ctx.cwd, input.path, root)) {
      return { block: true, reason: "Plan files are managed by /plan. To change one, use /plan revise and the plan tool." };
    }
    if (!readOnly(state)) return;
    const tool = pi.getAllTools().find(candidate => candidate.name === toolName);
    const reason = await blockPlanningCall(toolName, input, tool, allowed);
    if (reason) return { block: true, reason };
  });

  pi.on("tool_result", (event, ctx) => {
    if (event.toolName !== "read") return;
    const revision = approved(state)?.revision;
    const ref = planRef(state);
    if (!revision || !ref || !targetsPlans(ctx.cwd, event.input.path, store.path(ref.id, revision.n))) return;
    const { health } = check(ref.id, revision);
    if (health !== "ok") {
      draw(ctx);
      return {
        content: [
          ...textResult(
            `Warning: approved plan r${revision.n} is ${health}. Do not treat these bytes as approved. Ask the user to resolve this with /plan.`,
          ),
          ...event.content,
        ],
      };
    }
  });

  pi.registerEntryRenderer(RECEIPT, (entry, options, theme) => {
    const status = inline(entry.data);
    if (status) return renderTranscriptNotice("plan", { status }, { expanded: options.expanded, outputPad: 0 }, theme);
  });
  pi.registerEntryRenderer<PlanDocument>(PLAN_DOCUMENT, (entry, _options, theme) => {
    if (entry.data) return renderPlanDocument(entry.data, theme);
  });
  publishToolPresentation(pi.events, "plan", {
    label: "plan",
    summarize: args => (typeof args.action === "string" ? args.action.replaceAll("_", " ") : undefined),
  });

  pi.registerTool({
    name: "plan",
    label: "Plan",
    description:
      "Work on the persistent plan selected by /plan: read the current draft, save a complete Markdown draft, or freeze it for the user to approve. Only available while planning.",
    parameters,
    async execute(_id, args, _signal, _onUpdate, ctx) {
      // No awaits between checking state, changing a file and committing the session snapshot.
      const current = state;
      if (!readOnly(current)) throw new Error("Plan mode is off. Ask the user to run /plan or /plan revise.");
      if (args.action === "read_draft") {
        const data = current.plan ? store.read(current.plan.id) : undefined;
        seenDraft = data?.sha256;
        return {
          content: textResult(data?.content ?? "No draft. Save one with plan({action: 'draft', content: ...})."),
          details: undefined,
        };
      }
      if (args.action === "draft") {
        if (current.kind === "review" && !hasReplySinceSnapshot(ctx.sessionManager.getBranch()))
          throw new Error("A revision is awaiting approval. Wait for a user reply requesting changes before modifying it.");
        if (!args.content?.trim()) throw new Error("The draft must not be empty.");
        const title = (inline(args.title || planTitle(args.content)) || "Untitled plan").slice(0, 160);
        const ref = current.plan ?? { id: store.create(title), title };
        const data = store.save(ref.id, args.content, seenDraft);
        seenDraft = data.sha256;
        const plan = current.base ? ref : { ...ref, title };
        if (current.kind === "review") transition({ kind: "planning", plan, base: current.base }, ctx, "draft reopened");
        else if (!current.plan || plan.title !== ref.title) transition({ ...current, plan }, ctx);
        return {
          content: textResult(`Saved draft at ${store.path(ref.id)} (${data.content.split("\n").length} lines).`),
          details: undefined,
        };
      }
      if (current.kind !== "planning") throw new Error("A revision is already awaiting approval.");
      if (!current.plan || !seenDraft)
        throw new Error("No known draft to submit. Call plan({action: 'read_draft'}) or save a draft first.");
      const submitted = store.submit(current.plan.id, seenDraft, (current.base?.revision.n ?? 0) + 1);
      const pending = {
        ...current,
        kind: "review",
        plan: current.plan,
        submitted,
        note: inline(args.note).slice(0, 160) || undefined,
      } as const;
      transition(pending, ctx);
      pi.appendEntry(PLAN_DOCUMENT, submittedDocument(pending));
      return {
        content: textResult(
          `Submitted r${submitted.n} at ${store.path(current.plan.id, submitted.n)}. End the turn and wait for the user to approve; do not implement.`,
        ),
        details: submitted,
      };
    },
  });

  function approve(ctx: ExtensionContext) {
    const current = state;
    if (current.kind !== "review") throw new Error("No submitted revision is awaiting approval.");
    const { plan, submitted } = current;
    const disk = check(plan.id, submitted);
    if (disk.health !== "ok") throw new Error(`r${submitted.n} is ${disk.health}. Request changes and resubmit it before approving.`);
    transition({ kind: "approved", plan, approved: { revision: submitted, recovery: disk.content } }, ctx, `r${submitted.n} approved`);
    pi.sendMessage(
      {
        customType: "local-plan.implement.v1",
        content: `Implement approved plan r${submitted.n}. Read ${JSON.stringify(store.path(plan.id, submitted.n))} first.`,
        display: false,
      },
      { triggerTurn: true },
    );
  }

  function begin(ctx: ExtensionContext, plan?: PlanRef, base?: ReturnType<typeof approved>) {
    allowed = allowedTools(pi, ctx, localFile);
    seenDraft = undefined;
    transition({ kind: "planning", plan, base }, ctx, base ? `revising r${base.revision.n}` : "planning");
  }

  function stop(ctx: ExtensionContext) {
    if (!readOnly(state)) {
      return ctx.ui.notify(state.kind === "approved" ? "Not planning. /plan clear to unpin." : "Plan Mode is already off.", "info");
    }
    const { plan, base } = state;
    seenDraft = undefined;
    if (plan && base) transition({ kind: "approved", plan, approved: base }, ctx, `stopped · r${base.revision.n} still pinned`);
    else transition({ kind: "off" }, ctx, "stopped · files kept");
  }

  function clear(ctx: ExtensionContext) {
    if (state.kind === "approved") transition({ kind: "off" }, ctx, "unpinned · files kept");
    else if (readOnly(state) && state.base) transition({ ...state, base: undefined }, ctx, "unpinned");
    else ctx.ui.notify("No approved plan is pinned.", "info");
  }

  function submittedDocument({ plan, submitted, note }: Extract<PlanState, { kind: "review" }>): PlanDocument {
    const disk = check(plan.id, submitted);
    const title = `Plan r${submitted.n} · ${plan.title} · awaiting approval`;
    return disk.health === "ok" ? { title, note, content: disk.content } : { title, note, warning: `r${submitted.n} is ${disk.health}.` };
  }

  function show(ctx: ExtensionContext) {
    const current = state;
    const ref = planRef(current);
    if (!ref) throw new Error("There is no plan file yet.");
    let document: PlanDocument;
    if (current.kind === "review") document = submittedDocument(current);
    else if (current.kind === "approved") {
      const revision = current.approved.revision;
      const disk = check(ref.id, revision);
      if (disk.health !== "ok") throw new Error(`r${revision.n} is ${disk.health}.`);
      document = { title: `Plan r${revision.n} · ${ref.title} · approved`, content: disk.content };
    } else {
      const disk = store.read(ref.id);
      if (!disk) throw new Error("The draft is missing.");
      document = { title: `Plan draft · ${ref.title}`, content: disk.content };
    }
    if (ctx.mode === "tui") pi.appendEntry(PLAN_DOCUMENT, document);
    else {
      const body = "content" in document ? document.content : document.warning;
      ctx.ui.notify([document.title, document.note, body].filter(Boolean).join("\n"), "info");
    }
  }

  async function editDraft(ctx: ExtensionContext) {
    const current = state;
    if (current.kind !== "review") throw new Error("No submitted plan to edit.");
    if (!ctx.hasUI) throw new Error("/plan edit needs an interactive session.");
    const draft = store.read(current.plan.id);
    const edited = await ctx.ui.editor("Edit plan draft", draft?.content ?? "");
    if (edited?.trim() && state === current) {
      store.save(current.plan.id, edited, draft?.sha256);
      seenDraft = undefined;
      transition({ kind: "planning", plan: current.plan, base: current.base }, ctx, "draft reopened");
    }
  }

  pi.on("agent_settled", (_event, ctx) => draw(ctx));

  async function open(ctx: ExtensionContext) {
    if (!ctx.hasUI) throw new Error("/plan open needs an interactive session.");
    const choices = store
      .list()
      .flatMap(id => {
        try {
          const disk = store.read(id);
          return disk ? [{ id, title: inline(planTitle(disk.content)) || id }] : [];
        } catch {
          return [];
        }
      })
      .slice(0, 20);
    if (!choices.length) return ctx.ui.notify("No saved plan drafts.", "info");
    const options = choices.map(ref => `${ref.title} · ${ref.id}`);
    const selected = await ctx.ui.select("Open a saved plan draft", options);
    const ref = selected && choices[options.indexOf(selected)];
    if (!ref || ref.id === planRef(state)?.id) return;
    if (state.kind !== "off" && !(await ctx.ui.confirm("Switch plans?", "The current plan will be unpinned. All files are kept."))) return;
    begin(ctx, ref);
  }

  async function menu(ctx: ExtensionContext) {
    if (state.kind === "off") return begin(ctx);
    if (!ctx.hasUI) throw new Error("Use /plan show, /plan approve, /plan check, /plan revise, /plan stop or /plan clear.");
    if (readOnly(state)) {
      const current = state;
      const choices = [];
      if (current.kind === "review") {
        if (check(current.plan.id, current.submitted).health === "ok") choices.push("Approve and start work");
        choices.push("Show submitted revision");
      } else if (current.plan) choices.push("Show draft");
      choices.push("Exit Plan Mode");
      const pick = await ctx.ui.select(
        current.kind === "review" ? `Plan Mode · r${current.submitted.n} submitted` : "Plan Mode · read-only",
        choices,
      );
      if (state !== current) return;
      if (pick === "Approve and start work") approve(ctx);
      if (pick === "Show draft" || pick === "Show submitted revision") show(ctx);
      if (pick === "Exit Plan Mode") stop(ctx);
      return;
    }
    const current = state;
    const health = check(current.plan.id, current.approved.revision).health;
    const pick = await ctx.ui.select(`Approved plan · r${current.approved.revision.n} · ${current.plan.title}`, [
      ...(health === "missing" ? ["Restore missing revision"] : []),
      "Show revision",
      "Review work against plan",
      "Revise",
      "Clear pin",
    ]);
    if (pick === "Restore missing revision") {
      store.restore(current.plan.id, current.approved.revision, current.approved.recovery);
      ctx.ui.notify(`Restored r${current.approved.revision.n}.`, "info");
      draw(ctx);
    }
    if (pick === "Show revision") show(ctx);
    if (pick === "Review work against plan") checkWork();
    if (pick === "Revise") begin(ctx, current.plan, current.approved);
    if (pick === "Clear pin") clear(ctx);
  }

  function checkWork() {
    if (state.kind !== "approved") throw new Error("Approve a submitted plan before reviewing work against it.");
    const {
      plan,
      approved: { revision },
    } = state;
    const disk = check(plan.id, revision);
    if (disk.health !== "ok") throw new Error(`r${revision.n} is ${disk.health}. Resolve it with /plan first.`);
    pi.sendUserMessage(
      `Review the work against approved plan r${revision.n}. Read ${JSON.stringify(store.path(plan.id, revision.n))} first. Report what is met, missing or different, and what you verified. Do not change files.`,
    );
  }

  pi.registerCommand("plan", {
    description: "Plan read-only; show, approve, and pin a Markdown revision",
    getArgumentCompletions: prefix =>
      Object.entries(actions)
        .filter(([action]) => action.startsWith(prefix))
        .map(([action, description]) => ({ value: action, label: action, description })),
    async handler(args, ctx) {
      await ctx.waitForIdle();
      try {
        const input = args.trim();
        switch (input) {
          case "":
            return await menu(ctx);
          case "approve":
            return approve(ctx);
          case "show":
            return show(ctx);
          case "edit":
            return await editDraft(ctx);
          case "check":
          case "review":
            return checkWork();
          case "open":
            return await open(ctx);
          case "stop":
            return stop(ctx);
          case "clear":
            return clear(ctx);
        }
        const revise = /^revise(?:\s+([\s\S]+))?$/.exec(input);
        if (revise) {
          if (state.kind !== "approved") throw new Error("No approved plan to revise. To change a submitted plan, reply with feedback.");
          begin(ctx, state.plan, state.approved);
          if (revise[1]) pi.sendUserMessage(revise[1]);
          return;
        }
        if (state.kind === "approved")
          throw new Error("Use /plan revise <feedback> to revise the pin, or /plan clear to start a new plan.");
        if (state.kind === "off") begin(ctx);
        pi.sendUserMessage(input);
      } catch (error) {
        ctx.ui.notify(errorMessage(error), "warning");
      }
    },
  });
}
