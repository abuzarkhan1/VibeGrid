use std::io::{BufRead, BufReader, Read, Write};
use std::net::{SocketAddr, TcpStream};
use std::time::{Duration, Instant};

use serde_json::{json, Value};

pub const EXIT_OK: i32 = 0;
pub const EXIT_USAGE: i32 = 2;
pub const EXIT_TIMEOUT: i32 = 3;
pub const EXIT_AUTH: i32 = 4;
pub const EXIT_REMOTE: i32 = 5;
pub const EXIT_NOT_FOUND: i32 = 6;

pub(crate) const CODE_VALIDATION: &str = "validation";
pub(crate) const CODE_TIMEOUT: &str = "timeout";
pub(crate) const CODE_UNAUTHORIZED: &str = "unauthorized";
pub(crate) const CODE_FORBIDDEN: &str = "forbidden";
pub(crate) const CODE_NOT_FOUND: &str = "not_found";
pub(crate) const CODE_RUN_ERROR: &str = "run_error";

pub(crate) fn exit_code_for_code(code: &str) -> i32 {
    match code {
        CODE_VALIDATION => EXIT_USAGE,
        CODE_TIMEOUT => EXIT_TIMEOUT,
        CODE_UNAUTHORIZED | CODE_FORBIDDEN => EXIT_AUTH,
        CODE_NOT_FOUND => EXIT_NOT_FOUND,
        _ => EXIT_REMOTE,
    }
}

fn code_for_exit_code(exit_code: i32) -> &'static str {
    match exit_code {
        EXIT_USAGE => CODE_VALIDATION,
        EXIT_TIMEOUT => CODE_TIMEOUT,
        EXIT_AUTH => CODE_UNAUTHORIZED,
        EXIT_NOT_FOUND => CODE_NOT_FOUND,
        _ => CODE_RUN_ERROR,
    }
}

const DEFAULT_TIMEOUT_SECS: u64 = 45;
const DEFAULT_FOLLOW_TIMEOUT_SECS: u64 = 300;

const USAGE: &str = r#"VibeGrid local control — supervise this orchestration run from the lead agent or CI.

Usage: {exe} control ACTION [options]

Actions, with the JSON object each one takes:
  list      {}
            The run, every task with its status and latest result, and the
            harness/model IDs you may assign.
  delegate  {"title":"Short title","harness":"<id from list>",
             "model":"<id from list>","prompt":"Self-contained instructions",
             "files":["src/feature"],"dependsOn":["<taskId>"],
             "acceptance":["npm test passes"]}
            Queue a worker and return its taskId. "model" is optional and
            defaults to the first model list allows for that harness.
            "files" is the write scope: project-relative paths, where a
            directory covers its descendants and ["."] reserves the whole
            checkout. "dependsOn" holds taskIds that must be reviewed first;
            their accepted results are handed to this worker. "acceptance" is
            an optional list of checkable statements that are true when done.
  get       {"taskId":"..."}
            One task, including its latest result.
  wait      {"timeoutSeconds":20}
            Block until a task changes state, or until the timeout (0-25).
            Returns at once when paused, stopped, or nothing is running or queued.
  respond   {"taskId":"...","requestId":7,"decision":"allow"|"deny"}
            Answer an approval an agent is blocked on. Agents never prompt the
            user; list, get and wait report the prompt as that task's
            "needsInput", and it stays stopped until you decide.
  answer    {"taskId":"...","requestId":9,"answers":{"<questionId>":["<optionId>"]}}
            Answer a question an agent asked, or pass "skip":true instead of
            "answers". The question and its options come from needsInput.
  steer     {"taskId":"...","text":"..."}
            Redirect an agent that is still running, without discarding the
            work it has already done. Use this the moment you see it going
            the wrong way; message only lands once it has stopped.
  message   {"taskId":"...","text":"...","dependsOn":["<taskId>"]}
            Send a stopped worker another turn within its existing scope; it
            keeps its session, checkout and history. On a queued task it
            replaces the instructions. "dependsOn" is optional and replaces
            the prerequisites, for example after one was cancelled.
  retry     {"taskId":"...","text":"...","files":["src/feature"]}
            Retry a stopped worker with corrected project-relative write
            scopes. Use this only when the additional files are required.
  cancel    {"taskId":"..."}
            Cancel a task, whether it is running or still queued. Queued tasks
            that depended on it are returned as "blockedTasks".
  review    {"taskId":"...","evidence":"npm test: 42 passed"}
            Accept a completed task's result and bring its changes into the
            lead checkout. "evidence" says what you checked; it is required
            when the task has acceptance criteria. Workers queued on the same
            files start only after this.
  finish    {}
            End the run, once every task is accepted or cancelled.

Outputs (inside {"ok":true,"result":...}):
  list      {run, harnesses}; run.status is active|paused|stopped|finished
  delegate  {taskId, sessionId, status}
  get       task fields plus runStatus, waitingFor and needsInput
  wait      the run view, including status and tasks
  respond   {taskId, decision}
  answer    {taskId, answered}
  steer     {taskId, steered}
  message   {taskId, status}
  retry     {taskId, status, files}
  cancel    {cancelled: true} (plus blockedTasks when dependents are stuck)
  review    {accepted: true, integrated, cleaned, files}
  finish    {finished: true} (plus cleanupPending when a worktree remains)

Usual loop: list -> delegate ... -> wait or get -> steer an agent that drifts,
unblock one with respond or answer -> inspect the changes yourself -> message
for corrections -> review each task -> finish.

When paused, list, get and wait still return the reason and recovery steps.
Do not keep polling or retry mutations. Explain the pause and ask the user to
click Resume in VibeGrid. Resume continues interrupted workers in their
retained checkouts. A policy-blocked worker remains stopped until message,
retry or cancel explicitly resolves it.

Output is one JSON line per call: {"ok":true,"result":...} or
{"ok":false,"error":"...","code":"...","exitCode":N}. With --follow, wait
prints one JSON line per wait response. Input must be a JSON object; unknown
fields are rejected rather than ignored.

Options:
  --json JSON         Input JSON object inline, e.g. --json '{"taskId":"..."}'.
  --input FILE|-      Read the JSON object from a file, or stdin with -.
                      Supply only one of --json and --input.
  --request-id ID     Idempotency key (default: a new UUID). Every call carries
                      a request ID, and the run applies each ID at most once. A
                      failed response reports the ID it used as "requestId" and
                      "retryWith" whenever the outcome is unknown — a timeout,
                      say. Retry that exact call with --request-id ID; retrying
                      a delegate under a fresh ID would queue a second worker.
  --follow            With wait only: keep polling wait until the run status is
                      no longer "active" (finished, stopped or paused), or
                      until --timeout expires. Prints one JSON line per wait
                      response. Exits 0 when the run becomes inactive; inspect
                      result.status to distinguish finished from paused/stopped.
  --timeout SECONDS   Overall deadline for this invocation (1-86400). Default:
                      45 for one call, 300 with --follow. On expiry the CLI
                      prints a timeout error (code "timeout") and exits 3.
  --endpoint HOST:PORT Override the control endpoint. Must be loopback:
                      127.0.0.1:PORT, [::1]:PORT or localhost:PORT.
  --token TOKEN       Override the session credential. Never printed. Prefer
                      the environment variable; argv is visible in process
                      listings.
  --headless          Use the headless-run namespace and credentials from
                      VIBEGRID_HEADLESS_ENDPOINT / VIBEGRID_HEADLESS_TOKEN.
                      Headless credentials are scoped to one run, its validated
                      workspace root/worktrees and an explicit action list; they
                      accept the 12 orchestration actions only, are revocable,
                      and can be narrowed to a read-only subset. A headless
                      token also works on the normal control namespace for the
                      run's own harness process.
  --help, -h          Show this help.

Environment:
  VIBEGRID_CONTROL_ENDPOINT / VIBEGRID_CONTROL_TOKEN   window-bound control run
  VIBEGRID_HEADLESS_ENDPOINT / VIBEGRID_HEADLESS_TOKEN headless run (--headless)
  VIBEGRID_APP_ENDPOINT / VIBEGRID_APP_TOKEN           app actions (`app` mode)
Flags --endpoint and --token take precedence over the environment. VibeGrid
sets the credentials for the lead agent's process only; never print them.

Blocking, polling and cleanup:
  wait blocks server-side for up to timeoutSeconds (0-25); list/get return at
  once. --follow repeats wait until the run is no longer active or --timeout
  expires. Exiting this CLI, or a failure here, never cancels an accepted
  task. A headless credential is revoked automatically when finish succeeds,
  when its timeout expires, or when its host revokes it; revocation releases
  the run's workers, scratch scopes and pending requests.

Exit codes:
  0  success (ok: true), or --help
  2  usage or input validation error (unknown action/field/flag, invalid JSON,
     malformed endpoint, invalid --timeout, --follow with a non-wait action)
  3  timeout (--timeout expired, --follow deadline, or the host timed out)
  4  authentication or permission denied (missing/revoked/expired credential,
     action not allowed for this scoped run, workspace or scope violation,
     non-loopback endpoint)
  5  remote or run error (connection failure, run rejected the call, invalid
     response from the host)
  6  not found (unknown run or task)

Headless runs (CI/automation):
  A headless host creates a scoped credential with control_headless_create
  (or control_headless_attach for an existing run), receiving runId, endpoint,
  token, workspaceRoot and allowed actions. control_headless_attach_worker
  confines workers to the run's validated workspace/worktrees;
  control_headless_revoke revokes a credential and releases its workers;
  control_headless_status lists active grants without tokens. Requests are
  bound to that run and workspace; only the orchestration actions above are
  accepted, and no shell command is executed by this CLI or the control
  transport.

  CI example:
    export VIBEGRID_HEADLESS_ENDPOINT=127.0.0.1:49321
    export VIBEGRID_HEADLESS_TOKEN="$VIBEGRID_RUN_TOKEN"
    {exe} control list --headless --json '{}'
    {exe} control delegate --headless --request-id ci-1 \
      --json '{"title":"Fix tests","harness":"codex","prompt":"Run the suite and fix failures","files":["src"]}'
    {exe} control wait --headless --follow --timeout 600 --json '{"timeoutSeconds":20}'
    {exe} control review --headless --json '{"taskId":"<taskId>"}'
    {exe} control finish --headless --json '{}'

Tasks run inside the VibeGrid app, not in this process. Exiting this CLI, or a
failure here, never cancels a task that was already accepted.

VibeGrid sets VIBEGRID_CONTROL_ENDPOINT and VIBEGRID_CONTROL_TOKEN for the lead
agent's process only. They are already in your environment; never print them.
"#;

pub(crate) const ACTIONS: [&str; 12] = [
    "list", "delegate", "get", "steer", "message", "retry", "cancel", "wait", "review", "finish",
    "respond", "answer",
];
pub(crate) const TEAMMATE_APP_ACTIONS: [&str; 8] = [
    "teammates.list",
    "teammates.workspace",
    "teammates.delegate",
    "teammates.delegations",
    "teammates.request_pr",
    "teammates.propose",
    "teammates.suggest",
    "teammates.add_project",
];

pub(crate) fn is_teammate_app_action(action: &str) -> bool {
    TEAMMATE_APP_ACTIONS.contains(&action)
}

pub(crate) fn is_teammate_scoped_action_allowed(action: &str) -> bool {
    is_teammate_app_action(action)
        || matches!(
            action,
            "memory.read"
                | "memory.search"
                | "memory.add"
                | "sessions.list"
                | "sessions.read"
                | "sessions.send"
        )
}

const APP_ACTIONS: [&str; 50] = [
    "models.list",
    "sessions.list",
    "sessions.read",
    "sessions.send",
    "sessions.draft",
    "sessions.start",
    "sessions.stop",
    "sessions.archive",
    "sessions.delete",
    "goals.read",
    "goals.signal",
    "todos.list",
    "todos.create",
    "todos.update",
    "automations.list",
    "automations.run",
    "automations.enable",
    "background.list",
    "background.stop",
    "worktrees.list",
    "worktrees.create",
    "folders.list",
    "folders.move",
    "notes.list",
    "notes.read",
    "notes.write",
    "artifacts.list",
    "artifacts.read",
    "artifacts.write",
    "soul.read",
    "soul.update",
    "memory.read",
    "memory.search",
    "memory.add",
    "memory.replace",
    "memory.remove",
    "habits.list",
    "habits.add",
    "habits.update",
    "habits.run",
    "habits.remove",
    "chat.card",
    "teammates.list",
    "teammates.workspace",
    "teammates.delegate",
    "teammates.delegations",
    "teammates.request_pr",
    "teammates.propose",
    "teammates.suggest",
    "teammates.add_project",
];
const APP_USAGE: &str = r#"VibeGrid app access — use in a thread enabled by /operator.

Usage: {exe} app ACTION [--json JSON | --input FILE|-] [--request-id ID]

A Vibe works on several projects: add "project":"<path or name>" to the
sessions.*, worktrees.*, folders.*, todos.*, automations.* and background.*
actions to choose which one. It may be left out when the Mono has a single
project.

Actions:
  models.list    {}  Available providers, models, settings and permission modes.
  sessions.list  {}  Project sessions with IDs, busy status, hasDraft and archived.
  sessions.read  {"sessionId":"...","before":"<turnId>","limit":3,"maxChars":1200}
                  Read up to 3 recent user/assistant exchanges. Tools and
                  reasoning are omitted. Omit before for the newest page;
                  pass nextBefore from a result for older exchanges. maxChars
                  caps each message (200-6000, default 1200).
  sessions.send  {"sessionId":"...","prompt":"...","notifyOnComplete":true}
                  Submit a follow-up to an idle session in this project.
                  A busy session is rejected. Reuse --request-id on retries.
                  Optional notifyOnComplete:true asks for a completion report
                  in the calling Mono's chat. It waits until that Mono is idle.
  sessions.draft {"sessionId":"...","prompt":"..."}
                  Save an unsent draft in an idle project session. Existing
                  drafts are preserved; send or remove one in VibeGrid first.
                  Reuse --request-id on retries.
  sessions.start {"prompt":"...","harness":"codex","model":"codex:...",
                  "effort":"high","reveal":false,
                  "workspaceMode":"current","worktreeCwd":"<path>","draft":false,
                  "placement":"right",
                  "besideSessionId":"<visible session ID>"}
                  Start a session with the prompt. It waits in the sidebar,
                  under the calling session, until the user opens it. Set
                  reveal:true or placement right or down only when the user
                  asks to see it open; a split puts it beside a visible
                  session pane. A split defaults to the
                  calling session; besideSessionId chooses another visible
                  session in this project, including one just created. Set
                  draft:true to save the prompt unsent; no agent turn runs.
                  Otherwise the turn is submitted.
                  Submitted sessions notify the calling Mono by default when
                  this turn completes, fails or is cancelled. The Mono reviews
                  it and reports back once idle. Set notifyOnComplete:false
                  when the user asks not to receive a report. Drafts do not
                  notify; notifyOnComplete:true cannot be combined with draft:true.
                  Sessions monitored during the same Vibe turn form one group:
                  their results arrive together after every session stops.
                  The Mono reviews the whole group and gives one combined report.
                  Rejected launches or follow-ups return a CLI error without
                  a later completion report. When a Mono successfully stops,
                  archives or deletes a monitored session, its pending report
                  for that session is dismissed; acknowledge the action in
                  the current reply. Other sessions' reports are kept.
                  Returns after creation/acceptance, not agent completion;
                  use its ID with folders.move immediately. Optional model,
                  effort, modelSettings, permission mode and workspace choice
                  use composer values. Set worktreeCwd to a path from
                  worktrees.list to choose a specific existing checkout, or
                  workspaceMode:"worktree" and optional worktreeBase to make
                  a new worktree with an automatic branch name. Omit
                  runtimeMode to inherit this
                  session's permission mode; set it to override. Run
                  models.list for allowed IDs. cwd is your project; no attachments.
  sessions.stop {"sessionId":"..."}
                  Stop a session's current turn and pause its queued messages.
                  The conversation and checkout are kept. Idle sessions are
                  unchanged. Reuse --request-id on retries.
  sessions.archive {"sessionId":"..."}
                  Stop the session if running, save its conversation, and
                  archive it. It can be restored from VibeGrid's archive.
                  Open files, terminals and worktrees are kept.
                  Reuse --request-id on retries.
  sessions.delete {"sessionId":"..."}
                  Stop the session if running and permanently delete its
                  saved conversation. Open files, terminals and worktrees
                  are kept. Reuse --request-id on retries.
                  stop, archive and delete cannot target the calling session,
                  Mono chats, habit runs or orchestration workers. Sessions
                  must belong to the chosen project.
  goals.read     {}  The calling session's current persistent goal, or null.
  goals.signal   {"outcome":"achieved"}
                  Signal "achieved" after authoritative verification, or
                  "blocked" when an external blocker prevents progress. Only
                  the calling session's goal can change. Reuse --request-id
                  on retries.
  todos.list     {}  Tasks owned by this project, including completion and
                  source-chat linkage.
  todos.create   {"title":"Ship the change","notes":"Optional details",
                  "priority":"high","dueDate":"2026-11-30"}
                  Create in this project and link its source chat when that
                  chat belongs to the project. priority is none, low, medium,
                  high or urgent; dueDate is a real YYYY-MM-DD day. The stable
                  id comes from this session and the request ID. Reuse
                  --request-id on retries.
  todos.update   {"id":"...","title":"Updated task","completed":true}
                  Change title, notes, priority, dueDate or completed. Omitted
                  fields stay unchanged. A task cannot move projects or link
                  another chat. Reuse --request-id on retries.
  automations.list {}  Automations owned by this project, with safe schedule
                  and latest-run metadata.
  automations.run {"id":"..."}
                  Create a manual run for one automation in this project.
                  Reuse --request-id on retries.
  automations.enable {"id":"...","enabled":false}
                  Enable or pause one automation in this project. Reuse
                  --request-id on retries.
  background.list {}  Provider background tasks for sessions in this project.
                  Returns stable taskId, sessionId, title, provider and status;
                  never commands, endpoints, credentials, output or PIDs.
  background.stop {"taskId":"..."}
                  Stop one listed task through its local or remote-safe host
                  path. Never accepts a process id or shell command. Reuse
                  --request-id on retries.
  worktrees.list {}  Working copies in this project, with paths and branches.
  worktrees.create {"branch":"feature/name","base":"HEAD","existing":false}
                  Create a worktree on a named new branch from base (a branch
                  or ref). Set existing:true and omit base to use an existing
                  local branch. Pass the returned path as sessions.start's
                  worktreeCwd to start there.
  folders.list   {}  Folders in your current project.
  folders.move   {"sessionId":"...","folderId":"..."}
                  Or use "newFolderName":"Research" to create a folder.
  notes.list     {"limit":30,"offset":0}  Titles and short previews only.
  notes.read     {"id":"..."}  Full body of one note.
  notes.write    {"title":"Plan","body":"Markdown","tags":["work"]}
                  Create a note linked to this session and project. Omit title
                  to derive it from the body. Use {"id":"...","body":"..."}
                  to edit an existing note; title and tags are also optional.
                  Omitted fields stay unchanged. Reuse --request-id on retries.
  artifacts.list {"limit":30,"offset":0}  Vibe or habit only. Saved artifact titles.
  artifacts.read {"id":"..."}  Full content of one artifact.
  artifacts.write {"kind":"document","title":"PR review",
                   "summary":"Merge queue and blockers",
                   "body":"<complete Markdown>"}
                  Save a document and attach its card below your chat reply.
                  Artifacts are separate from Notes. Currently only kind "document"
                  (Markdown) is supported. Reply briefly; do not
                  repeat the document body in chat. Returns metadata only.
                  To revise, pass {"id":"...","body":"<updated Markdown>"};
                  omitted title stays unchanged. Reuse --request-id on retries.
  soul.read      {}  Mono's own conversation only. Current SOUL.md text and hash.
  soul.update    {"text":"<complete Markdown>","expectedHash":"<hash from soul.read>"}
                  Update your standing instructions only when the user asks.
                  Preserve the other instructions. If the file changed since
                  soul.read, read it again and reapply the requested changes.
                  Habit runs and other sessions cannot change a Mono's soul.
  memory.read    {"topic":"releases"}  Vibe only. Without topic:
                  MEMORY.md, how much of it loads, and the topic names.
  memory.search  {"query":"release tags","since":"7d"}
                  Entries across MEMORY.md, topic notes and the archive that
                  share words with query, best first. since is a date or a
                  span (24h, 7d, 2w) and keeps dated entries from then on.
  memory.add     {"fact":"...","topic":"releases","until":"2026-11-01"}
                  Add one dated entry to MEMORY.md, or to a topic file when
                  topic is set. until is optional, for facts that expire.
                  Oldest entries move to the archive when MEMORY.md is full.
  memory.replace {"find":"text of the old entry","fact":"...","topic":"..."}
                  Strike the one entry containing find through and add fact.
  memory.remove  {"find":"text of the entry","topic":"..."}
                  Delete the one entry containing find, for a wrong entry.
  habits.list    {}  Mono only. Your habits: what each does, when it runs
                  next, and how its last run went.
  habits.add     {"name":"Morning CI check","instructions":"...",
                  "schedule":{"kind":"weekdays","time":"09:00"}}
                  Add only after the user agreed to it in this chat. kind is
                  hourly (with "minute"), daily, weekdays or weekly (with
                  "dayOfWeek", 0 = Sunday); time is local 24-hour HH:MM.
                  Each run is a hidden session that posts to this chat only
                  when it has something worth saying.
  habits.update  {"id":"...","name":"...","instructions":"...",
                  "schedule":{...},"enabled":false}  Change or pause one.
  habits.run     {"id":"..."}  Run one within a minute, to try it out.
  habits.remove  {"id":"..."}
  chat.card      Mono or habit only. Post a card to the Mono's chat:
                  {"type":"pr","repo":"owner/repo","number":123,"note":"..."}
                  {"type":"session","sessionId":"...","note":"..."}
                  {"type":"choices","options":["First choice","Second choice"]}
                  {"type":"habit","name":"...","instructions":"...",
                   "schedule":{"kind":"daily","time":"09:00"}}
                  choices accepts 1–4 options. A habit card is a suggestion;
                  the user must start it before it is scheduled.
  Crew teammate actions are accepted only during an active teammate chat turn.
  A teammate-scoped credential may also use memory.read, memory.search,
  memory.add, sessions.list, sessions.read and sessions.send; broader app
  actions require the user's /operator command in that thread.
  teammates.list {}  Crew roster (id, name, role, scope, status, autonomy).
  teammates.workspace {"projectId":"/abs/project/path"}  Checkout root, branch,
                  dirty state, upstream, remote and active worker count.
  teammates.delegate {"brief":"...","mateId":"optional","projectId":"/abs/path"}
                  Delegate work to a teammate, routing by scope when mateId
                  is omitted. Requires a human-rooted turn; <=4 per turn and
                  depth <=3 are enforced by the store.
  teammates.delegations {}  Sent and received delegation states for your Crew
                  session.
  teammates.request_pr {"taskId":"...","workerSessionId":"..."}
                  Return the task's linked pull request, or post a ship-pr
                  consent card. Never pushes autonomously.
  teammates.propose {"name":"...","role":"...","instructions":"..."}
                  Post a mate-proposal card (Create / Not now). A teammate is
                  created only if the user clicks Create.
  teammates.suggest {"projectId":"/abs/path"}  Deterministic folder scan that
                  posts a mate-suggestions card for the user to review.
  teammates.add_project {"path":"/abs/folder"}  Add a folder as a project, or
                  post a git-init consent card if it is not a git repository.

The output is one JSON line: {"ok":true,"result":...} or {"ok":false,"error":"..."}.
Exit codes: 0 success, 2 usage/validation, 3 timeout, 4 auth/permission,
5 remote/run error, 6 not found. --endpoint, --token and --timeout are accepted.
Use --input - to pass JSON on stdin. Never print VibeGrid credentials.
Keep the same --request-id when retrying a call after an uncertain result.
"#;

fn quoted(value: &str) -> String {
    if !value.starts_with('/') {
        return if value.contains([' ', '\t', '"']) {
            format!("\"{}\"", value.replace('"', ""))
        } else {
            value.into()
        };
    }
    if value
        .chars()
        .all(|c| c.is_ascii_alphanumeric() || "._/-:".contains(c))
    {
        value.into()
    } else {
        format!("'{}'", value.replace('\'', r"'\''"))
    }
}

pub fn help() -> String {
    let exe = std::env::current_exe()
        .map(|path| quoted(&path.to_string_lossy()))
        .unwrap_or_else(|_| "vibegrid".into());
    USAGE.replace("{exe}", &exe)
}

pub fn app_help() -> String {
    let exe = std::env::current_exe()
        .map(|path| quoted(&path.to_string_lossy()))
        .unwrap_or_else(|_| "vibegrid".into());
    APP_USAGE.replace("{exe}", &exe)
}

#[derive(Debug, Clone)]
pub(crate) struct Call {
    pub(crate) action: String,
    pub(crate) input: Value,
    pub(crate) request_id: String,
    pub(crate) follow: bool,
    pub(crate) timeout: Option<u64>,
    pub(crate) endpoint: Option<String>,
    pub(crate) token: Option<String>,
    pub(crate) headless: bool,
}

#[derive(Debug)]
enum Parsed {
    Help,
    Call(Call),
}

pub fn run(args: Vec<String>) -> i32 {
    run_mode(args, false)
}

pub fn run_app(args: Vec<String>) -> i32 {
    run_mode(args, true)
}

fn run_mode(args: Vec<String>, app_mode: bool) -> i32 {
    let env = |key: &str| std::env::var(key).ok();
    let stdout = std::io::stdout();
    let mut out = stdout.lock();
    run_with(&args, app_mode, &env, &mut out)
}

pub(crate) fn run_with(
    args: &[String],
    app_mode: bool,
    env: &dyn Fn(&str) -> Option<String>,
    out: &mut dyn Write,
) -> i32 {
    let parsed = match parse_args_for(args, app_mode) {
        Ok(parsed) => parsed,
        Err(error) => {
            write_coded_error(out, CODE_VALIDATION, &error, None);
            return EXIT_USAGE;
        }
    };
    let call = match parsed {
        Parsed::Help => {
            let _ = writeln!(out, "{}", if app_mode { app_help() } else { help() });
            return EXIT_OK;
        }
        Parsed::Call(call) => call,
    };
    let timeout_secs = call.timeout.unwrap_or(if call.follow {
        DEFAULT_FOLLOW_TIMEOUT_SECS
    } else {
        DEFAULT_TIMEOUT_SECS
    });
    let deadline = Instant::now() + Duration::from_secs(timeout_secs);
    let namespace = if app_mode {
        "app"
    } else if call.headless {
        "headless"
    } else {
        "control"
    };
    let endpoint_key = if app_mode {
        "VIBEGRID_APP_ENDPOINT"
    } else if call.headless {
        "VIBEGRID_HEADLESS_ENDPOINT"
    } else {
        "VIBEGRID_CONTROL_ENDPOINT"
    };
    let token_key = if app_mode {
        "VIBEGRID_APP_TOKEN"
    } else if call.headless {
        "VIBEGRID_HEADLESS_TOKEN"
    } else {
        "VIBEGRID_CONTROL_TOKEN"
    };
    let endpoint_raw = call
        .endpoint
        .clone()
        .or_else(|| env(endpoint_key).filter(|value| !value.trim().is_empty()));
    let Some(endpoint_raw) = endpoint_raw else {
        let message = if app_mode {
            "No VibeGrid app connection. Start this agent turn in VibeGrid."
        } else if call.headless {
            "No VibeGrid headless connection. Pass --endpoint and --token, or set VIBEGRID_HEADLESS_ENDPOINT and VIBEGRID_HEADLESS_TOKEN."
        } else {
            "No VibeGrid connection. Confirm the Orchestrator proposal in VibeGrid first, or pass --endpoint and --token."
        };
        write_coded_error(out, CODE_UNAUTHORIZED, message, None);
        return EXIT_AUTH;
    };
    let token = call
        .token
        .clone()
        .or_else(|| env(token_key).filter(|value| !value.is_empty()));
    let Some(token) = token else {
        write_coded_error(
            out,
            CODE_UNAUTHORIZED,
            "No VibeGrid session credential. Pass --token or set the connection token environment variable.",
            None,
        );
        return EXIT_AUTH;
    };
    let address = match parse_loopback_endpoint(&endpoint_raw) {
        Ok(address) => address,
        Err(EndpointError::Malformed(message)) => {
            write_coded_error(out, CODE_VALIDATION, &message, None);
            return EXIT_USAGE;
        }
        Err(EndpointError::NotLoopback) => {
            write_coded_error(
                out,
                CODE_FORBIDDEN,
                "VibeGrid control only connects to localhost (127.0.0.1 or ::1)",
                None,
            );
            return EXIT_AUTH;
        }
    };
    if call.follow {
        follow_wait(
            &address,
            &token,
            namespace,
            &call,
            app_mode,
            deadline,
            timeout_secs,
            out,
        )
    } else {
        match send(
            &address,
            &token,
            namespace,
            &call.action,
            &call.input,
            &call.request_id,
            deadline,
            app_mode,
        ) {
            Ok(value) => finish_response(out, value, &call.request_id),
            Err(failure) => {
                write_failure(out, &failure, &call.request_id);
                failure.exit_code
            }
        }
    }
}

fn with_retry_hint(mut value: Value, request_id: &str) -> Value {
    if value.get("retryable").and_then(Value::as_bool) == Some(false) {
        return value;
    }
    if value.get("retryable").and_then(Value::as_bool).is_none() {
        let code = value.get("code").and_then(Value::as_str);
        let exit_code = value.get("exitCode").and_then(Value::as_i64);
        let uncertain = match code {
            Some(code) => matches!(code, CODE_TIMEOUT | CODE_RUN_ERROR),
            None => match exit_code {
                Some(code) => matches!(code as i32, EXIT_TIMEOUT | EXIT_REMOTE),
                None => true,
            },
        };
        if !uncertain {
            return value;
        }
    }
    if let Some(object) = value.as_object_mut() {
        object
            .entry("requestId")
            .or_insert_with(|| json!(request_id));
        object
            .entry("retryWith")
            .or_insert_with(|| json!(format!("--request-id {request_id}")));
    }
    value
}

struct Failure {
    error: String,
    code: &'static str,
    exit_code: i32,
    sent: bool,
}
impl Failure {
    fn unsent(code: &'static str, error: impl Into<String>) -> Self {
        Self {
            error: error.into(),
            code,
            exit_code: exit_code_for_code(code),
            sent: false,
        }
    }
    fn sent(code: &'static str, error: impl Into<String>) -> Self {
        Self {
            error: error.into(),
            code,
            exit_code: exit_code_for_code(code),
            sent: true,
        }
    }
}

fn write_coded_error(out: &mut dyn Write, code: &str, message: &str, request_id: Option<&str>) {
    let mut value = json!({
        "ok": false,
        "error": message,
        "code": code,
        "exitCode": exit_code_for_code(code),
    });
    if let Some(id) = request_id {
        value["requestId"] = json!(id);
        value["retryWith"] = json!(format!("--request-id {id}"));
    }
    let _ = writeln!(out, "{value}");
}

fn write_failure(out: &mut dyn Write, failure: &Failure, request_id: &str) {
    let mut response = json!({
        "ok": false,
        "error": failure.error,
        "code": failure.code,
        "exitCode": failure.exit_code,
    });
    if failure.sent && matches!(failure.code, CODE_TIMEOUT | CODE_RUN_ERROR) {
        response["requestId"] = json!(request_id);
        response["retryWith"] = json!(format!("--request-id {request_id}"));
    }
    let _ = writeln!(out, "{response}");
}

pub(crate) fn classify_remote_error(error: &str) -> i32 {
    let lower = error.to_ascii_lowercase();
    let has = |needle: &str| lower.contains(needle);
    if has("no orchestration run was found")
        || has("does not belong to this run")
        || has("not found")
        || has("unknown run")
        || has("unknown task")
        || has("no such task")
    {
        return EXIT_NOT_FOUND;
    }
    if has("timed out") || has("timeout") {
        return EXIT_TIMEOUT;
    }
    if has("revoked or unauthorized")
        || has("unauthorized")
        || has("not allowed")
        || has("forbidden")
        || has("access is inactive")
        || has("outside the allowed workspace")
        || has("outside this orchestration workspace")
        || has("outside this worker")
        || has("controlled by an orchestrator")
        || has("does not host")
        || has("credential")
        || has("only connects to localhost")
        || has("permission denied")
        || has("expired")
    {
        return EXIT_AUTH;
    }
    if has("invalid ")
        || has("unknown ")
        || has("must be")
        || has("requires ")
        || has("provide ")
        || has("at most")
        || has("exceeds")
        || has("too large")
        || has("missing ")
        || has("cannot be combined")
        || has("expected ")
    {
        return EXIT_USAGE;
    }
    EXIT_REMOTE
}

fn response_exit_code(value: &Value) -> i32 {
    if value.get("ok").and_then(Value::as_bool) == Some(true) {
        return EXIT_OK;
    }
    if let Some(code) = value.get("exitCode").and_then(Value::as_i64) {
        let code = code as i32;
        if matches!(
            code,
            EXIT_USAGE | EXIT_TIMEOUT | EXIT_AUTH | EXIT_REMOTE | EXIT_NOT_FOUND
        ) {
            return code;
        }
    }
    if let Some(code) = value.get("code").and_then(Value::as_str) {
        return exit_code_for_code(code);
    }
    let error = value.get("error").and_then(Value::as_str).unwrap_or("");
    classify_remote_error(error)
}

fn code_for_response(exit_code: i32, error: &str) -> &'static str {
    if exit_code == EXIT_AUTH {
        let lower = error.to_ascii_lowercase();
        if lower.contains("forbidden")
            || lower.contains("not allowed")
            || lower.contains("only connects to localhost")
            || lower.contains("permission denied")
        {
            return CODE_FORBIDDEN;
        }
        return CODE_UNAUTHORIZED;
    }
    code_for_exit_code(exit_code)
}

fn finish_response(out: &mut dyn Write, value: Value, request_id: &str) -> i32 {
    match value.get("ok").and_then(Value::as_bool) {
        Some(true) => {
            let _ = writeln!(out, "{value}");
            EXIT_OK
        }
        Some(false) => {
            let mut value = with_retry_hint(value, request_id);
            let exit_code = response_exit_code(&value);
            let error = value
                .get("error")
                .and_then(Value::as_str)
                .unwrap_or("")
                .to_string();
            if let Some(object) = value.as_object_mut() {
                object.entry("exitCode").or_insert_with(|| json!(exit_code));
                if !object.contains_key("code") {
                    object.insert("code".into(), json!(code_for_response(exit_code, &error)));
                }
            }
            let _ = writeln!(out, "{value}");
            exit_code
        }
        None => {
            let failure = Failure::sent(CODE_RUN_ERROR, "VibeGrid returned an invalid response");
            write_failure(out, &failure, request_id);
            EXIT_REMOTE
        }
    }
}

#[allow(clippy::too_many_arguments)]
fn follow_wait(
    address: &SocketAddr,
    token: &str,
    namespace: &str,
    call: &Call,
    app_mode: bool,
    deadline: Instant,
    timeout_secs: u64,
    out: &mut dyn Write,
) -> i32 {
    let mut first = true;
    let mut last_request_id = call.request_id.clone();
    let mut last_sent = false;
    loop {
        if Instant::now() >= deadline {
            let mut failure = Failure::unsent(
                CODE_TIMEOUT,
                format!("Timed out after {timeout_secs} seconds waiting for the run to finish"),
            );
            failure.sent = last_sent;
            write_failure(out, &failure, &last_request_id);
            return EXIT_TIMEOUT;
        }
        let request_id = if first {
            call.request_id.clone()
        } else {
            uuid::Uuid::new_v4().to_string()
        };
        last_request_id = request_id.clone();
        match send(
            address,
            token,
            namespace,
            "wait",
            &call.input,
            &request_id,
            deadline,
            app_mode,
        ) {
            Ok(value) => {
                last_sent = true;
                if value.get("ok").and_then(Value::as_bool) != Some(true) {
                    return finish_response(out, value, &request_id);
                }
                let _ = writeln!(out, "{value}");
                let status = value
                    .pointer("/result/status")
                    .and_then(Value::as_str)
                    .or_else(|| value.pointer("/result/run/status").and_then(Value::as_str));
                if status == Some("active") {
                    let remaining = deadline.saturating_duration_since(Instant::now());
                    if !remaining.is_zero() {
                        std::thread::sleep(Duration::from_millis(50).min(remaining));
                    }
                } else {
                    return EXIT_OK;
                }
            }
            Err(failure) => {
                write_failure(out, &failure, &request_id);
                return failure.exit_code;
            }
        }
        first = false;
    }
}

#[allow(clippy::too_many_arguments)]
fn send(
    address: &SocketAddr,
    token: &str,
    namespace: &str,
    action: &str,
    input: &Value,
    request_id: &str,
    deadline: Instant,
    app_mode: bool,
) -> Result<Value, Failure> {
    let remaining = deadline.saturating_duration_since(Instant::now());
    if remaining.is_zero() {
        return Err(Failure::unsent(
            CODE_TIMEOUT,
            "Timed out before sending the request",
        ));
    }
    let mut stream = TcpStream::connect_timeout(address, Duration::from_secs(3).min(remaining))
        .map_err(|error| {
            if matches!(
                error.kind(),
                std::io::ErrorKind::TimedOut | std::io::ErrorKind::WouldBlock
            ) {
                Failure::unsent(
                    CODE_TIMEOUT,
                    format!("Timed out connecting to VibeGrid at {address}"),
                )
            } else {
                Failure::unsent(
                    CODE_RUN_ERROR,
                    format!(
                        "Cannot connect to VibeGrid at {address}: {error}. The app may have restarted, or this agent's sandbox may be blocking localhost."
                    ),
                )
            }
        })?;
    let remaining = deadline.saturating_duration_since(Instant::now());
    if remaining.is_zero() {
        return Err(Failure::unsent(
            CODE_TIMEOUT,
            "Timed out before sending the request",
        ));
    }
    stream
        .set_read_timeout(Some(remaining))
        .map_err(|error| Failure::unsent(CODE_RUN_ERROR, error.to_string()))?;
    stream
        .set_write_timeout(Some(Duration::from_secs(5).min(remaining)))
        .map_err(|error| Failure::unsent(CODE_RUN_ERROR, error.to_string()))?;
    let payload = json!({
        "token": token,
        "action": action,
        "input": input,
        "requestId": request_id,
        "namespace": namespace,
    });
    writeln!(stream, "{payload}").map_err(|error| {
        Failure::sent(
            CODE_RUN_ERROR,
            format!("Could not send request to VibeGrid: {error}"),
        )
    })?;
    let mut line = String::new();
    let max_response: u64 = if app_mode { 4_000_000 } else { 2_000_000 };
    let read = BufReader::new(stream)
        .take(max_response + 1)
        .read_line(&mut line);
    match read {
        Ok(_) => {}
        Err(error) => {
            if matches!(
                error.kind(),
                std::io::ErrorKind::TimedOut | std::io::ErrorKind::WouldBlock
            ) {
                return Err(Failure::sent(
                    CODE_TIMEOUT,
                    "Timed out waiting for VibeGrid",
                ));
            }
            return Err(Failure::sent(
                CODE_RUN_ERROR,
                format!("No reply from VibeGrid: {error}"),
            ));
        }
    }
    if line.is_empty() {
        return Err(Failure::sent(CODE_RUN_ERROR, "No reply from VibeGrid"));
    }
    if line.len() > max_response as usize {
        return Err(Failure::sent(
            CODE_RUN_ERROR,
            "VibeGrid response is too large",
        ));
    }
    serde_json::from_str(&line)
        .map_err(|_| Failure::sent(CODE_RUN_ERROR, "VibeGrid returned an invalid response"))
}

#[derive(Debug)]
enum EndpointError {
    Malformed(String),
    NotLoopback,
}

fn parse_loopback_endpoint(raw: &str) -> Result<SocketAddr, EndpointError> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err(EndpointError::Malformed(
            "Invalid VibeGrid endpoint: provide 127.0.0.1:PORT, [::1]:PORT or localhost:PORT"
                .into(),
        ));
    }
    if trimmed.starts_with("http://") || trimmed.starts_with("https://") {
        return Err(EndpointError::Malformed(
            "Invalid VibeGrid endpoint: use HOST:PORT, not a URL".into(),
        ));
    }
    let normalized = match trimmed.strip_prefix("localhost:") {
        Some(rest) => format!("127.0.0.1:{rest}"),
        None => trimmed.to_string(),
    };
    let address: SocketAddr = normalized.parse().map_err(|_| {
        EndpointError::Malformed(format!(
            "Invalid VibeGrid endpoint \"{trimmed}\": expected 127.0.0.1:PORT, [::1]:PORT or localhost:PORT"
        ))
    })?;
    if address.port() == 0 {
        return Err(EndpointError::Malformed(format!(
            "Invalid VibeGrid endpoint \"{trimmed}\": port must not be 0"
        )));
    }
    if !address.ip().is_loopback() {
        return Err(EndpointError::NotLoopback);
    }
    Ok(address)
}

fn read_capped(mut source: impl Read) -> Result<String, String> {
    let mut raw = String::new();
    source
        .by_ref()
        .take(262_145)
        .read_to_string(&mut raw)
        .map_err(|e| e.to_string())?;
    if raw.len() > 262_144 {
        return Err("Input exceeds 256 KiB".into());
    }
    Ok(raw)
}

#[cfg(test)]
fn parse_args(args: &[String]) -> Result<Parsed, String> {
    parse_args_for(args, false)
}

fn parse_args_for(args: &[String], app_mode: bool) -> Result<Parsed, String> {
    let is_help = |value: &str| matches!(value, "help" | "--help" | "-h");
    let Some(action) = args.first() else {
        return Ok(Parsed::Help);
    };
    if is_help(action) {
        return Ok(Parsed::Help);
    }
    let action = action.clone();
    let allowed = if app_mode {
        APP_ACTIONS.contains(&action.as_str())
    } else {
        ACTIONS.contains(&action.as_str())
    };
    if !allowed {
        let names = if app_mode {
            APP_ACTIONS.join(", ")
        } else {
            ACTIONS.join(", ")
        };
        return Err(format!(
            "Unknown action: {action}. Use one of: {names}. Run {} --help.",
            if app_mode { "app" } else { "control" }
        ));
    }
    let mut input = None;
    let mut request_id = uuid::Uuid::new_v4().to_string();
    let mut follow = false;
    let mut timeout = None;
    let mut endpoint = None;
    let mut token = None;
    let mut headless = false;
    let mut index = 1;
    while index < args.len() {
        let raw = &args[index];
        if is_help(raw) {
            return Ok(Parsed::Help);
        }
        if !raw.starts_with("--") {
            return Err(format!(
                "Unexpected argument: {raw}. Pass the JSON object as --json '<JSON>'."
            ));
        }
        let (flag, inline) = match raw.split_once('=') {
            Some((flag, value)) => (flag, Some(value.to_string())),
            None => (raw.as_str(), None),
        };
        match flag {
            "--follow" => {
                if inline.is_some() {
                    return Err("--follow takes no value".into());
                }
                follow = true;
                index += 1;
                continue;
            }
            "--headless" => {
                if inline.is_some() {
                    return Err("--headless takes no value".into());
                }
                headless = true;
                index += 1;
                continue;
            }
            _ => {}
        }
        let value = match inline {
            Some(value) => {
                index += 1;
                value
            }
            None => {
                let value = args
                    .get(index + 1)
                    .ok_or_else(|| {
                        format!(
                            "Missing value for {flag}. Run {} --help for the argument list.",
                            if app_mode { "app" } else { "control" }
                        )
                    })?
                    .clone();
                index += 2;
                value
            }
        };
        match flag {
            "--request-id" => request_id = value,
            "--json" | "--input" => {
                if input.is_some() {
                    return Err("Supply only one input".into());
                }
                let raw_json = if flag == "--json" {
                    if value.len() > 262_144 {
                        return Err("Input exceeds 256 KiB".into());
                    }
                    value
                } else if value == "-" {
                    read_capped(std::io::stdin())?
                } else {
                    read_capped(std::fs::File::open(&value).map_err(|e| e.to_string())?)?
                };
                let parsed: Value = serde_json::from_str(&raw_json)
                    .map_err(|e| format!("Invalid JSON: {e}. Pass one JSON object, e.g. --json '{{\"taskId\":\"...\"}}'."))?;
                if !parsed.is_object() {
                    return Err("Input must be a JSON object".into());
                }
                input = Some(parsed);
            }
            "--timeout" => {
                let parsed: u64 = value.parse().map_err(|_| {
                    format!("Invalid --timeout \"{value}\": provide whole seconds from 1 to 86400")
                })?;
                if parsed == 0 || parsed > 86_400 {
                    return Err(format!(
                        "Invalid --timeout \"{value}\": provide whole seconds from 1 to 86400"
                    ));
                }
                timeout = Some(parsed);
            }
            "--endpoint" => {
                let trimmed = value.trim();
                if trimmed.is_empty() {
                    return Err(
                        "Invalid --endpoint: provide 127.0.0.1:PORT, [::1]:PORT or localhost:PORT"
                            .into(),
                    );
                }
                endpoint = Some(trimmed.to_string());
            }
            "--token" => {
                if value.is_empty() {
                    return Err("Invalid --token: provide a non-empty credential".into());
                }
                token = Some(value);
            }
            _ => {
                return Err(format!(
                    "Unknown option: {flag}. Supported: --json, --input, --request-id, --follow, --timeout, --endpoint, --token, --headless."
                ));
            }
        }
    }
    if request_id.is_empty() || request_id.len() > 128 {
        return Err("Invalid request ID".into());
    }
    if app_mode
        && !request_id
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_'))
    {
        return Err("App request IDs may contain only letters, digits, - and _".into());
    }
    if app_mode && headless {
        return Err("--headless is only supported with control actions".into());
    }
    if follow && (app_mode || action != "wait") {
        return Err("--follow is only supported with the control wait action".into());
    }
    let input = input.unwrap_or_else(|| json!({}));
    if !app_mode {
        validate_action_input(&action, &input)?;
    }
    Ok(Parsed::Call(Call {
        action,
        input,
        request_id,
        follow,
        timeout,
        endpoint,
        token,
        headless,
    }))
}

fn validate_action_input(action: &str, input: &Value) -> Result<(), String> {
    let object = input
        .as_object()
        .ok_or_else(|| "Input must be a JSON object".to_string())?;
    let allowed: &[&str] = match action {
        "list" | "finish" => &[],
        "delegate" => &[
            "title",
            "harness",
            "model",
            "prompt",
            "files",
            "dependsOn",
            "acceptance",
        ],
        "get" | "cancel" => &["taskId"],
        "review" => &["taskId", "evidence"],
        "wait" => &["timeoutSeconds"],
        "steer" => &["taskId", "text"],
        "message" => &["taskId", "text", "dependsOn"],
        "retry" => &["taskId", "text", "files"],
        "respond" => &["taskId", "requestId", "decision"],
        "answer" => &["taskId", "requestId", "answers", "skip"],
        _ => return Err(format!("Unknown action: {action}. Run control --help.")),
    };
    let unknown: Vec<&str> = object
        .keys()
        .filter(|key| !allowed.contains(&key.as_str()))
        .map(String::as_str)
        .collect();
    if !unknown.is_empty() {
        let label = if unknown.len() == 1 {
            "field"
        } else {
            "fields"
        };
        let accepted = if allowed.is_empty() {
            format!("{action} takes no input.")
        } else {
            format!("{action} accepts: {}.", allowed.join(", "))
        };
        return Err(format!(
            "Unknown {action} {label}: {}. {accepted}",
            unknown.join(", ")
        ));
    }
    match action {
        "list" | "finish" => Ok(()),
        "delegate" => {
            require_string(object, "title", 160)?;
            require_string(object, "harness", 64)?;
            require_string(object, "prompt", 30_000)?;
            require_scopes(object, "files")?;
            if object.contains_key("model") {
                require_string(object, "model", 256)?;
            }
            if object.contains_key("dependsOn") {
                require_string_array(object, "dependsOn", 40, 128, true)?;
            }
            if object.contains_key("acceptance") {
                require_string_array(object, "acceptance", 12, 512, true)?;
            }
            Ok(())
        }
        "get" | "cancel" | "review" => {
            require_string(object, "taskId", 128)?;
            if object.contains_key("evidence") {
                require_string(object, "evidence", 4_000)?;
            }
            Ok(())
        }
        "wait" => {
            if let Some(value) = object.get("timeoutSeconds") {
                let Some(seconds) = value.as_i64() else {
                    return Err("Invalid timeoutSeconds: provide an integer from 0 to 25".into());
                };
                if !(0..=25).contains(&seconds) {
                    return Err("Invalid timeoutSeconds: provide an integer from 0 to 25".into());
                }
            }
            Ok(())
        }
        "steer" | "message" => {
            require_string(object, "taskId", 128)?;
            require_string(object, "text", 30_000)?;
            if object.contains_key("dependsOn") {
                require_string_array(object, "dependsOn", 40, 128, true)?;
            }
            Ok(())
        }
        "retry" => {
            require_string(object, "taskId", 128)?;
            require_string(object, "text", 30_000)?;
            require_scopes(object, "files")?;
            Ok(())
        }
        "respond" => {
            require_string(object, "taskId", 128)?;
            require_non_negative_integer(object, "requestId")?;
            let decision = require_string(object, "decision", 16)?;
            if decision != "allow" && decision != "deny" {
                return Err("Invalid decision: use \"allow\" or \"deny\"".into());
            }
            Ok(())
        }
        "answer" => {
            require_string(object, "taskId", 128)?;
            require_non_negative_integer(object, "requestId")?;
            match object.get("skip") {
                Some(Value::Bool(true)) => Ok(()),
                Some(_) => Err("Invalid skip: pass {\"skip\":true} or provide answers".into()),
                None => match object.get("answers") {
                    Some(Value::Object(answers)) => {
                        if answers.is_empty() {
                            return Err(
                                "Invalid answers: answer at least one question, or pass {\"skip\":true}"
                                    .into(),
                            );
                        }
                        for (question, options) in answers {
                            if question.trim().is_empty() || question.len() > 128 {
                                return Err(
                                    "Invalid answers: question IDs must be non-empty strings under 128 characters"
                                        .into(),
                                );
                            }
                            let Some(options) = options.as_array() else {
                                return Err(format!(
                                    "Invalid answers.{question}: provide an array of option IDs"
                                ));
                            };
                            if options.is_empty() || options.len() > 16 {
                                return Err(format!(
                                    "Invalid answers.{question}: provide 1 to 16 option IDs"
                                ));
                            }
                            for option in options {
                                match option.as_str() {
                                    Some(value)
                                        if !value.trim().is_empty() && value.len() <= 128 => {}
                                    _ => {
                                        return Err(format!(
                                            "Invalid answers.{question}: option IDs must be non-empty strings under 128 characters"
                                        ))
                                    }
                                }
                            }
                        }
                        Ok(())
                    }
                    Some(_) => {
                        Err("Invalid answers: provide an object of questionId -> [optionId]".into())
                    }
                    None => Err(
                        "Answer at least one question with answers, or pass {\"skip\":true}".into(),
                    ),
                },
            }
        }
        _ => Ok(()),
    }
}

fn require_string<'a>(
    object: &'a serde_json::Map<String, Value>,
    field: &str,
    max: usize,
) -> Result<&'a str, String> {
    match object.get(field) {
        Some(Value::String(value)) => {
            let trimmed = value.trim();
            if trimmed.is_empty() {
                return Err(format!("Invalid {field}: provide a non-empty string"));
            }
            if value.chars().count() > max {
                return Err(format!("Invalid {field}: keep it under {max} characters"));
            }
            Ok(trimmed)
        }
        _ => Err(format!("Invalid {field}: provide a non-empty string")),
    }
}

fn require_non_negative_integer(
    object: &serde_json::Map<String, Value>,
    field: &str,
) -> Result<(), String> {
    match object.get(field) {
        Some(value) if value.as_i64().is_some_and(|number| number >= 0) => Ok(()),
        Some(value) if value.as_u64().is_some() => Ok(()),
        _ => Err(format!("Invalid {field}: provide a non-negative integer")),
    }
}

fn require_string_array(
    object: &serde_json::Map<String, Value>,
    field: &str,
    max_items: usize,
    max_len: usize,
    allow_empty: bool,
) -> Result<(), String> {
    let Some(value) = object.get(field) else {
        return Err(format!("Invalid {field}: provide an array of strings"));
    };
    let Some(items) = value.as_array() else {
        return Err(format!("Invalid {field}: provide an array of strings"));
    };
    if items.is_empty() && !allow_empty {
        return Err(format!("Invalid {field}: provide at least one entry"));
    }
    if items.len() > max_items {
        return Err(format!("Invalid {field}: at most {max_items} entries"));
    }
    for item in items {
        match item.as_str() {
            Some(text) if !text.trim().is_empty() && text.chars().count() <= max_len => {}
            _ => {
                return Err(format!(
                    "Invalid {field}: entries must be non-empty strings under {max_len} characters"
                ))
            }
        }
    }
    Ok(())
}

fn require_scopes(object: &serde_json::Map<String, Value>, field: &str) -> Result<(), String> {
    require_string_array(object, field, 64, 512, false)?;
    let items = object[field].as_array().expect("validated array");
    for item in items {
        let text = item.as_str().expect("validated string");
        let slashed = text.replace('\\', "/");
        let drive_prefix = slashed.len() >= 2
            && slashed.as_bytes()[0].is_ascii_alphabetic()
            && slashed.as_bytes()[1] == b':';
        if slashed.starts_with('/')
            || slashed.starts_with("//")
            || drive_prefix
            || slashed.split('/').any(|part| part == "..")
        {
            return Err(format!(
                "Invalid file scope \"{text}\". Use project-relative paths without '..', or '.' for the whole project"
            ));
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    fn args(values: &[&str]) -> Vec<String> {
        values.iter().map(|s| s.to_string()).collect()
    }
    fn call(values: &[&str]) -> Result<(String, Value, String), String> {
        match parse_args(&args(values))? {
            Parsed::Call(call) => Ok((call.action, call.input, call.request_id)),
            Parsed::Help => Err("help".into()),
        }
    }
    #[test]
    fn validates_inputs_without_invoking_a_shell() {
        let (_, input, id) = call(&[
            "delegate",
            "--json",
            r#"{"title":"Check","harness":"codex","prompt":"$(touch nope) `hello`\nnext","files":["src"]}"#,
            "--request-id",
            "retry-1",
        ])
        .unwrap();
        assert_eq!(id, "retry-1");
        assert_eq!(input["prompt"], "$(touch nope) `hello`\nnext");
        assert!(call(&["delegate", "--json", "[]"]).is_err());
        assert!(call(&["delegate", "--json", "{}", "--json", "{}"]).is_err());
        assert!(call(&["unknown"]).is_err());
    }
    #[test]
    fn explains_help_and_malformed_invocations() {
        assert!(matches!(parse_args(&args(&[])), Ok(Parsed::Help)));
        assert!(matches!(parse_args(&args(&["--help"])), Ok(Parsed::Help)));
        assert!(matches!(
            parse_args(&args(&["delegate", "--help"])),
            Ok(Parsed::Help)
        ));
        assert!(call(&["get", r#"{"taskId":"x"}"#])
            .unwrap_err()
            .contains("--json"));
        assert!(call(&["get", "--json"]).unwrap_err().contains("--help"));
        assert!(call(&["get", "--taskId", "x"])
            .unwrap_err()
            .contains("Unknown option"));
        assert!(call(&["get", "--json", "{taskId}"])
            .unwrap_err()
            .contains("Invalid JSON"));
    }
    #[test]
    fn help_names_every_action_and_the_real_executable() {
        let text = help();
        for action in ACTIONS {
            assert!(text.contains(action), "help omits {action}");
        }
        assert!(!text.contains("{exe}"));
        assert!(text.contains("--request-id"));
    }
    #[test]
    fn quotes_the_control_path_only_when_the_shell_needs_it() {
        assert_eq!(
            quoted("/Applications/VibeGrid.app/Contents/MacOS/vibegrid"),
            "/Applications/VibeGrid.app/Contents/MacOS/vibegrid"
        );
        assert_eq!(quoted("/Users/a b/VibeGrid"), "'/Users/a b/VibeGrid'");
        assert_eq!(quoted("C:\\Tools\\vibegrid.exe"), "C:\\Tools\\vibegrid.exe");
        assert_eq!(
            quoted("C:\\Program Files\\VibeGrid\\vibegrid.exe"),
            "\"C:\\Program Files\\VibeGrid\\vibegrid.exe\""
        );
        assert_eq!(quoted("/Users/a\\b/VibeGrid"), "'/Users/a\\b/VibeGrid'");
        assert_eq!(quoted("/Users/it's/VibeGrid"), r"'/Users/it'\''s/VibeGrid'");
    }
    #[test]
    fn app_mode_exposes_only_app_actions_and_safe_request_ids() {
        assert!(matches!(
            parse_args_for(&args(&["notes.list"]), true),
            Ok(Parsed::Call(_))
        ));
        for action in [
            "sessions.read",
            "sessions.send",
            "sessions.draft",
            "sessions.stop",
            "sessions.archive",
            "sessions.delete",
        ] {
            assert!(matches!(
                parse_args_for(&args(&[action, "--json", r#"{"sessionId":"other"}"#]), true),
                Ok(Parsed::Call(_))
            ));
            assert!(app_help().contains(action));
            assert!(parse_args_for(&args(&[action]), false).is_err());
        }
        assert!(app_help().contains("draft:true"));
        assert!(app_help().contains("inherit this"));
        assert!(parse_args_for(&args(&["delegate"]), true).is_err());
        assert!(
            parse_args_for(&args(&["sessions.start", "--request-id", "bad/id"]), true).is_err()
        );
        assert!(app_help().contains("notes.read"));
        assert!(app_help().contains("notes.write"));
        for action in [
            "worktrees.list",
            "worktrees.create",
            "artifacts.list",
            "artifacts.read",
            "artifacts.write",
        ] {
            assert!(matches!(
                parse_args_for(&args(&[action]), true),
                Ok(Parsed::Call(_))
            ));
            assert!(app_help().contains(action));
        }
        assert!(app_help().contains(r#""kind":"document""#));
        assert!(app_help().contains("Artifacts are separate from Notes"));
    }

    #[test]
    fn inactive_app_turn_does_not_suggest_retries() {
        let denied = with_retry_hint(json!({"ok":false,"retryable":false}), "id-1");
        assert!(denied.get("retryWith").is_none());
        assert!(denied.get("requestId").is_none());
        let uncertain = with_retry_hint(json!({"ok":false,"error":"timeout"}), "id-1");
        assert_eq!(uncertain["retryWith"], "--request-id id-1");
        for value in [
            json!({"ok":false,"error":"bad input","code":"validation","exitCode":2}),
            json!({"ok":false,"error":"revoked","code":"unauthorized","exitCode":4}),
            json!({"ok":false,"error":"forbidden","exitCode":4}),
        ] {
            let response = with_retry_hint(value, "id-1");
            assert!(response.get("retryWith").is_none(), "{response}");
            assert!(response.get("requestId").is_none(), "{response}");
        }
        let forbidden = with_retry_hint(
            json!({"ok":false,"error":"not allowed","code":"forbidden","exitCode":4}),
            "id-1",
        );
        assert!(forbidden.get("retryWith").is_none());
        assert_eq!(
            code_for_response(EXIT_AUTH, "Action is not allowed"),
            CODE_FORBIDDEN
        );
        assert_eq!(
            code_for_response(EXIT_AUTH, "Connection revoked or unauthorized"),
            CODE_UNAUTHORIZED
        );
        assert_eq!(
            code_for_response(EXIT_USAGE, "Invalid input"),
            CODE_VALIDATION
        );
        let mut out = Vec::new();
        let failure = Failure::sent(CODE_VALIDATION, "Invalid input");
        write_failure(&mut out, &failure, "id-2");
        let response: Value = serde_json::from_slice(&out).unwrap();
        assert!(response.get("retryWith").is_none(), "{response}");
        assert!(response.get("requestId").is_none(), "{response}");
    }

    #[test]
    fn app_mode_accepts_chat_cards_and_documents_every_type() {
        for input in [
            r#"{"type":"pr","repo":"owner/repo","number":123}"#,
            r#"{"type":"session","sessionId":"other"}"#,
            r#"{"type":"choices","options":["Review","Ship"]}"#,
            r#"{"type":"habit","name":"Check CI","instructions":"Check CI","schedule":{"kind":"daily","time":"09:00"}}"#,
        ] {
            assert!(matches!(
                parse_args_for(&args(&["chat.card", "--json", input]), true),
                Ok(Parsed::Call(call))
                    if call.action == "chat.card"
                        && call.input == serde_json::from_str::<Value>(input).unwrap()
            ));
        }
        assert!(parse_args_for(&args(&["chat.card"]), false).is_err());
        let help = app_help();
        assert!(help.contains("chat.card"));
        for kind in ["pr", "session", "choices", "habit"] {
            assert!(help.contains(&format!(r#""type":"{kind}""#)));
        }
    }

    #[test]
    fn app_mode_exposes_soul_actions_and_documents_requested_updates() {
        for (action, input) in [
            ("soul.read", r#"{}"#),
            (
                "soul.update",
                r##"{"text":"# Soul\n","expectedHash":"old-hash"}"##,
            ),
        ] {
            assert!(matches!(
                parse_args_for(&args(&[action, "--json", input]), true),
                Ok(Parsed::Call(call))
                    if call.action == action
                        && call.input == serde_json::from_str::<Value>(input).unwrap()
            ));
            assert!(parse_args_for(&args(&[action]), false).is_err());
            assert!(app_help().contains(action));
        }
        assert!(app_help().contains("only when the user asks"));
        assert!(app_help().contains("expectedHash"));
        assert!(app_help().contains("Habit runs and other sessions cannot change"));
    }

    #[test]
    fn app_mode_enumerates_goal_todo_automation_and_background_actions() {
        for (action, input) in [
            ("goals.read", r#"{}"#),
            ("goals.signal", r#"{"outcome":"achieved"}"#),
            ("todos.list", r#"{}"#),
            ("todos.create", r#"{"title":"Ship the change"}"#),
            ("todos.update", r#"{"id":"todo-1","completed":true}"#),
            ("automations.list", r#"{}"#),
            ("automations.run", r#"{"id":"automation-1"}"#),
            (
                "automations.enable",
                r#"{"id":"automation-1","enabled":false}"#,
            ),
            ("background.list", r#"{}"#),
            ("background.stop", r#"{"taskId":"background-session-task"}"#),
        ] {
            assert!(matches!(
                parse_args_for(&args(&[action, "--json", input]), true),
                Ok(Parsed::Call(call))
                    if call.action == action
                        && call.input == serde_json::from_str::<Value>(input).unwrap()
            ));
            assert!(parse_args_for(&args(&[action]), false).is_err());
            assert!(app_help().contains(action), "app help omits {action}");
        }
        let help = app_help();
        for required in [
            "achieved",
            "blocked",
            "dueDate",
            "priority",
            "manual",
            "taskId",
            "Reuse --request-id on retries",
        ] {
            assert!(help.contains(required), "app help omits {required}");
        }
    }

    #[test]
    fn every_app_action_is_documented_and_rejected_by_control_mode() {
        assert_eq!(APP_ACTIONS.len(), 50);
        let help = app_help();
        for action in APP_ACTIONS {
            assert!(help.contains(action), "app help omits {action}");
            assert!(matches!(
                parse_args_for(&args(&[action]), true),
                Ok(Parsed::Call(call)) if call.action == action
            ));
            assert!(
                parse_args_for(&args(&[action]), false).is_err(),
                "control mode accepted app action {action}"
            );
        }
    }

    #[test]
    fn teammate_app_actions_parse_in_app_mode_and_scoped_allowlist_is_exact() {
        assert_eq!(TEAMMATE_APP_ACTIONS.len(), 8);
        for action in TEAMMATE_APP_ACTIONS {
            assert!(is_teammate_app_action(action));
            assert!(is_teammate_scoped_action_allowed(action));
            assert!(matches!(
                parse_args_for(&args(&[action, "--json", "{}"]), true),
                Ok(Parsed::Call(call)) if call.action == action
            ));
            assert!(parse_args_for(&args(&[action, "--json", "{}"]), false).is_err());
        }
        for allowed in [
            "memory.read",
            "memory.search",
            "memory.add",
            "sessions.list",
            "sessions.read",
            "sessions.send",
        ] {
            assert!(is_teammate_scoped_action_allowed(allowed));
            assert!(!is_teammate_app_action(allowed));
        }
        for denied in [
            "memory.replace",
            "memory.remove",
            "sessions.start",
            "sessions.stop",
            "sessions.delete",
            "habits.add",
            "soul.update",
            "chat.card",
            "todos.create",
        ] {
            assert!(
                !is_teammate_scoped_action_allowed(denied),
                "{denied} must not be in teammate-scoped allowlist"
            );
        }
    }

    #[test]
    fn parses_headless_follow_timeout_and_connection_flags() {
        let wait = match parse_args(&args(&[
            "wait",
            "--headless",
            "--follow",
            "--timeout=7",
            "--endpoint",
            "localhost:9000",
            "--token=tok",
            "--json={\"timeoutSeconds\":3}",
            "--request-id",
            "ci-1",
        ]))
        .unwrap()
        {
            Parsed::Call(call) => call,
            Parsed::Help => panic!("expected call"),
        };
        assert_eq!(wait.action, "wait");
        assert!(wait.headless);
        assert!(wait.follow);
        assert_eq!(wait.timeout, Some(7));
        assert_eq!(wait.endpoint.as_deref(), Some("localhost:9000"));
        assert_eq!(wait.token.as_deref(), Some("tok"));
        assert_eq!(wait.input["timeoutSeconds"], 3);
        assert_eq!(wait.request_id, "ci-1");

        let list = call(&[
            "list",
            "--headless",
            "--endpoint",
            "127.0.0.1:9000",
            "--token",
            "secret",
            "--timeout",
            "12",
        ])
        .unwrap();
        assert_eq!(list.0, "list");

        assert!(call(&["list", "--follow"])
            .unwrap_err()
            .contains("--follow"));
        assert!(call(&["wait", "--follow=1"])
            .unwrap_err()
            .contains("--follow takes no value"));
        assert!(call(&["wait", "--headless=1"])
            .unwrap_err()
            .contains("--headless takes no value"));
        for bad in ["0", "abc", "86401", "-1"] {
            let error = call(&["wait", "--timeout", bad]).unwrap_err();
            assert!(error.contains("Invalid --timeout"), "{bad}: {error}");
        }
        assert!(call(&["wait", "--timeout"]).unwrap_err().contains("--help"));
        assert!(call(&["wait", "--endpoint", " "])
            .unwrap_err()
            .contains("Invalid --endpoint"));
        assert!(call(&["wait", "--token", ""])
            .unwrap_err()
            .contains("Invalid --token"));
        assert!(call(&["wait", "--unknown-flag", "x"])
            .unwrap_err()
            .contains("Unknown option"));
        assert!(parse_args_for(&args(&["notes.list", "--headless"]), true)
            .unwrap_err()
            .contains("--headless"));
        assert!(parse_args_for(&args(&["notes.list", "--follow"]), true)
            .unwrap_err()
            .contains("--follow"));
        assert!(matches!(
            parse_args_for(
                &args(&[
                    "notes.list",
                    "--endpoint",
                    "127.0.0.1:9",
                    "--token",
                    "t",
                    "--timeout",
                    "5",
                ]),
                true
            ),
            Ok(Parsed::Call(call))
                if call.endpoint.as_deref() == Some("127.0.0.1:9")
                    && call.token.as_deref() == Some("t")
                    && call.timeout == Some(5)
        ));
    }

    #[test]
    fn validates_action_schemas_and_rejects_unknown_fields() {
        let valid = [
            ("list", "{}"),
            (
                "delegate",
                r#"{"title":"Fix","harness":"codex","prompt":"Do it","files":["src","."],"dependsOn":[]}"#,
            ),
            ("get", r#"{"taskId":"task-1"}"#),
            ("wait", r#"{"timeoutSeconds":20}"#),
            (
                "respond",
                r#"{"taskId":"task-1","requestId":7,"decision":"allow"}"#,
            ),
            (
                "answer",
                r#"{"taskId":"task-1","requestId":7,"answers":{"q1":["a"]}}"#,
            ),
            ("answer", r#"{"taskId":"task-1","requestId":7,"skip":true}"#),
            ("steer", r#"{"taskId":"task-1","text":"Focus"}"#),
            ("message", r#"{"taskId":"task-1","text":"Fix tests"}"#),
            (
                "retry",
                r#"{"taskId":"task-1","text":"Retry","files":["src"]}"#,
            ),
            ("cancel", r#"{"taskId":"task-1"}"#),
            (
                "review",
                r#"{"taskId":"task-1","evidence":"npm test passed"}"#,
            ),
            (
                "message",
                r#"{"taskId":"task-1","text":"Go on","dependsOn":[]}"#,
            ),
            (
                "delegate",
                r#"{"title":"T","harness":"codex","prompt":"P","files":["src"],"acceptance":["tests pass"]}"#,
            ),
            ("review", r#"{"taskId":"task-1"}"#),
            ("finish", "{}"),
        ];
        for (action, input) in valid {
            assert!(
                call(&[action, "--json", input]).is_ok(),
                "{action} rejected valid input: {input}"
            );
        }
        let unknown_list = call(&["list", "--json", r#"{"taskId":"x"}"#]).unwrap_err();
        assert!(
            unknown_list.contains("Unknown list field: taskId"),
            "{unknown_list}"
        );
        assert!(
            unknown_list.contains("list takes no input"),
            "{unknown_list}"
        );
        let unknown_get = call(&["get", "--json", r#"{"taskId":"x","extra":1}"#]).unwrap_err();
        assert!(
            unknown_get.contains("Unknown get field: extra"),
            "{unknown_get}"
        );
        assert!(unknown_get.contains("get accepts: taskId"), "{unknown_get}");

        for input in [
            r#"{"harness":"codex","prompt":"Do","files":["src"]}"#,
            r#"{"title":"Fix","prompt":"Do","files":["src"]}"#,
            r#"{"title":"Fix","harness":"codex","files":["src"]}"#,
            r#"{"title":"Fix","harness":"codex","prompt":"Do"}"#,
            r#"{"title":"Fix","harness":"codex","prompt":"Do","files":[]}"#,
            r#"{"title":"Fix","harness":"codex","prompt":"Do","files":["../escape"]}"#,
            r#"{"title":"Fix","harness":"codex","prompt":"Do","files":["/abs"]}"#,
            r#"{"title":"Fix","harness":"codex","prompt":"Do","files":["C:\\abs"]}"#,
            r#"{"title":"Fix","harness":"codex","prompt":"Do","files":["//server/share"]}"#,
            r#"{"title":"Fix","harness":"codex","prompt":"Do","files":["src"],"dependsOn":"task-1"}"#,
            r#"{"title":"","harness":"codex","prompt":"Do","files":["src"]}"#,
            r#"{"title":"Fix","harness":"codex","prompt":"Do","files":["src"],"model":""}"#,
            r#"{"title":"Fix","harness":"codex","prompt":"Do","files":["src"],"extra":1}"#,
        ] {
            let error = call(&["delegate", "--json", input]).unwrap_err();
            assert!(
                error.contains("Invalid") || error.contains("Unknown delegate field"),
                "{input}: {error}"
            );
        }
        for bad in ["26", "-1", "\"20\"", "null", "1.5"] {
            let input = format!(r#"{{"timeoutSeconds":{bad}}}"#);
            assert!(
                call(&["wait", "--json", &input]).is_err(),
                "wait accepted {bad}"
            );
        }
        assert!(call(&["get", "--json", "{}"]).is_err());
        assert!(call(&["get", "--json", r#"{"taskId":"  "}"#]).is_err());
        assert!(call(&[
            "respond",
            "--json",
            r#"{"taskId":"t","requestId":7,"decision":"maybe"}"#
        ])
        .is_err());
        assert!(call(&[
            "respond",
            "--json",
            r#"{"taskId":"t","requestId":-1,"decision":"allow"}"#
        ])
        .is_err());
        assert!(call(&[
            "respond",
            "--json",
            r#"{"taskId":"t","requestId":1.5,"decision":"allow"}"#
        ])
        .is_err());
        assert!(call(&["answer", "--json", r#"{"taskId":"t","requestId":7}"#]).is_err());
        assert!(call(&[
            "answer",
            "--json",
            r#"{"taskId":"t","requestId":7,"skip":false}"#
        ])
        .is_err());
        assert!(call(&[
            "answer",
            "--json",
            r#"{"taskId":"t","requestId":7,"answers":{}}"#
        ])
        .is_err());
        assert!(call(&[
            "answer",
            "--json",
            r#"{"taskId":"t","requestId":7,"answers":{"q":[]}}"#
        ])
        .is_err());
        assert!(call(&[
            "answer",
            "--json",
            r#"{"taskId":"t","requestId":7,"answers":{"q":[""]}}"#
        ])
        .is_err());
        assert!(call(&[
            "answer",
            "--json",
            r#"{"taskId":"t","requestId":7,"answers":{"q":"a"}}"#
        ])
        .is_err());
        assert!(call(&["retry", "--json", r#"{"taskId":"t","text":"Retry"}"#]).is_err());
        assert!(call(&["steer", "--json", r#"{"taskId":"t"}"#]).is_err());
        assert!(call(&["message", "--json", r#"{"taskId":"t","text":" "}"#]).is_err());
        assert!(call(&["unknown", "--json", "{}"]).is_err());
    }

    #[test]
    fn maps_exit_codes_and_loopback_endpoints() {
        assert_eq!(EXIT_OK, 0);
        assert_eq!(EXIT_USAGE, 2);
        assert_eq!(EXIT_TIMEOUT, 3);
        assert_eq!(EXIT_AUTH, 4);
        assert_eq!(EXIT_REMOTE, 5);
        assert_eq!(EXIT_NOT_FOUND, 6);
        assert_eq!(exit_code_for_code(CODE_VALIDATION), EXIT_USAGE);
        assert_eq!(exit_code_for_code(CODE_TIMEOUT), EXIT_TIMEOUT);
        assert_eq!(exit_code_for_code(CODE_UNAUTHORIZED), EXIT_AUTH);
        assert_eq!(exit_code_for_code(CODE_FORBIDDEN), EXIT_AUTH);
        assert_eq!(exit_code_for_code(CODE_NOT_FOUND), EXIT_NOT_FOUND);
        assert_eq!(exit_code_for_code(CODE_RUN_ERROR), EXIT_REMOTE);

        assert_eq!(
            response_exit_code(&json!({"ok": true, "result": {}})),
            EXIT_OK
        );
        assert_eq!(
            response_exit_code(&json!({"ok": false, "exitCode": 6})),
            EXIT_NOT_FOUND
        );
        assert_eq!(
            response_exit_code(&json!({"ok": false, "code": "forbidden"})),
            EXIT_AUTH
        );
        assert_eq!(
            response_exit_code(
                &json!({"ok": false, "error": "No orchestration run was found for this lead"})
            ),
            EXIT_NOT_FOUND
        );
        assert_eq!(
            response_exit_code(&json!({"ok": false, "error": "Task does not belong to this run."})),
            EXIT_NOT_FOUND
        );
        assert_eq!(
            response_exit_code(
                &json!({"ok": false, "error": "Control request timed out. Retry with the same request ID."})
            ),
            EXIT_TIMEOUT
        );
        assert_eq!(
            response_exit_code(
                &json!({"ok": false, "error": "Connection revoked or unauthorized"})
            ),
            EXIT_AUTH
        );
        assert_eq!(
            response_exit_code(
                &json!({"ok": false, "error": "Invalid taskId: provide a non-empty string"})
            ),
            EXIT_USAGE
        );
        assert_eq!(
            response_exit_code(&json!({"ok": false, "error": "The worker crashed unexpectedly"})),
            EXIT_REMOTE
        );

        assert_eq!(
            parse_loopback_endpoint("127.0.0.1:49321")
                .unwrap()
                .to_string(),
            "127.0.0.1:49321"
        );
        assert_eq!(
            parse_loopback_endpoint("[::1]:49321").unwrap().to_string(),
            "[::1]:49321"
        );
        assert_eq!(
            parse_loopback_endpoint("localhost:49321")
                .unwrap()
                .to_string(),
            "127.0.0.1:49321"
        );
        for non_loopback in ["192.168.1.5:49321", "10.0.0.1:80", "0.0.0.0:9", "[::]:9"] {
            assert!(
                matches!(
                    parse_loopback_endpoint(non_loopback),
                    Err(EndpointError::NotLoopback)
                ),
                "{non_loopback} should be rejected as non-loopback"
            );
        }
        for malformed in [
            "",
            "nope",
            "http://127.0.0.1:49321",
            "https://127.0.0.1:49321",
            "127.0.0.1:0",
            "localhost:0",
        ] {
            assert!(
                matches!(
                    parse_loopback_endpoint(malformed),
                    Err(EndpointError::Malformed(_))
                ),
                "{malformed} should be malformed"
            );
        }
    }

    #[test]
    fn help_documents_exit_codes_flags_and_ci_example() {
        let text = help();
        for required in [
            "--follow",
            "--timeout",
            "--endpoint",
            "--token",
            "--headless",
            "Exit codes:",
            "0  success",
            "2  usage or input validation error",
            "3  timeout",
            "4  authentication or permission denied",
            "5  remote or run error",
            "6  not found",
            "CI example:",
            "VIBEGRID_HEADLESS_ENDPOINT",
            "control_headless_create",
            "orchestration actions only",
            "--follow",
            "one JSON line per wait",
        ] {
            assert!(text.contains(required), "control help omits {required}");
        }
        assert!(app_help().contains("Exit codes:"));
        assert!(app_help().contains("6 not found"));
    }

    #[test]
    fn loopback_cli_lifecycle_and_error_paths() {
        use crate::control::test_support;
        use std::sync::{Arc, Mutex};

        let base =
            std::env::temp_dir().join(format!("vibegrid-cli-headless-{}", uuid::Uuid::new_v4()));
        let root = base.join("repo");
        std::fs::create_dir_all(&root).unwrap();
        let inner = test_support::new_inner();
        let info = test_support::create_headless(
            &inner,
            Some("run-cli"),
            &root.to_string_lossy(),
            None,
            Duration::from_secs(60),
        )
        .unwrap();
        let token = info.token.clone();
        let readonly = test_support::create_headless(
            &inner,
            Some("run-readonly"),
            &root.to_string_lossy(),
            Some(vec!["list"]),
            Duration::from_secs(60),
        )
        .unwrap();

        #[derive(Default)]
        struct MockState {
            wait_calls: usize,
            finished: bool,
            events: Vec<(String, String, Option<String>, String)>,
        }
        let state = Arc::new(Mutex::new(MockState::default()));
        let state_for_host = state.clone();
        let host = test_support::spawn(
            inner.clone(),
            Duration::from_secs(2),
            move |routed, inner| {
                let action = routed.event.action.clone();
                let response = {
                    let mut mock = state_for_host.lock().unwrap();
                    mock.events.push((
                        routed.event.namespace.clone(),
                        routed.event.session_id.clone(),
                        routed.window.clone(),
                        action.clone(),
                    ));
                    match action.as_str() {
                        "list" => {
                            json!({"ok": true, "result": {"run": {"status": if mock.finished {"finished"} else {"active"}}, "harnesses": []}})
                        }
                        "delegate" => {
                            json!({"ok": true, "result": {"taskId": "task-1", "status": "queued"}})
                        }
                        "get" if routed.event.input["taskId"] == "missing" => {
                            json!({"ok": false, "error": "No orchestration run was found for this lead"})
                        }
                        "get" => {
                            json!({"ok": true, "result": {"taskId": routed.event.input["taskId"], "status": "completed"}})
                        }
                        "wait" => {
                            mock.wait_calls += 1;
                            if mock.wait_calls >= 2 {
                                mock.finished = true;
                            }
                            json!({"ok": true, "result": {"status": if mock.finished {"finished"} else {"active"}}})
                        }
                        "finish" => json!({"ok": true, "result": {"finished": true}}),
                        other => json!({"ok": true, "result": {"action": other}}),
                    }
                };
                inner.lock().unwrap().reply(&routed.event.id, response);
            },
        );

        let env_values = std::collections::HashMap::from([
            (
                "VIBEGRID_HEADLESS_ENDPOINT".to_string(),
                host.endpoint.clone(),
            ),
            ("VIBEGRID_HEADLESS_TOKEN".to_string(), token.clone()),
        ]);
        let env = |key: &str| env_values.get(key).cloned();
        let run = |args: &[&str]| -> (i32, String, Value) {
            let mut out = Vec::new();
            let code = run_with(
                &args.iter().map(|s| s.to_string()).collect::<Vec<_>>(),
                false,
                &env,
                &mut out,
            );
            let text = String::from_utf8(out).unwrap();
            let last = text
                .lines()
                .last()
                .and_then(|line| serde_json::from_str(line).ok())
                .unwrap_or(Value::Null);
            (code, text, last)
        };

        let (code, text, value) = run(&["list", "--headless", "--json", "{}"]);
        assert_eq!(code, 0, "{text}");
        assert_eq!(value["ok"], true);
        assert_eq!(value["result"]["run"]["status"], "active");
        {
            let mock = state.lock().unwrap();
            let recorded = &mock.events[0];
            assert_eq!(recorded.0, "control");
            assert_eq!(recorded.1, "run-cli");
            assert_eq!(recorded.2.as_deref(), Some("main"));
            assert_eq!(recorded.3, "list");
        }
        let delegate_input =
            r#"{"title":"Fix tests","harness":"codex","prompt":"Run the suite","files":["src"]}"#;
        let (code, text, value) = run(&[
            "delegate",
            "--headless",
            "--request-id",
            "ci-1",
            "--json",
            delegate_input,
        ]);
        assert_eq!(code, 0, "{text}");
        assert_eq!(value["result"]["taskId"], "task-1");
        for (action, input) in [
            ("get", r#"{"taskId":"task-1"}"#),
            (
                "respond",
                r#"{"taskId":"task-1","requestId":7,"decision":"allow"}"#,
            ),
            ("answer", r#"{"taskId":"task-1","requestId":8,"skip":true}"#),
            ("steer", r#"{"taskId":"task-1","text":"Stay focused"}"#),
            (
                "message",
                r#"{"taskId":"task-1","text":"Fix the failing test"}"#,
            ),
            (
                "retry",
                r#"{"taskId":"task-1","text":"Retry with the right files","files":["src"]}"#,
            ),
            ("cancel", r#"{"taskId":"task-1"}"#),
            ("review", r#"{"taskId":"task-1"}"#),
        ] {
            let (code, text, value) = run(&[action, "--headless", "--json", input]);
            assert_eq!(code, 0, "{action}: {text}");
            assert_eq!(value["ok"], true, "{action}: {text}");
        }

        let (code, text, _) = run(&[
            "wait",
            "--headless",
            "--follow",
            "--timeout",
            "5",
            "--json",
            r#"{"timeoutSeconds":0}"#,
        ]);
        assert_eq!(code, 0, "{text}");
        let lines: Vec<&str> = text.lines().collect();
        assert_eq!(lines.len(), 2, "{text}");
        let first: Value = serde_json::from_str(lines[0]).unwrap();
        let second: Value = serde_json::from_str(lines[1]).unwrap();
        assert_eq!(first["result"]["status"], "active");
        assert_eq!(second["result"]["status"], "finished");

        let (code, text, value) = run(&["finish", "--headless", "--json", "{}"]);
        assert_eq!(code, 0, "{text}");
        assert_eq!(value["result"]["finished"], true);
        assert_eq!(test_support::counts(&inner), (1, 0, 0, 0, 0));
        let (code, text, value) = run(&["list", "--headless", "--json", "{}"]);
        assert_eq!(code, 4, "{text}");
        assert_eq!(value["code"], "unauthorized");

        let (code, text, _) = run(&[
            "list",
            "--endpoint",
            &host.endpoint,
            "--token",
            &token,
            "--json",
            "{}",
        ]);
        assert_eq!(code, 4, "{text}");
        let (code, text, value) = run(&[
            "list",
            "--headless",
            "--endpoint",
            &host.endpoint,
            "--token",
            &readonly.token,
            "--json",
            "{}",
        ]);
        assert_eq!(code, 0, "{text}");
        assert_eq!(value["ok"], true);
        let (code, text, value) = run(&[
            "list",
            "--endpoint",
            &host.endpoint,
            "--token",
            &readonly.token,
            "--json",
            "{}",
        ]);
        assert_eq!(code, 0, "{text}");
        assert_eq!(value["ok"], true);

        let (code, text, value) = run(&[
            "list",
            "--headless",
            "--endpoint",
            &host.endpoint,
            "--token",
            "wrong",
            "--json",
            "{}",
        ]);
        assert_eq!(code, 4, "{text}");
        assert_eq!(value["code"], "unauthorized");
        let no_env = |_key: &str| None;
        let mut out = Vec::new();
        let code = run_with(&args(&["list", "--headless"]), false, &no_env, &mut out);
        assert_eq!(code, 4);
        assert!(String::from_utf8(out)
            .unwrap()
            .contains("headless connection"));
        let mut out = Vec::new();
        let code = run_with(
            &args(&["list", "--endpoint", "127.0.0.1:9"]),
            false,
            &no_env,
            &mut out,
        );
        assert_eq!(code, 4);
        assert!(String::from_utf8(out).unwrap().contains("credential"));

        let (code, text, value) = run(&[
            "list",
            "--endpoint",
            "192.168.1.20:4444",
            "--token",
            "t",
            "--json",
            "{}",
        ]);
        assert_eq!(code, 4, "{text}");
        assert_eq!(value["code"], "forbidden");
        assert!(value["error"].as_str().unwrap().contains("localhost"));
        let (code, text, value) = run(&[
            "list",
            "--endpoint",
            "http://127.0.0.1:4444",
            "--token",
            "t",
            "--json",
            "{}",
        ]);
        assert_eq!(code, 2, "{text}");
        assert_eq!(value["code"], "validation");

        let (code, text, value) = run(&["delegate", "--headless", "--json", "{"]);
        assert_eq!(code, 2, "{text}");
        assert_eq!(value["code"], "validation");
        let (code, text, value) = run(&[
            "delegate",
            "--headless",
            "--json",
            r#"{"title":"Fix","harness":"codex","prompt":"Do","files":["../escape"]}"#,
        ]);
        assert_eq!(code, 2, "{text}");
        assert_eq!(value["code"], "validation");
        assert!(value["error"]
            .as_str()
            .unwrap()
            .contains("Invalid file scope"));

        let errors_grant = test_support::create_headless(
            &inner,
            Some("run-errors"),
            &root.to_string_lossy(),
            None,
            Duration::from_secs(60),
        )
        .unwrap();
        let (code, text, value) = run(&[
            "get",
            "--endpoint",
            &host.endpoint,
            "--token",
            &errors_grant.token,
            "--json",
            r#"{"taskId":"missing"}"#,
        ]);
        assert_eq!(code, 6, "{text}");
        assert_eq!(value["code"], "not_found");
        assert_eq!(value["exitCode"], 6);

        let (code, text, value) = run(&[
            "delegate",
            "--headless",
            "--endpoint",
            &host.endpoint,
            "--token",
            &readonly.token,
            "--json",
            delegate_input,
        ]);
        assert_eq!(code, 4, "{text}");
        assert_eq!(value["code"], "forbidden");
        assert!(value["error"].as_str().unwrap().contains("not allowed"));

        let unused = {
            let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
            listener.local_addr().unwrap().to_string()
        };
        let (code, text, value) = run(&[
            "list",
            "--endpoint",
            &unused,
            "--token",
            "t",
            "--json",
            "{}",
        ]);
        assert_eq!(code, 5, "{text}");
        assert_eq!(value["code"], "run_error");

        let slow = test_support::create_headless(
            &inner,
            Some("run-slow"),
            &root.to_string_lossy(),
            None,
            Duration::from_secs(60),
        )
        .unwrap();
        let silent_host = test_support::spawn(
            inner.clone(),
            Duration::from_millis(1500),
            move |_routed, _state| {},
        );
        let started = Instant::now();
        let mut out = Vec::new();
        let code = run_with(
            &args(&[
                "wait",
                "--endpoint",
                &silent_host.endpoint,
                "--token",
                &slow.token,
                "--timeout",
                "1",
                "--request-id",
                "slow-1",
                "--json",
                r#"{"timeoutSeconds":0}"#,
            ]),
            false,
            &no_env,
            &mut out,
        );
        assert_eq!(code, 3);
        assert!(started.elapsed() < Duration::from_millis(1400));
        let text = String::from_utf8(out).unwrap();
        let value: Value = serde_json::from_str(text.trim()).unwrap();
        assert_eq!(value["code"], "timeout");
        assert_eq!(value["exitCode"], 3);
        assert_eq!(value["requestId"], "slow-1");
        assert_eq!(value["retryWith"], "--request-id slow-1");

        let active_host = test_support::spawn(
            inner.clone(),
            Duration::from_secs(2),
            move |routed, inner| {
                inner.lock().unwrap().reply(
                    &routed.event.id,
                    json!({"ok": true, "result": {"status": "active"}}),
                );
            },
        );
        let mut out = Vec::new();
        let code = run_with(
            &args(&[
                "wait",
                "--follow",
                "--endpoint",
                &active_host.endpoint,
                "--token",
                &slow.token,
                "--timeout",
                "1",
                "--json",
                r#"{"timeoutSeconds":0}"#,
            ]),
            false,
            &no_env,
            &mut out,
        );
        assert_eq!(code, 3);
        let text = String::from_utf8(out).unwrap();
        let last = text.lines().last().unwrap();
        let value: Value = serde_json::from_str(last).unwrap();
        assert_eq!(value["code"], "timeout");
        assert!(text.lines().count() >= 2);

        std::fs::remove_dir_all(&base).unwrap();
    }
}
