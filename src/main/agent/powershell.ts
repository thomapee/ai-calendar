import type {
  PowerShellOperations,
  ToolDefinition,
} from "@earendil-works/pi-coding-agent";
import path from "node:path";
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

/** The folder in the 工作資料夾 that the AI's deletions go to. */
export const TRASH = "垃圾桶";

/**
 * Runs before every command of the AI's. Progress bars are off: with its output redirected,
 * Windows PowerShell writes them to stderr as CLIXML, and Invoke-WebRequest crawls drawing them.
 * PowerShell 7 writes no colour codes: in the model's input they are tokens that say nothing.
 * Nor does it fold long lines at 120 characters, so `shortLines` can cut one (a Select-String hit
 * in a page that embeds a picture would otherwise be hundreds of short base64 lines); Windows
 * PowerShell folds none, and widened it would pad every table to the full width.
 * In an MXC container TEMP goes back to the scratch folder (`AI_CALENDAR_TEMP`, see `sandboxEnv`),
 * so what one command leaves there the next one finds.
 * Text files are read and written as UTF-8 (Windows PowerShell 5.1 would use Big5 or UTF-16, and
 * Chinese text would come out garbled), also when piped to programs.
 *
 * Remove-Item and its aliases (rm, del, rd, …) move files and folders of the 工作資料夾
 * (`AI_CALENDAR_ROOT`) into 垃圾桶\<date time>\<their path in it>; what is already in 垃圾桶 is
 * deleted. They move through .NET, which needs no access to the folders above the 工作資料夾 (an
 * MXC container has none). Other providers (env:, variable:, …) and streams go to the real cmdlet.
 *
 * In an MXC container (`sandbox.ts`), Move-Item and Rename-Item, which check every folder up from
 * `C:\`, reach the folders it may write (`AI_CALENDAR_ROOTS`) through drives rooted there.
 *
 * Nothing here may use a backtick or a dollar sign before a brace: this is a template.
 */
export const PRELUDE = String.raw`$ProgressPreference = 'SilentlyContinue'
if ($PSStyle) {
  $PSStyle.OutputRendering = 'PlainText'
  try { $Host.UI.RawUI.BufferSize = [System.Management.Automation.Host.Size]::new(10000, 3000) } catch { }
}
if ($env:AI_CALENDAR_TEMP) { $env:TEMP = $env:AI_CALENDAR_TEMP; $env:TMP = $env:AI_CALENDAR_TEMP }
$PSDefaultParameterValues['*:Encoding'] = 'utf8'
$OutputEncoding = [System.Text.UTF8Encoding]::new($false)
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
  begin {
    $root = $env:AI_CALENDAR_ROOT.TrimEnd('\')
    $trash = Join-Path $root '${TRASH}'
    $batch = Join-Path $trash (Get-Date -Format 'yyyy-MM-dd HHmmss')
    $under = { param($p, $dir) $p -eq $dir -or $p.StartsWith($dir + '\', [System.StringComparison]::OrdinalIgnoreCase) }
  }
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
        $full = $item.FullName.TrimEnd('\')
        if (-not $Force -and ($item.Attributes -band [System.IO.FileAttributes]::ReadOnly)) {
          & $fail "$full is read-only; use -Force to remove it." $full
          continue
        }
        if ($item.PSIsContainer -and -not $Recurse -and @(Get-ChildItem -LiteralPath $full -Force -ErrorAction SilentlyContinue | Select-Object -First 1).Count) {
          & $fail "$full has children and -Recurse was not specified." $full
          continue
        }
        $inTrash = & $under $full $trash
        if (-not $inTrash -and ($full -eq $root -or -not (& $under $full $root))) {
          & $fail "Only files in the 工作資料夾 can be removed: $full" $full
          continue
        }
        if (-not $PSCmdlet.ShouldProcess($full, $(if ($inTrash) { 'Delete' } else { 'Move to ${TRASH}' }))) { continue }
        try {
          if ($inTrash) {
            if ($item.PSIsContainer) { [System.IO.Directory]::Delete($full, $true) } else { [System.IO.File]::Delete($full) }
            continue
          }
          $dest = Join-Path $batch $full.Substring($root.Length + 1)
          if (Test-Path -LiteralPath $dest) { $dest = $dest + ' ' + [guid]::NewGuid().ToString('N').Substring(0, 6) }
          $null = [System.IO.Directory]::CreateDirectory([System.IO.Path]::GetDirectoryName($dest))
          if ($item.PSIsContainer) { [System.IO.Directory]::Move($full, $dest) } else { [System.IO.File]::Move($full, $dest) }
        } catch { & $fail ('Could not remove ' + $full + ': ' + $_.Exception.Message) $full }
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

/**
 * Pi's `powershell` tool with a timeout by default and `PRELUDE` before each command, told the
 * 工作資料夾 (`cwd`) for 垃圾桶, in `operations` (an MXC container) when given. It runs one at a time: a step may need what the one before it made.
 */
export function powershellTool(
  pi: Pi,
  cwd: string,
  operations?: PowerShellOperations,
): ToolDefinition {
  const base = pi.createPowerShellToolDefinition(cwd, {
    operations,
    exposeSessionEnvironment: false,
    spawnHook: (context) => ({
      ...context,
      command: `${PRELUDE}\n${context.command}`,
      env: { ...context.env, AI_CALENDAR_ROOT: cwd },
    }),
  });
  const execute: typeof base.execute = async (
    id,
    params,
    signal,
    onUpdate,
    ctx,
  ) => {
    const refusal = documentRefusal(params.command);
    if (refusal) throw new Error(refusal);
    try {
      const result = await base.execute(
        id,
        { ...params, timeout: timeoutOf(params.timeout) },
        signal,
        onUpdate,
        ctx,
      );
      return {
        ...result,
        content: result.content.map((part) =>
          part.type === "text"
            ? { ...part, text: shortLines(part.text) }
            : part,
        ),
      };
    } catch (err) {
      // A failed command's output comes as the error's message.
      if (err instanceof Error) err.message = shortLines(err.message);
      throw err;
    }
  };
  return { ...base, execute, executionMode: "sequential" } as ToolDefinition;
}

export const READ_INSTEAD =
  "PDF、Office 和 HTML 檔請用 read 讀：長文件會先給標題，section 讀指定章節，find 搜尋關鍵字，pages 指定頁；要改自己寫的 HTML，用 read 加 offset 或 limit 看原始碼。";

const DOCUMENT_FILE = /\.(?:pdf|docx|pptx|xlsx|html?)\b/i;
/** Reading a file as plain text: Get-Content, Select-String and their aliases. */
const AS_TEXT =
  /\b(?:Get-Content|Select-String)\b|(?:^|[|;(&{]\s*)(?:gc|cat|type|sls)\s/im;
/**
 * Reading an HTML or PDF from Python, to pick its text out with code: open() with no mode or a
 * read one, a PDF opened with PyMuPDF, read_text() or read_bytes(). Writing one is let through.
 */
const PYTHON_READ = new RegExp(
  [
    String.raw`\bopen\(\s*r?["'][^"']*\.(?:html?|pdf)["']\s*(?:\)|,\s*(?:["']r[bt]?["']|encoding\s*=|errors\s*=))`,
    String.raw`\b(?:fitz|pymupdf)\.open\(\s*r?["'][^"']*\.pdf["']`,
    String.raw`["'][^"']*\.(?:html?|pdf)["']\s*\)\s*\.read_(?:text|bytes)\(`,
  ].join("|"),
  "i",
);

/**
 * Why `command` is not run: it reads a PDF, Office or HTML file as text or picks it apart with
 * Python. Raw, such a file is markup, base64 pictures and scripts; the model pays for all of it
 * and goes on guessing, where `read` gives the text, an outline, a part or a search in one call.
 */
export function documentRefusal(command: string): string | null {
  if (!DOCUMENT_FILE.test(command)) return null;
  if (PYTHON_READ.test(command)) return READ_INSTEAD;
  // Only where the reading and the file are one step: not a file written by `>` or `Set-Content`
  // after it, nor one a later command makes.
  const reads = command
    .split(/[;\n|]|&&/)
    .map((step) => step.trim().replace(/\d?>>?\s*("[^"]*"|'[^']*'|\S+)/g, ""))
    .some((step) => DOCUMENT_FILE.test(step) && AS_TEXT.test(step));
  return reads ? READ_INSTEAD : null;
}

/** `text`'s first `n` UTF-16 units, one fewer when the last would split an emoji or rare word. */
function cut(text: string, n: number): string {
  const last = text.charCodeAt(n - 1);
  return text.slice(0, last >= 0xd800 && last <= 0xdbff ? n - 1 : n);
}

/** Characters of one output line the model sees. */
export const MAX_LINE = 2000;

/**
 * `text` with every line cut to `MAX_LINE` characters: a minified script, a base64 picture or a
 * one-line JSON file that Select-String or Get-Content prints would fill the output with tokens
 * that tell the model nothing.
 */
export function shortLines(text: string): string {
  return text
    .split("\n")
    .map((line) =>
      line.length > MAX_LINE
        ? `${cut(line, MAX_LINE)}…（這行共 ${line.length} 字，後面省略）`
        : line,
    )
    .join("\n");
}
