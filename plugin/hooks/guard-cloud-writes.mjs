// PreToolUse guard entry point for Bash / PowerShell / Monitor and Write / Edit / NotebookEdit.
//
// The rules live in guard-cloud-writes-rules.mjs (tests import that file). This entry always
// runs: there is no "am I the main module" check, so starting it through a junction, symlink or
// short path can't make it silently do nothing.
//
// It fails closed: if the rules can't load, stdin can't be read, or the tool call isn't the
// shape it expects, the tool call is denied.
//
//   deny -> blocked outright, the model is told why
//   ask  -> the user gets an approval prompt
//   allow -> runs without Claude Code's own prompt (allow-mode folders only)

function emit(decision, why) {
  process.stdout.write(JSON.stringify({
    hookSpecificOutput: {
      hookEventName: 'PreToolUse',
      permissionDecision: decision,
      permissionDecisionReason: `[guard-cloud-writes] ${why}`,
    },
  }));
}

async function main() {
  let raw = '';
  try {
    for await (const chunk of process.stdin) raw += chunk;
  } catch {
    emit('deny', 'The guard couldn\'t read this tool call, so it was blocked (it fails closed).');
    return;
  }

  let result;
  try {
    const rules = await import(new URL('./guard-cloud-writes-rules.mjs', import.meta.url));
    result = rules.evaluate(raw);
  } catch (err) {
    emit('deny', `The guard's rules failed to load or run (${err?.message ?? err}), so this tool call was blocked. Tell the user.`);
    return;
  }
  if (result) emit(result.decision, result.why);
}

main().catch((err) => {
  emit('deny', `The guard failed (${err?.message ?? err}), so this tool call was blocked. Tell the user.`);
});
