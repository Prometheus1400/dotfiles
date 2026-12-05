import { strict as assert } from "node:assert";
import { execFileSync } from "node:child_process";
import test from "node:test";
import { isReadOnlyShell } from "../shell.ts";

test("allows literal exploration commands, pipelines, lists, and discard redirects", async () => {
  for (const command of [
    "pwd; ls -lah .\nrg --files --hidden",
    "ls -ld . && pwd || ls 2>/dev/null",
    "tree -L 2 -I 'node_modules|dist' .",
    "rg -nS -g '*.ts' 'readOnly' . | head -n 20",
    "rg -A2 --glob='*.ts' -g'!*.test.ts' pattern src",
    "rg -- '-z' file",
    "rg '$(printf not-executed); > file' ./example.txt",
    String.raw`rg "\bname" file\ name`,
    "grep -rni -e 'text' ./src |& head -10",
    "fd --hidden -d 3 -t f -e ts 'shell' .",
    "find . -maxdepth 2 -type f -name '*.ts' -print",
    "cat input.json | jq -r '.title' | cut -d ':' -f 1 | uniq -c",
    "sed -n '1,20p' ./file",
    "sed -n '$p' 'file name'",
    "stat README.md; file -b ./file; date -u '+%Y-%m-%d'",
    "ls >/dev/null 2>&1 # ignored: $(command)",
    "ls 2> '/dev/null'",
  ]) {
    assert.equal(await isReadOnlyShell(command), true, command);
  }
});

test("allows the read-only Git inspection forms", async () => {
  for (const command of [
    "git --no-optional-locks status -sb",
    "git --no-pager --no-optional-locks status --porcelain=v2 --branch",
    "git log --oneline --decorate -n10 -- src",
    "git log --graph --max-count=5 HEAD~2..HEAD",
    "git log --stat --no-ext-diff --no-textconv -3",
    "git --no-optional-locks diff --no-ext-diff --no-textconv --stat",
    "git --no-optional-locks diff --cached --no-ext-diff --no-textconv -- ./file",
    "git show --no-ext-diff --no-textconv HEAD:README.md",
    "git blame --no-textconv -L1,10 -- README.md",
    "git grep -n 'pattern' HEAD -- src",
    "git ls-files --others --exclude-standard",
    "git rev-parse --show-toplevel",
    "git branch --list --all 'feature/*'",
  ]) {
    assert.equal(await isReadOnlyShell(command), true, command);
  }
});

test("rejects unapproved syntax anywhere in the command", async () => {
  for (const command of [
    "",
    "# just a comment",
    "ls |",
    "ls 'unterminated",
    "ls\0",
    "ls > report",
    "ls >> /dev/null",
    "ls < input",
    "ls >& report",
    "ls 3>/dev/null",
    "ls {fd}>/dev/null",
    "ls 2>&-",
    "ls &>/dev/null",
    "ls >/dev/null; > report",
    "cat <<EOF\nhello\nEOF",
    "cat <<< 'hello'",
    'ls "$(pwd)"',
    'ls "`pwd`"',
    "head <(pwd)",
    'ls "$HOME"',
    "ls ~/src",
    "ls ./src/*.ts",
    "ls ./src/{lib,test}",
    "ls ./src/?.ts",
    "ls ./src/[lt]est",
    'ls "$((1+1))"',
    "rg $'pattern'",
    'rg $"pattern"',
    "X=1 ls",
    "ls &",
    "! ls",
    "(ls | head)",
    "{ ls; }",
    "if pwd; then ls; fi",
    "function f() { pwd; }; f",
    "ls; bash -c 'ls'",
    "ls && sh -c 'ls'",
    "ls || zsh -c 'ls'",
    "ls | tee report",
    "ls | xargs cat",
    "eval ls",
    "sudo ls",
    "command ls",
    "env ls",
    "./ls",
  ]) {
    assert.equal(await isReadOnlyShell(command), false, command);
  }
});

test("rejects executing, mutating, and unknown command options", async () => {
  for (const command of [
    "rg --pre processor pattern .",
    "rg --pre=processor pattern .",
    "rg pattern . -nz",
    "rg --sear pattern .",
    "rg --glob --pre=processor pattern .",
    'rg --"pre"=processor pattern .',
    "rg --unknown pattern .",
    "rg -g",
    "fd -x processor",
    "fd . --exec-batch processor",
    "find . -delete",
    "find -- . -delete",
    "find . -fprint report",
    "find . -fls report",
    "find . -type f -exec processor '{}' ';'",
    "find . -ok processor '{}' ';'",
    "sed -i 's/a/b/' file",
    "sed -n '1p;w report' file",
    "sed -n 's/a/b/e' file",
    "sed -n '1p' -f script file",
    "sed -n '1p' file -i",
    "awk '{print $0 > \"report\"}' file",
    "sort -o report file",
    "uniq input report",
    "uniq -- input report",
    "tree -o report",
    "file -C -m magic",
    "date -s '10:00'",
    "date 05201000",
    "git -C src status",
    "git -c core.pager=processor log",
    "git status -sb",
    "git diff --no-ext-diff --no-textconv",
    "git --no-optional-locks diff",
    "git --no-optional-locks diff -- --no-ext-diff --no-textconv",
    "git --no-optional-locks diff --no-ext-diff --no-textconv --output=report",
    "git --no-optional-locks diff --no-ext-diff --no-textconv -zW",
    "git show --no-ext-diff",
    "git show --no-ext-diff --no-textconv --ext-diff",
    "git log -p --no-ext-diff",
    "git log --stat",
    "git log --show-signature",
    "git log --format='%G?'",
    "git blame --textconv file",
    "git grep --open-files-in-pager=processor text",
    "git branch new-branch",
    "git branch -- --list",
    "git branch --list --delete test",
    "git switch main",
    "git push",
    "gh api -X POST example",
    "gh pr view --web",
    "gh run download 123",
  ]) {
    assert.equal(await isReadOnlyShell(command), false, command);
  }
});

test("denies bash when the parser cannot be loaded", () => {
  execFileSync(process.execPath, [
    "--input-type=module",
    "--eval",
    `
      import { strict as assert } from "node:assert";
      import { registerHooks } from "node:module";
      registerHooks({ resolve(specifier, context, next) {
        if (specifier === "sh-syntax") throw new Error("parser unavailable");
        return next(specifier, context);
      } });
      const { isReadOnlyShell } = await import(${JSON.stringify(new URL("../shell.ts", import.meta.url).href)});
      assert.equal(await isReadOnlyShell("pwd"), false);
    `,
  ]);
});
