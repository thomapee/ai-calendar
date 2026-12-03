import type {
  PowerShellOperations,
  ToolDefinition,
} from "@earendil-works/pi-coding-agent";
import path from "node:path";
import { PRIVATE_REFUSAL, type PrivateArea } from "./guard";
import type { Pi } from "./pi";

/** Seconds a command may run when the model gives no timeout, and at most. */
export const DEFAULT_TIMEOUT = 120;
export const MAX_TIMEOUT = 600;

/** The timeout a command runs with: the model's, within limits, else the default. */
export function timeoutOf(seconds: number | undefined): number {
  return seconds !== undefined && seconds > 0
    ? Math.min(seconds, MAX_TIMEOUT)
    : DEFAULT_TIMEOUT;
}

/**
 * Runs before every command of the AI's. Progress bars are off: with its output redirected,
 * Windows PowerShell writes them to stderr as CLIXML, and Invoke-WebRequest crawls drawing them.
 * Text files are read and written as UTF-8 (Windows
 * PowerShell 5.1 would use Big5 or UTF-16, and Chinese text would come out garbled), also when
 * piped to programs. Remove-Item and its aliases (rm, del, rd, …) send files and folders to the
 * Recycle Bin instead of deleting them; other providers (env:, variable:, …) and streams go to the
 * real cmdlet.
 *
 * In an MXC container (`sandbox.ts`) the Recycle Bin is out of reach, so AI日曆 sends the file
 * there on request (`AI_CALENDAR_TRASH`). And Move-Item, Rename-Item and Remove-Item check every
 * folder up from `C:\`, which the container may not read: Move-Item and Rename-Item reach the
 * folders it may write (`AI_CALENDAR_ROOTS`) through drives rooted there instead.
 *
 * Nothing here may use a backtick or a dollar sign before a brace: this is a template.
 */
export const PRELUDE = String.raw`$ProgressPreference = 'SilentlyContinue'
$PSDefaultParameterValues['*:Encoding'] = 'utf8'
$OutputEncoding = [System.Text.UTF8Encoding]::new($false)
function Send-AiCalendarRecycleBin([string] $FullPath) {
  if ($env:AI_CALENDAR_TRASH) {
    $id = [guid]::NewGuid().ToString('N')
    $request = Join-Path $env:AI_CALENDAR_TRASH ($id + '.req')
    [System.IO.File]::WriteAllText($request + '.tmp', $FullPath, [System.Text.UTF8Encoding]::new($false))
    [System.IO.File]::Move($request + '.tmp', $request)
    $answer = Join-Path $env:AI_CALENDAR_TRASH ($id + '.res')
    $deadline = [DateTime]::UtcNow.AddSeconds(60)
    while (-not [System.IO.File]::Exists($answer)) {
      if ([DateTime]::UtcNow -gt $deadline) { return -1 }
      Start-Sleep -Milliseconds 50
    }
    return [int][System.IO.File]::ReadAllText($answer)
  }
  if (-not ('AiCalendar.RecycleBin' -as [type])) {
    Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
namespace AiCalendar {
  public static class RecycleBin {
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    struct FileOp {
      public IntPtr hwnd;
      public uint wFunc;
      public string pFrom;
      public string pTo;
      public ushort fFlags;
      public bool fAnyOperationsAborted;
      public IntPtr hNameMappings;
      public string lpszProgressTitle;
    }
    [DllImport("shell32.dll", CharSet = CharSet.Unicode)]
    static extern int SHFileOperation(ref FileOp op);
    // FO_DELETE with FOF_SILENT, FOF_NOCONFIRMATION, FOF_ALLOWUNDO, FOF_NOCONFIRMMKDIR and
    // FOF_NOERRORUI: to the Recycle Bin, never a dialog.
    public static int Send(string path) {
      FileOp op = new FileOp();
      op.wFunc = 3;
      op.pFrom = path + "\0\0";
      op.fFlags = 0x0654;
      int code = SHFileOperation(ref op);
      return code != 0 ? code : (op.fAnyOperationsAborted ? -1 : 0);
    }
  }
}
'@
  }
  [AiCalendar.RecycleBin]::Send($FullPath)
}
function Remove-Item {
  [CmdletBinding(DefaultParameterSetName = 'Path', SupportsShouldProcess = $true)]
  param(
    [Parameter(ParameterSetName = 'Path', Mandatory = $true, Position = 0, ValueFromPipeline = $true, ValueFromPipelineByPropertyName = $true)]
    [string[]] $Path,
    [Parameter(ParameterSetName = 'LiteralPath', Mandatory = $true, ValueFromPipelineByPropertyName = $true)]
    [Alias('PSPath', 'LP')]
    [string[]] $LiteralPath,
    [string] $Filter,
    [string[]] $Include,
    [string[]] $Exclude,
    [switch] $Recurse,
    [switch] $Force,
    [pscredential] $Credential,
    [string[]] $Stream
  )
  process {
    $literal = $PSCmdlet.ParameterSetName -eq 'LiteralPath'
    $fail = {
      param($message, $target)
      $PSCmdlet.WriteError([System.Management.Automation.ErrorRecord]::new([System.IO.IOException]::new($message), 'RemoveItemFailed', 'WriteError', $target))
    }
    foreach ($p in $(if ($literal) { $LiteralPath } else { $Path })) {
      $provider = $null
      $drive = $null
      try { $null = $PSCmdlet.SessionState.Path.GetUnresolvedProviderPathFromPSPath($p, [ref] $provider, [ref] $drive) } catch { }
      if ($Stream -or ($provider -and $provider.Name -ne 'FileSystem')) {
        $real = @{}
        foreach ($key in $PSBoundParameters.Keys) { $real[$key] = $PSBoundParameters[$key] }
        if ($literal) { $real['LiteralPath'] = $p } else { $real['Path'] = $p }
        Microsoft.PowerShell.Management\Remove-Item @real
        continue
      }
      if ($Filter -or $Include -or $Exclude) {
        & $fail 'Remove-Item takes no -Filter, -Include or -Exclude here: pipe Get-ChildItem with them to Remove-Item.' $p
        continue
      }
      try {
        if ($literal) { $items = @(Get-Item -LiteralPath $p -Force:$Force -ErrorAction Stop) }
        else { $items = @(Get-Item -Path $p -Force:$Force -ErrorAction Stop) }
      } catch { $PSCmdlet.WriteError($_); continue }
      foreach ($item in $items) {
        $full = $item.FullName
        if (-not $Force -and ($item.Attributes -band [System.IO.FileAttributes]::ReadOnly)) {
          & $fail "$full is read-only; use -Force to remove it." $full
          continue
        }
        if ($item.PSIsContainer -and -not $Recurse -and @(Get-ChildItem -LiteralPath $full -Force -ErrorAction SilentlyContinue | Select-Object -First 1).Count) {
          & $fail "$full has children and -Recurse was not specified." $full
          continue
        }
        if (-not $PSCmdlet.ShouldProcess($full, 'Send to the Recycle Bin')) { continue }
        $code = Send-AiCalendarRecycleBin $full
        if ($code -ne 0) { & $fail "Could not remove $full (error $code)." $full }
      }
    }
  }
}
if ($env:AI_CALENDAR_ROOTS) {
  $roots = @($env:AI_CALENDAR_ROOTS.Split(';'))
  for ($i = 0; $i -lt $roots.Count; $i++) {
    $null = New-PSDrive -Name ('AiCalendar' + $i) -PSProvider FileSystem -Root $roots[$i] -Scope Global
  }
  Remove-Variable roots, i
  function ConvertTo-AiCalendarDrive([string] $p) {
    try {
      $full = ($p -replace '^(?:[\w.]+\\)?FileSystem::', '').Replace('/', '\')
      if (-not [System.IO.Path]::IsPathRooted($full)) { $full = Join-Path $PWD.ProviderPath $full }
      $roots = $env:AI_CALENDAR_ROOTS.Split(';')
      for ($i = 0; $i -lt $roots.Count; $i++) {
        $root = $roots[$i].TrimEnd('\')
        if ($full -eq $root -or $full.StartsWith($root + '\', [System.StringComparison]::OrdinalIgnoreCase)) {
          return 'AiCalendar' + $i + ':\' + $full.Substring($root.Length).TrimStart('\')
        }
      }
    } catch { }
    $p
  }
  function Move-Item {
    [CmdletBinding(DefaultParameterSetName = 'Path', SupportsShouldProcess = $true)]
    param(
      [Parameter(ParameterSetName = 'Path', Mandatory = $true, Position = 0, ValueFromPipeline = $true, ValueFromPipelineByPropertyName = $true)]
      [string[]] $Path,
      [Parameter(ParameterSetName = 'LiteralPath', Mandatory = $true, ValueFromPipelineByPropertyName = $true)]
      [Alias('PSPath', 'LP')]
      [string[]] $LiteralPath,
      [Parameter(Position = 1, ValueFromPipelineByPropertyName = $true)]
      [string] $Destination = '.',
      [string] $Filter,
      [string[]] $Include,
      [string[]] $Exclude,
      [switch] $Force,
      [switch] $PassThru,
      [pscredential] $Credential
    )
    process {
      $real = @{}
      foreach ($key in $PSBoundParameters.Keys) { $real[$key] = $PSBoundParameters[$key] }
      if ($Path) { $real['Path'] = @($Path | ForEach-Object { ConvertTo-AiCalendarDrive $_ }) }
      if ($LiteralPath) { $real['LiteralPath'] = @($LiteralPath | ForEach-Object { ConvertTo-AiCalendarDrive $_ }) }
      $real['Destination'] = ConvertTo-AiCalendarDrive $Destination
      Microsoft.PowerShell.Management\Move-Item @real
    }
  }
  function Rename-Item {
    [CmdletBinding(DefaultParameterSetName = 'ByPath', SupportsShouldProcess = $true)]
    param(
      [Parameter(ParameterSetName = 'ByPath', Mandatory = $true, Position = 0, ValueFromPipelineByPropertyName = $true)]
      [string] $Path,
      [Parameter(ParameterSetName = 'ByLiteralPath', Mandatory = $true, ValueFromPipelineByPropertyName = $true)]
      [Alias('PSPath', 'LP')]
      [string] $LiteralPath,
      [Parameter(Mandatory = $true, Position = 1, ValueFromPipelineByPropertyName = $true)]
      [string] $NewName,
      [switch] $Force,
      [switch] $PassThru,
      [pscredential] $Credential
    )
    process {
      $real = @{}
      foreach ($key in $PSBoundParameters.Keys) { $real[$key] = $PSBoundParameters[$key] }
      if ($Path) { $real['Path'] = ConvertTo-AiCalendarDrive $Path }
      if ($LiteralPath) { $real['LiteralPath'] = ConvertTo-AiCalendarDrive $LiteralPath }
      if ([System.IO.Path]::IsPathRooted($NewName)) { $real['NewName'] = ConvertTo-AiCalendarDrive $NewName }
      Microsoft.PowerShell.Management\Rename-Item @real
    }
  }
}`;

const SYSTEM = "這個指令會改 Windows 的系統設定，不能執行";
const INSTALL = "不能安裝或移除軟體";
const HIDDEN = "不能執行編碼過、或從網路下載後直接執行的程式碼";
const UPLOAD = "不能用指令上傳或寄出資料；下載檔案可以";
const DELETE = "刪除請直接用 Remove-Item，檔案會送到資源回收筒";
const RECYCLE_BIN = "不能清空資源回收筒";

type Test = (command: string) => boolean;
const any =
  (...patterns: RegExp[]): Test =>
  (c) =>
    patterns.some((p) => p.test(c));
const both =
  (a: RegExp, b: RegExp): Test =>
  (c) =>
    a.test(c) && b.test(c);

/*
 * Each rule is a check of the command's text, so it stops the AI's mistakes and commands copied
 * from a page, not a determined attempt: a script file or a built-up string gets past any of them.
 * A pattern looks within one statement (`[^\n;|]*`) where an option belongs to a command.
 */
const RULES: [Test, string][] = [
  [any(/\bclear-recyclebin\b/i), RECYCLE_BIN],
  [
    any(/\b(?:powershell|pwsh)(?:\.exe)?\b[^\n;|]*\s-(?:e|ec|en\w*)\s/i),
    HIDDEN,
  ],
  [
    both(
      /\b(?:iex|invoke-expression)\b/i,
      /\b(?:iwr|irm|invoke-webrequest|invoke-restmethod|curl|wget|start-bitstransfer|downloadstring|downloaddata|frombase64string)\b/i,
    ),
    HIDDEN,
  ],
  [
    any(
      /\breg(?:\.exe)?\s+(?:add|delete|import|load|unload|restore|copy)\b/i,
      /\bset-executionpolicy\b/i,
      /\b(?:register|unregister|set|new)-scheduledtask\w*/i,
      /\bschtasks(?:\.exe)?\b[^\n;|]*\/(?:create|delete|change|run|end)\b/i,
      /\\start menu\\programs\\startup|shell:startup/i,
      /\b(?:new|set|remove|stop|start|restart|suspend)-service\b/i,
      /\bsc\.exe\s+(?:create|config|delete|stop|start|failure)\b/i,
      /\b(?:stop|restart)-computer\b/i,
      /\bshutdown(?:\.exe)?\s+[/-]/i,
      /\b(?:format-volume|clear-disk|initialize-disk|(?:new|remove|set|resize)-partition|diskpart|bcdedit|bootrec|vssadmin|wbadmin|mountvol)\b/i,
      /\bformat(?:\.com)?\s+[a-z]:/i,
      /\bcipher(?:\.exe)?\s+\/w/i,
      /\brunas\b/i,
      /\b(?:set|add|remove)-mppreference\b/i,
      /\b(?:new|set|remove|enable|disable)-netfirewall\w*/i,
      /\bnetsh(?:\.exe)?\s+(?:advfirewall|firewall)\b/i,
      /\bnet(?:\.exe)?\s+(?:user|localgroup)\b[^\n;|]*\s\/(?:add|delete|active)/i,
      /\b(?:new|set|remove|enable|disable)-localuser\b/i,
      /\b(?:add|remove)-localgroupmember\b/i,
      /\b(?:takeown|set-acl)\b/i,
      /\bicacls(?:\.exe)?\b[^\n;|]*\s\/(?:grant|deny|setowner|reset|remove|inheritance|setintegritylevel)/i,
    ),
    SYSTEM,
  ],
  [
    // Reading the registry is fine; changing it is not.
    both(
      /\b(?:hk(?:lm|cu|cr|u|cc)\b|hkey_\w+|registry::)/i,
      /\b(?:(?:set|new|remove|rename|clear|copy|move)-item(?:property)?|ni|ri|si|sp|rp|rni|del|rm|erase|rd|rmdir)\b/i,
    ),
    SYSTEM,
  ],
  [
    any(
      /\b(?:winget|choco|scoop)(?:\.exe)?\s+(?:install|upgrade|uninstall|remove)\b/i,
      /\bmsiexec\b/i,
      /\b(?:install|uninstall)-(?:module|package|script)\b/i,
      /\b(?:add|remove)-appxpackage\b/i,
    ),
    INSTALL,
  ],
  [
    any(
      /\b(?:iwr|irm|invoke-webrequest|invoke-restmethod|curl|wget)\b[^\n;|]*\s-(?:method[:\s]+['"]?(?:post|put|patch)\b|infile\b|body\b|form\b)/i,
      // curl.exe's options are case-sensitive: -d and -F send data, -D and -f do not.
      /\b[Cc][Uu][Rr][Ll](?:\.exe)?\b[^\n;|]*\s(?:-d|--data(?:-[a-z]+)?|-F|--form|-T|--upload-file)(?=[\s=]|$)/,
      /\bcurl(?:\.exe)?\b[^\n;|]*\s-X\s*['"]?(?:post|put|patch)\b/i,
      /\bsend-mailmessage\b|\bsystem\.net\.mail\b|\bsmtpclient\b/i,
      /\.upload(?:file|string|data|values)(?:async|taskasync)?\s*\(/i,
      /\bstart-bitstransfer\b[^\n;|]*\bupload\b/i,
    ),
    UPLOAD,
  ],
  [
    any(
      /\bmicrosoft\.powershell\.management\\remove-item\b/i,
      /\[(?:system\.)?io\.(?:file|directory)\]::delete\b/i,
      /\.delete\s*\(\s*(?:\$true|\$false)?\s*\)/i,
      /\bcmd(?:\.exe)?\s+\/[ck]\b[^\n]*\b(?:del|erase|rd|rmdir)\b/i,
    ),
    DELETE,
  ],
];

/** Lower case with backslashes, so two spellings of a path compare equal as text. */
const plain = (s: string) => s.toLowerCase().replaceAll("/", "\\");

/**
 * Whether the command names the app's own folder: its path, or AppData\Roaming, where it is, in
 * any form (%APPDATA%, a wildcard such as `AppData\*`; AppData\Local, which holds TEMP, may be
 * named), or the files any Electron or Chromium app keeps its keys and passwords in. The
 * exceptions inside it (pasted attachments) may be named, by their path or through %APPDATA%.
 */
function namesPrivate(command: string, area: PrivateArea): boolean {
  const dir = plain(area.dir);
  let text = plain(command);
  for (const e of area.except) {
    const rel = plain(path.win32.relative(path.dirname(area.dir), e));
    for (const form of [
      plain(e),
      `$env:appdata\\${rel}`,
      `%appdata%\\${rel}`,
      rel,
    ])
      text = text.replaceAll(form, "");
  }
  return (
    text.includes(dir) ||
    /(?<!local)appdata(?!\\local\\)|applicationdata|roaming/.test(text) ||
    /\blocal state\b|\blogin data\b|protecteddata|cryptunprotectdata/.test(text)
  );
}

/** Why the AI may not run `command`, or null when it may. */
export function refusal(command: string, area: PrivateArea): string | null {
  if (namesPrivate(command, area)) return PRIVATE_REFUSAL;
  for (const [test, reason] of RULES) if (test(command)) return reason;
  return null;
}

const SECRET_NAME =
  /(?:^|_)(?:API_?KEY|KEY|TOKEN|SECRET|PASSWORD|PASSWD|CREDENTIALS?)(?:_|$)/i;

/** The environment without variables named like keys, tokens or passwords. */
export function withoutSecrets(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  return Object.fromEntries(
    Object.entries(env).filter(([name]) => !SECRET_NAME.test(name)),
  );
}

/** Whether the AI's PowerShell is Windows PowerShell 5.1 rather than PowerShell 7. */
export function isWindowsPowerShell(pi: Pi): boolean {
  try {
    return (
      path.win32.basename(pi.getPowerShellConfig().shell).toLowerCase() ===
      "powershell.exe"
    );
  } catch {
    return false;
  }
}

/** Runs one command; the file checkpoints use it to see which files the command created. */
export type Watch = <T>(run: () => Promise<T>) => Promise<T>;

/**
 * Pi's `powershell` tool with a timeout by default, the commands of `refusal` refused, no
 * variables named like secrets or Pi's own, and `PRELUDE` before each command, each run through
 * `watch`, in `operations` (an MXC container) when given. It runs one at a time: a step may need
 * what the one before it made.
 */
export function guardedPowerShell(
  pi: Pi,
  cwd: string,
  area: PrivateArea,
  watch: Watch = (run) => run(),
  operations?: PowerShellOperations,
): ToolDefinition {
  const base = pi.createPowerShellToolDefinition(cwd, {
    operations,
    exposeSessionEnvironment: false,
    spawnHook: (context) => ({
      ...context,
      command: `${PRELUDE}\n${context.command}`,
      env: withoutSecrets(context.env),
    }),
  });
  const schema = base.parameters as unknown as {
    properties: Record<string, object>;
  };
  const execute: typeof base.execute = (id, params, signal, onUpdate, ctx) => {
    const { command, timeout } = params;
    const why = refusal(command, area);
    if (why) throw new Error(why);
    return watch(() =>
      base.execute(
        id,
        { ...params, timeout: timeoutOf(timeout) },
        signal,
        onUpdate,
        ctx,
      ),
    );
  };
  return {
    ...base,
    execute,
    executionMode: "sequential",
    parameters: {
      ...schema,
      properties: {
        ...schema.properties,
        timeout: {
          ...schema.properties.timeout,
          description: `Timeout in seconds (default ${DEFAULT_TIMEOUT}, at most ${MAX_TIMEOUT})`,
        },
      },
    },
  } as ToolDefinition;
}
