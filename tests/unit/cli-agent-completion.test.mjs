import assert from "node:assert/strict";
import test from "node:test";
import { spawnSync } from "node:child_process";
import { completionScript } from "../../bin/lib/completion.mjs";

function shell(t, name, args, sample) {
  const script = completionScript([name]);
  const result = spawnSync(name, args, { input: (name === "zsh" ? "compdef() { :; }\n" : "") + script + sample, encoding: "utf8" });
  if (result.error?.code === "ENOENT") return t.skip(`${name} unavailable`);
  assert.equal(result.status, 0, result.stderr);
  return result.stdout.trim().split(/\s+/);
}

test("reject unsupported shell names and extra completion arguments", () => {
  assert.throws(() => completionScript(["constructor"]), /Choose one shell/);
  assert.throws(() => completionScript(["zsh", "fish"]), /Choose one shell/);
  assert.match(completionScript(["--help"]), /bash\|zsh\|fish/);
});

test("expose local and hosted commands in each shell script", () => {
  for (const name of ["bash", "zsh", "fish"]) {
    const text = completionScript([name]);
    for (const command of ["init", "inspect", "lint", "diff", "test", "agent", "doctor", "connectors", "resume"]) {
      assert.ok(text.includes(command), `${name} must offer ${command}`);
    }
    assert.ok(text.endsWith("\n"));
  }
});

test("filter bash suggestions to match a partial top level command", t => {
  const options = shell(t, "bash", ["--noprofile", "--norc"], `
    COMP_WORDS=(astrail ins)
    COMP_CWORD=1
    _astrail
    echo "\${COMPREPLY[@]}"
  `);
  if (options) assert.deepEqual(options, ["inspect"]);
});

test("complete bash client choices after an agent option", t => {
  const options = shell(t, "bash", ["--noprofile", "--norc"], `
    COMP_WORDS=(astrail agent setup --client c)
    COMP_CWORD=4
    _astrail
    echo "\${COMPREPLY[@]}"
  `);
  if (options) assert.deepEqual(options, ["claude", "copilot", "cursor", "codex"]);
});

test("distinguish zsh export format values from file arguments", t => {
  const options = shell(t, "zsh", ["-f"], `
    compadd() { echo "$@"; }
    _files() { echo files; }
    words=(astrail export --format "")
    CURRENT=4
    _astrail
    words=(astrail export --out "")
    _astrail
  `);
  if (options) assert.deepEqual(options, ["--", "markdown", "openai", "anthropic", "gemini", "json", "csv", "files"]);
});

test("register fish option choices and file completion on the right subcommands", () => {
  const script = completionScript(["fish"]);
  assert.match(script, /from diff' -l fail-on -x -a 'breaking any never'/);
  assert.match(script, /from call' -l input-file -r -F/);
  assert.match(script, /from tools' -f -a example/);
  assert.match(script, /from agent' -l client -x -a 'claude copilot cursor vscode codex'/);
  assert.doesNotMatch(script, /from inspect' -l strict/);
});
