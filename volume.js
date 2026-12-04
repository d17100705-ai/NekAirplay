// Per-app volume for UxPlay using the Windows audio mixer (the same slider you see in
// "Volume mixer"). A small hidden PowerShell process stays open, receives "set N" lines and
// keeps UxPlay's audio sessions at that level.
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const { app } = require('electron');

const CSHARP = `
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Threading;

public class AppVol {
  [ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")]
  class MMDeviceEnumerator {}

  [Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IMMDeviceEnumerator {
    int NotImpl1();
    int GetDefaultAudioEndpoint(int dataFlow, int role, out IMMDevice device);
  }

  [Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IMMDevice {
    int Activate(ref Guid iid, int clsCtx, IntPtr activationParams, [MarshalAs(UnmanagedType.IUnknown)] out object iface);
  }

  [Guid("77AA99A0-1BD6-484F-8BC7-2C654C9A9B6F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IAudioSessionManager2 {
    int NotImpl1();
    int NotImpl2();
    int GetSessionEnumerator(out IAudioSessionEnumerator sessionEnum);
  }

  [Guid("E2F5BB11-0570-40CA-ACDD-3AA01277DEE8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IAudioSessionEnumerator {
    int GetCount(out int count);
    int GetSession(int index, out IAudioSessionControl2 session);
  }

  [Guid("BFB7FF88-7239-4FC9-8FA2-07C950BE9C6D"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IAudioSessionControl2 {
    int N0(); int N1(); int N2(); int N3(); int N4(); int N5(); int N6(); int N7(); int N8();
    int GetSessionIdentifier(out IntPtr id);
    int GetSessionInstanceIdentifier(out IntPtr id);
    int GetProcessId(out int pid);
  }

  [Guid("87CE5498-68D6-44E5-9215-6DA47EF883D8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface ISimpleAudioVolume {
    int SetMasterVolume(float level, ref Guid context);
    int GetMasterVolume(out float level);
  }

  static volatile int target = -1; // 0-100, or -1 until a level is set
  static Thread watcher;

  public static void Watch(string processName, int percent) {
    target = percent;
    if (watcher != null) return;
    watcher = new Thread(delegate() { Loop(processName); });
    watcher.IsBackground = true;
    watcher.SetApartmentState(ApartmentState.MTA);
    watcher.Start();
  }

  // A new audio session can start at 100%, so look every few milliseconds and
  // correct it before it is heard.
  static void Loop(string processName) {
    Dictionary<int, bool> known = new Dictionary<int, bool>(); // pid -> is it our process?
    Stopwatch age = Stopwatch.StartNew();
    bool reported = false;
    while (true) {
      if (age.ElapsedMilliseconds > 2000) { known.Clear(); age.Restart(); }
      try {
        Apply(processName, target / 100f, known);
      } catch (Exception e) {
        if (!reported) { Console.WriteLine("err " + e.Message); reported = true; }
        Thread.Sleep(500);
      }
      Thread.Sleep(10);
    }
  }

  static bool IsTarget(int pid, string processName, Dictionary<int, bool> known) {
    bool match;
    if (known.TryGetValue(pid, out match)) return match;
    try {
      using (Process p = Process.GetProcessById(pid)) {
        match = p.ProcessName.Equals(processName, StringComparison.OrdinalIgnoreCase);
      }
    } catch (Exception) { match = false; }
    known[pid] = match;
    return match;
  }

  static void Release(object o) {
    if (o != null) Marshal.ReleaseComObject(o);
  }

  static void Apply(string processName, float level, Dictionary<int, bool> known) {
    IMMDeviceEnumerator enumerator = null;
    IMMDevice device = null;
    IAudioSessionManager2 mgr = null;
    IAudioSessionEnumerator sessions = null;
    try {
      enumerator = (IMMDeviceEnumerator)(new MMDeviceEnumerator());
      Marshal.ThrowExceptionForHR(enumerator.GetDefaultAudioEndpoint(0, 1, out device));
      Guid iid = typeof(IAudioSessionManager2).GUID;
      object o;
      Marshal.ThrowExceptionForHR(device.Activate(ref iid, 23, IntPtr.Zero, out o));
      mgr = (IAudioSessionManager2)o;
      Marshal.ThrowExceptionForHR(mgr.GetSessionEnumerator(out sessions));
      int count;
      sessions.GetCount(out count);
      for (int i = 0; i < count; i++) {
        IAudioSessionControl2 ctl = null;
        try {
          sessions.GetSession(i, out ctl);
          int pid;
          ctl.GetProcessId(out pid);
          if (pid <= 0 || !IsTarget(pid, processName, known)) continue;
          ISimpleAudioVolume vol = (ISimpleAudioVolume)ctl;
          float current;
          vol.GetMasterVolume(out current);
          if (Math.Abs(current - level) > 0.005f) {
            Guid g = Guid.Empty;
            vol.SetMasterVolume(level, ref g);
          }
        } finally {
          Release(ctl);
        }
      }
    } finally {
      Release(sessions);
      Release(mgr);
      Release(device);
      Release(enumerator);
    }
  }
}
`;

const POWERSHELL = `
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @"
${CSHARP}
"@
Write-Output 'ready'
while ($true) {
  $line = [Console]::In.ReadLine()
  if ($line -eq $null) { break }
  if ($line -match '^set (\\d+)$') {
    try {
      [AppVol]::Watch('uxplay', [int]$Matches[1])
    } catch {
      Write-Output ('err ' + $_.Exception.Message)
    }
  }
}
`;

let helper = null;
let level = null; // 0-100, or null until the user has set one
let warned = false;

function warnOnce(log, text) {
  if (warned) return;
  warned = true;
  if (log) log(`Volume control problem: ${text}\n`);
}

function ensureHelper(log) {
  if (helper || process.platform !== 'win32') return;
  const script = path.join(app.getPath('userData'), 'volume-helper.ps1');
  fs.mkdirSync(path.dirname(script), { recursive: true });
  fs.writeFileSync(script, POWERSHELL, 'utf8');

  helper = spawn(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script],
    { windowsHide: true }
  );
  helper.stdout.on('data', (d) => {
    const text = d.toString();
    if (/^err /m.test(text)) warnOnce(log, text.trim());
  });
  helper.stderr.on('data', (d) => warnOnce(log, d.toString().trim()));
  helper.on('error', (e) => { warnOnce(log, e.message); helper = null; });
  helper.on('exit', () => { helper = null; });
}

function push(log) {
  if (level === null || process.platform !== 'win32') return;
  ensureHelper(log);
  if (helper && helper.stdin.writable) helper.stdin.write(`set ${level}\n`);
}

function setLevel(percent, log) {
  const n = Math.round(Number(percent));
  if (!Number.isFinite(n)) return;
  level = Math.min(100, Math.max(0, n));
  push(log);
}

// Called every couple of seconds so the helper is started again if it ever exits.
function reapply(log) {
  push(log);
}

function dispose() {
  if (helper) { try { helper.kill(); } catch { /* ignore */ } helper = null; }
}

module.exports = { setLevel, reapply, dispose };
