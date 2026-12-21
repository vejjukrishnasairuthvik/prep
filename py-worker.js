/* Pyodide worker for the in-browser Python runner.
 *
 * Loaded as an ES module worker by py-runner.js, and only when the learner
 * presses Run or Run Tests: nothing in this file fetches anything until then.
 * Pyodide 314.0.8 ships Python 3.14 and renames the runtime to pyodide.asm.mjs,
 * which is why a module worker is required rather than a classic one.
 */
const PYODIDE_URL = 'https://cdn.jsdelivr.net/pyodide/v314.0.8/full/pyodide.mjs';

/* Files the Track 1 file/JSON/CSV lessons read with open(), json and csv. */
const PRELOAD = {
  '/tmp/orders.json': JSON.stringify([
    { id: 1, customer: 'asha', total_cents: 12500, status: 'paid' },
    { id: 2, customer: 'ravi', total_cents: 25000, status: 'pending' },
    { id: 3, customer: 'asha', total_cents: 100000, status: 'paid' },
    { id: 4, customer: 'meera', total_cents: 4999, status: 'failed' }
  ], null, 1),
  '/tmp/users.csv': 'name,email,plan\nasha,asha@example.com,pro\nravi,ravi@example.com,free\nmeera,meera@example.com,pro\n'
};

let booting = null;

async function boot() {
  if (booting) return booting;
  booting = (async () => {
    const { loadPyodide } = await import(PYODIDE_URL);
    const py = await loadPyodide();
    Object.keys(PRELOAD).forEach((path) => {
      py.FS.writeFile(path, PRELOAD[path]);
    });
    return py;
  })();
  return booting;
}

/* Runs the learner's code and then each hidden test in the same namespace, so a
   test can call the function the learner just defined. Everything is captured
   in Python: stdout, the first traceback, and a per-test pass/fail. */
const HARNESS = `
import json, io, contextlib, traceback

payload = json.loads(__payload)
result = {"ok": True, "stdout": "", "error": None, "tests": []}
namespace = {"__name__": "__main__"}
buffer = io.StringIO()

try:
    with contextlib.redirect_stdout(buffer):
        exec(compile(payload["code"], "<learner code>", "exec"), namespace)
except BaseException:
    result["ok"] = False
    result["error"] = traceback.format_exc(limit=4)

result["stdout"] = buffer.getvalue()

if result["ok"]:
    for test in payload["tests"]:
        out = io.StringIO()
        entry = {"name": test["name"], "passed": False, "message": "", "output": ""}
        try:
            with contextlib.redirect_stdout(out):
                exec(compile(test["code"], "<test>", "exec"), namespace)
            entry["passed"] = True
        except AssertionError as err:
            entry["message"] = str(err) or "assertion failed"
        except BaseException:
            lines = traceback.format_exc(limit=2).strip().splitlines()
            entry["message"] = lines[-1] if lines else "error"
        entry["output"] = out.getvalue()
        result["tests"].append(entry)

json.dumps(result)
`;

self.onmessage = async (event) => {
  const message = event.data || {};

  /* Booting is separate from running: the first load downloads about 10 MB of
     Python, which must never be charged against the 5-second run timeout. */
  if (message.type === 'boot') {
    try {
      await boot();
      self.postMessage({ type: 'booted' });
    } catch (err) {
      self.postMessage({ type: 'boot-failed', error: String((err && err.message) || err) });
    }
    return;
  }

  if (message.type !== 'run') return;
  try {
    const py = await boot();
    py.globals.set('__payload', JSON.stringify({
      code: String(message.code || ''),
      tests: (message.tests || []).map((test) => ({ name: String(test.name), code: String(test.code) }))
    }));
    const raw = await py.runPythonAsync(HARNESS);
    const parsed = JSON.parse(raw);
    self.postMessage({
      type: 'result',
      id: message.id,
      ok: Boolean(parsed.ok),
      stdout: parsed.stdout || '',
      error: parsed.error || null,
      tests: parsed.tests || []
    });
  } catch (err) {
    self.postMessage({
      type: 'result',
      id: message.id,
      ok: false,
      stdout: '',
      error: 'Python failed to start: ' + String((err && err.message) || err),
      tests: []
    });
  }
};
