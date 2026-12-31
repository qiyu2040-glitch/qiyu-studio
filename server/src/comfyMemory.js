import {execFile} from 'node:child_process';

export function loopbackPort(bridge) {
  if (bridge?.mode !== 'local' || !bridge.connected) return;
  try {
    const url = new URL(bridge.baseUrl);
    if (url.protocol === 'http:' && ['localhost','127.0.0.1','[::1]'].includes(url.hostname)) {
      return Number(url.port || '80');
    }
  } catch {}
}

// Resolve the listener, not the venv launcher. Sample asynchronously, even on the first poll.
let cache;
export function readComfyMemory(bridge) {
  const port = loopbackPort(bridge);
  if (!port || process.platform !== 'win32') return;
  const now = Date.now();
  if (cache?.port !== port) cache = {port, last:0};
  const entry = cache;
  if (!entry.busy && now - entry.last >= 8500) {
    entry.busy = true;
    entry.last = now;
    const script = [
      "$ErrorActionPreference='Stop'",
      "$owners=@(Get-CimInstance -Namespace root/StandardCimv2 -ClassName MSFT_NetTCPConnection -Filter 'LocalPort = "+port+" AND State = 2' | Where-Object {$_.LocalAddress -in '127.0.0.1','0.0.0.0','::1','::'} | Select-Object -ExpandProperty OwningProcess -Unique)",
      'if ($owners.Count -ne 1) {exit 1}',
      '$p=$owners[0]',
      `$m=@(Get-CimInstance Win32_PerfFormattedData_GPUPerformanceCounters_GPUProcessMemory -Filter "Name LIKE 'pid_$($p)_%'" | Where-Object {$_.Name.StartsWith("pid_$($p)_")})`,
      'if (!$m.Count) {exit 1}',
      '@{pid=$p;dedicatedMB=[math]::Round(($m|Measure-Object DedicatedUsage -Sum).Sum/1MB);sharedMB=[math]::Round(($m|Measure-Object SharedUsage -Sum).Sum/1MB)} | ConvertTo-Json -Compress'
    ].join(';');
    execFile('powershell.exe',['-NoProfile','-NonInteractive','-Command',script],
      {windowsHide:true,timeout:7200,maxBuffer:4096},(err,out)=>{
        entry.busy = false;
        entry.value = undefined;
        if (err) return;
        try {
          const data = JSON.parse(out);
          if ([data.pid,data.dedicatedMB,data.sharedMB].every(n=>Number.isFinite(n) && n>=0)) {
            entry.value = {...data, sampledAt:Date.now()};
          }
        } catch {}
      });
  }
  if (now - entry.value?.sampledAt < 30000) return entry.value;
}
