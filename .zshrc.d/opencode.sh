# `oc` = opencode with plan mode on by default, plus --yolo (auto-approve all
# permissions not explicitly denied -- same thing as --auto/--dangerously-skip-permissions,
# just the literal flag name). Kept as a separate alias (not baked into `opencode` itself)
# since OPENCODE_EXPERIMENTAL_PLAN_MODE is still experimental and not something we're fully
# committed to yet -- `opencode` stays vanilla.
oc() {
  OPENCODE_EXPERIMENTAL_PLAN_MODE=1 command opencode --yolo "$@"
}
