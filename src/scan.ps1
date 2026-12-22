$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

$src = @'
using System;
using System.Runtime.InteropServices;
using System.Text;
public static class CwdReader {
  [StructLayout(LayoutKind.Sequential)]
  struct PBI { public IntPtr Exit; public IntPtr Peb; public IntPtr Aff; public IntPtr Prio; public IntPtr Pid; public IntPtr Parent; }
  [DllImport("ntdll.dll")] static extern int NtQueryInformationProcess(IntPtr h, int cls, ref PBI pbi, int len, out int ret);
  [DllImport("kernel32.dll")] static extern IntPtr OpenProcess(int access, bool inh, int pid);
  [DllImport("kernel32.dll")] static extern bool ReadProcessMemory(IntPtr h, IntPtr addr, byte[] buf, int size, out IntPtr read);
  [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr h);
  public static string Get(int pid) {
    IntPtr h = OpenProcess(0x1010, false, pid);
    if (h == IntPtr.Zero) return null;
    try {
      PBI pbi = new PBI(); int ret;
      if (NtQueryInformationProcess(h, 0, ref pbi, Marshal.SizeOf(pbi), out ret) != 0) return null;
      IntPtr rd; byte[] b = new byte[8];
      if (!ReadProcessMemory(h, new IntPtr(pbi.Peb.ToInt64() + 0x20), b, 8, out rd)) return null;
      long pp = BitConverter.ToInt64(b, 0);
      byte[] us = new byte[16];
      if (!ReadProcessMemory(h, new IntPtr(pp + 0x38), us, 16, out rd)) return null;
      int len = BitConverter.ToUInt16(us, 0); long buf = BitConverter.ToInt64(us, 8);
      if (len == 0 || len > 32000) return null;
      byte[] sb = new byte[len];
      if (!ReadProcessMemory(h, new IntPtr(buf), sb, len, out rd)) return null;
      return Encoding.Unicode.GetString(sb);
    } catch { return null; } finally { CloseHandle(h); }
  }
}
'@
$dll = Join-Path $env:TEMP 'servercontroler-cwd.dll'
if (-not (Test-Path $dll)) {
  $tmp = Join-Path $env:TEMP ("servercontroler-cwd-" + [guid]::NewGuid().ToString('N') + ".dll")
  Add-Type -TypeDefinition $src -OutputAssembly $tmp -OutputType Library
  try { Move-Item $tmp $dll -ErrorAction Stop } catch { Remove-Item $tmp -ErrorAction SilentlyContinue }
}
Add-Type -Path $dll

$procs = @(Get-CimInstance Win32_Process | ForEach-Object {
  $t = 0
  if ($_.CreationDate) { $t = [int64]([DateTimeOffset]$_.CreationDate).ToUnixTimeMilliseconds() }
  [pscustomobject]@{ pid = [int]$_.ProcessId; ppid = [int]$_.ParentProcessId; name = $_.Name; cmd = $_.CommandLine; t = $t; ws = [double]$_.WorkingSetSize; cpu = ([double]$_.KernelModeTime + [double]$_.UserModeTime) / 1e7 }
})
$byPid = @{}
foreach ($p in $procs) { $byPid[$p.pid] = $p }

$listen = @()
foreach ($proto in 'tcp','tcpv6') {
  foreach ($line in (netstat -ano -p $proto)) {
    if ($line -match '^\s*TCP\s+(\S+):(\d+)\s+\S+\s+LISTENING\s+(\d+)\s*$') {
      $listen += [pscustomobject]@{ port = [int]$Matches[2]; addr = ($Matches[1] -replace '^\[|\]$',''); pid = [int]$Matches[3] }
    }
  }
}

$need = @{}
foreach ($l in $listen) {
  $cur = $l.pid; $n = 0
  while ($cur -and $byPid.ContainsKey($cur) -and $n -lt 12) {
    $need[$cur] = $true
    $cur = $byPid[$cur].ppid; $n++
  }
}
$cwd = @{}
foreach ($k in @($need.Keys)) {
  if ($k -le 4) { continue }
  $v = [CwdReader]::Get([int]$k)
  if ($v) { $cwd["$k"] = $v }
}
@{ procs = $procs; listen = $listen; cwd = $cwd } | ConvertTo-Json -Depth 4 -Compress
