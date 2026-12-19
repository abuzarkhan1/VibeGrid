import { execFile } from "node:child_process";
import { join } from "node:path";
import aclScript from "./windows-acl.ps1?raw";

export const psQuote = (value: string) => `'${value.replaceAll("'", "''")}'`;
export const powershellArgs = (script: string) => [
  "-NoLogo",
  "-NoProfile",
  "-NonInteractive",
  "-EncodedCommand",
  Buffer.from(script, "utf16le").toString("base64"),
];
export const powershell = () =>
  join(
    process.env.SystemRoot ?? "C:\\Windows",
    "System32",
    "WindowsPowerShell",
    "v1.0",
    "powershell.exe",
  );

// EXTERNAL(Windows PowerShell): Windows PowerShell 5.1 fails to load compatible system modules
// if it inherits PowerShell 7's PSModulePath from Node, so it must rebuild its own module
// paths.
export const powershellEnvironment = (
  env: NodeJS.ProcessEnv = process.env,
): NodeJS.ProcessEnv =>
  Object.fromEntries(
    Object.entries(env).filter(([key]) => key.toUpperCase() !== "PSMODULEPATH"),
  );

// EXTERNAL(Windows PowerShell): Windows PowerShell writes progress records to redirected stderr
// as CLIXML, and output starting with that marker causes a parent PowerShell process to try
// parsing it as XML.
export function powershellErrorText(stderr: string): string {
  return stderr
    .replace(/#< CLIXML\r?\n?/g, "")
    .replace(/<Objs [\s\S]*?<\/Objs>/g, "")
    .trim();
}

export async function runPowerShell(script: string): Promise<string> {
  // EXTERNAL(Windows): Windows CreateProcess enforces a command-line length limit that long
  // PATH or profile paths can exceed, requiring script contents to be passed over stdin.
  return new Promise((resolve, reject) => {
    const child = execFile(
      powershell(),
      powershellArgs(
        "$ErrorActionPreference = 'Stop'; [Console]::InputEncoding = [Text.UTF8Encoding]::new($false); [Console]::OutputEncoding = [Text.UTF8Encoding]::new($false); try { & ([ScriptBlock]::Create([Console]::In.ReadToEnd())) } catch { [Console]::Error.WriteLine($_.Exception.Message); exit 1 }",
      ),
      {
        env: powershellEnvironment(),
        windowsHide: true,
        timeout: 30_000,
        maxBuffer: 128 * 1024,
      },
      (error, stdout, stderr) => {
        if (error) reject(new Error(powershellErrorText(stderr) || error.message));
        else resolve(stdout);
      },
    );
    child.stdin!.on("error", () => {
    });
    child.stdin!.end(script, "utf8");
  });
}

export async function protectWindowsDirectory(
  directory: string,
): Promise<void> {
  await runPowerShell(
    `${aclScript}\nProtect-VibeGridDirectory ${psQuote(directory)}`,
  );
}

export type WindowsServiceOptions = {
  directory: string;
  port: number;
  executable: string;
  entry: string;
};

// EXTERNAL(Windows Task Scheduler): Windows Task Scheduler's S4U logon mode cannot access
// network resources or encrypted files/credentials, so agent tasks require an interactive logon
// token.
export function windowsTaskScript(
  options: WindowsServiceOptions,
  path: string,
): string {
  const runner = `$ErrorActionPreference = 'Continue'\n$env:PATH = ${psQuote(path)}\n& ${psQuote(options.executable)} ${[options.entry, "serve", "--data-dir", options.directory, "--port", String(options.port)].map(psQuote).join(" ")} >> ${psQuote(join(options.directory, "host.log"))} 2>&1\nexit $LASTEXITCODE`;
  const runnerPath = join(options.directory, "service.ps1");
  const launcher = `$ErrorActionPreference = 'Stop'; try { & ([ScriptBlock]::Create([IO.File]::ReadAllText(${psQuote(runnerPath)}))) } catch { [Console]::Error.WriteLine($_.Exception.Message); exit 1 }`;
  const taskArgs = ["-WindowStyle", "Hidden", ...powershellArgs(launcher)].join(
    " ",
  );
  return `
$identity = [Security.Principal.WindowsIdentity]::GetCurrent()
$sid = $identity.User.Value
$name = "VibeGrid Host-$sid"
$task = Get-ScheduledTask -TaskName $name -ErrorAction SilentlyContinue
if ($null -eq $task) {
  [IO.File]::WriteAllText(${psQuote(runnerPath)}, ${psQuote(runner)}, [Text.UTF8Encoding]::new($false))
  $action = New-ScheduledTaskAction -Execute ${psQuote(powershell())} -Argument ${psQuote(taskArgs)}
  $principal = New-ScheduledTaskPrincipal -UserId $sid -LogonType Interactive -RunLevel Limited
  $trigger = New-ScheduledTaskTrigger -AtLogOn -User $sid
  $settings = New-ScheduledTaskSettingsSet -ExecutionTimeLimit ([TimeSpan]::Zero) -MultipleInstances IgnoreNew -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1)
  Register-ScheduledTask -TaskName $name -Action $action -Principal $principal -Trigger $trigger -Settings $settings -Description 'VibeGrid remote agent host for this user' | Out-Null
} else {
  $taskSid = [string] $task.Principal.UserId
  if ($taskSid -notmatch '^S-1-') {
    $taskSid = ([Security.Principal.NTAccount]::new($taskSid)).Translate([Security.Principal.SecurityIdentifier]).Value
  }
  if ($taskSid -ne $sid) { throw 'The existing VibeGrid task belongs to a different user.' }
}
Start-ScheduledTask -TaskName $name
`;
}

export function windowsUninstallScript(): string {
  return `
$sid = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
$name = "VibeGrid Host-$sid"
if ($null -ne (Get-ScheduledTask -TaskName $name -ErrorAction SilentlyContinue)) {
  Unregister-ScheduledTask -TaskName $name -Confirm:$false
}
`;
}
