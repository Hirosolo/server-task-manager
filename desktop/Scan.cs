// Lightweight replacement for scan.ps1: stays running and answers one JSON line per line on stdin.
using System;
using System.Collections.Generic;
using System.Globalization;
using System.Net;
using System.Runtime.InteropServices;
using System.Text;

static class Scan
{
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    struct Entry
    {
        public int Size, Usage, Pid; public IntPtr Heap; public int Module, Threads, Parent, Priority, Flags;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 260)] public string Exe;
    }
    [StructLayout(LayoutKind.Sequential)] struct Mem { public int Size, Faults; public IntPtr PeakWs, Ws, A, B, C, D, E, F; }
    [StructLayout(LayoutKind.Sequential)] struct Basic { public IntPtr Exit, Peb, Affinity, Priority, Pid, Parent; }

    [DllImport("kernel32.dll")] static extern IntPtr CreateToolhelp32Snapshot(int flags, int pid);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern bool Process32FirstW(IntPtr s, ref Entry e);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern bool Process32NextW(IntPtr s, ref Entry e);
    [DllImport("kernel32.dll")] static extern IntPtr OpenProcess(int access, bool inherit, int pid);
    [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr h);
    [DllImport("kernel32.dll")] static extern bool GetProcessTimes(IntPtr h, out long created, out long exited, out long kernel, out long user);
    [DllImport("psapi.dll")] static extern bool GetProcessMemoryInfo(IntPtr h, ref Mem m, int size);
    [DllImport("kernel32.dll")] static extern bool ReadProcessMemory(IntPtr h, IntPtr address, byte[] buffer, int size, out IntPtr read);
    [DllImport("ntdll.dll")] static extern int NtQueryInformationProcess(IntPtr h, int cls, ref Basic info, int length, out int returned);
    [DllImport("ntdll.dll")] static extern int NtQueryInformationProcess(IntPtr h, int cls, IntPtr info, int length, out int returned);
    [DllImport("iphlpapi.dll")] static extern int GetExtendedTcpTable(IntPtr table, ref int size, bool sort, int family, int tableClass, int reserved);

    static void Main()
    {
        Console.OutputEncoding = new UTF8Encoding(false);
        while (Console.ReadLine() != null)
        {
            try { Console.WriteLine(Snapshot()); }
            catch (Exception e) { Console.WriteLine("{\"error\":" + Quote(e.Message) + "}"); }
        }
    }

    static string Snapshot()
    {
        var parents = new Dictionary<int, int>();
        var json = new StringBuilder("{\"procs\":[");
        IntPtr snap = CreateToolhelp32Snapshot(2, 0);
        var e = new Entry(); e.Size = Marshal.SizeOf(typeof(Entry));
        bool comma = false;
        for (bool more = Process32FirstW(snap, ref e); more; more = Process32NextW(snap, ref e))
        {
            parents[e.Pid] = e.Parent;
            long created = 0, exited, kernel = 0, user = 0, ws = 0; string cmd = null;
            IntPtr h = OpenProcess(0x1000, false, e.Pid);   // query limited information
            if (h != IntPtr.Zero)
            {
                if (!GetProcessTimes(h, out created, out exited, out kernel, out user)) created = 0;
                var m = new Mem(); m.Size = Marshal.SizeOf(typeof(Mem));
                if (GetProcessMemoryInfo(h, ref m, m.Size)) ws = m.Ws.ToInt64();
                cmd = CommandLine(h);
                CloseHandle(h);
            }
            long started = created > 0 ? (created - 116444736000000000L) / 10000 : 0;
            if (comma) json.Append(','); comma = true;
            json.Append("{\"pid\":").Append(e.Pid).Append(",\"ppid\":").Append(e.Parent)
                .Append(",\"name\":").Append(Quote(e.Exe)).Append(",\"cmd\":").Append(Quote(cmd))
                .Append(",\"t\":").Append(started).Append(",\"ws\":").Append(ws)
                .Append(",\"cpu\":").Append(((kernel + user) / 1e7).ToString("0.###", CultureInfo.InvariantCulture)).Append('}');
        }
        CloseHandle(snap);

        json.Append("],\"listen\":[");
        var owners = new List<int>();
        comma = false;
        foreach (int family in new[] { 2, 23 })   // IPv4, IPv6
        {
            int size = 0;
            GetExtendedTcpTable(IntPtr.Zero, ref size, false, family, 3, 0);   // 3 = listeners with owner
            size += 4096;
            IntPtr table = Marshal.AllocHGlobal(size);
            try
            {
                if (GetExtendedTcpTable(table, ref size, false, family, 3, 0) != 0) continue;
                int count = Marshal.ReadInt32(table), row = family == 2 ? 24 : 56;
                for (int i = 0; i < count; i++)
                {
                    IntPtr r = IntPtr.Add(table, 4 + i * row);
                    var address = new byte[family == 2 ? 4 : 16];
                    Marshal.Copy(IntPtr.Add(r, family == 2 ? 4 : 0), address, 0, address.Length);
                    int portAt = family == 2 ? 8 : 20;
                    int port = (Marshal.ReadByte(r, portAt) << 8) | Marshal.ReadByte(r, portAt + 1);
                    int pid = Marshal.ReadInt32(r, family == 2 ? 20 : 52);
                    owners.Add(pid);
                    if (comma) json.Append(','); comma = true;
                    json.Append("{\"port\":").Append(port).Append(",\"addr\":").Append(Quote(new IPAddress(address).ToString()))
                        .Append(",\"pid\":").Append(pid).Append('}');
                }
            }
            finally { Marshal.FreeHGlobal(table); }
        }

        // Working folder of every listener and its parents.
        json.Append("],\"cwd\":{");
        var seen = new HashSet<int>();
        comma = false;
        foreach (int owner in owners)
        {
            int cur = owner;
            for (int n = 0; n < 12 && cur > 4 && parents.ContainsKey(cur); n++, cur = parents[cur])
            {
                if (!seen.Add(cur)) continue;
                string dir = WorkingFolder(cur);
                if (dir == null) continue;
                if (comma) json.Append(','); comma = true;
                json.Append('"').Append(cur).Append("\":").Append(Quote(dir));
            }
        }
        return json.Append("}}").ToString();
    }

    static string CommandLine(IntPtr h)
    {
        IntPtr buffer = Marshal.AllocHGlobal(65600);
        try
        {
            int got;
            if (NtQueryInformationProcess(h, 60, buffer, 65600, out got) != 0) return null;
            int length = (ushort)Marshal.ReadInt16(buffer);
            return length == 0 ? null : Marshal.PtrToStringUni(Marshal.ReadIntPtr(buffer, 8), length / 2);
        }
        finally { Marshal.FreeHGlobal(buffer); }
    }

    static byte[] Read(IntPtr h, long address, int size)
    {
        var b = new byte[size]; IntPtr read;
        return ReadProcessMemory(h, new IntPtr(address), b, size, out read) ? b : null;
    }

    static string WorkingFolder(int pid)
    {
        IntPtr h = OpenProcess(0x1010, false, pid);
        if (h == IntPtr.Zero) return null;
        try
        {
            var info = new Basic(); int got;
            if (NtQueryInformationProcess(h, 0, ref info, Marshal.SizeOf(typeof(Basic)), out got) != 0) return null;
            var p = Read(h, info.Peb.ToInt64() + 0x20, 8); if (p == null) return null;
            var s = Read(h, BitConverter.ToInt64(p, 0) + 0x38, 16); if (s == null) return null;
            int length = BitConverter.ToUInt16(s, 0); if (length == 0 || length > 32000) return null;
            var text = Read(h, BitConverter.ToInt64(s, 8), length);
            return text == null ? null : Encoding.Unicode.GetString(text);
        }
        finally { CloseHandle(h); }
    }

    static string Quote(string s)
    {
        if (s == null) return "null";
        var b = new StringBuilder("\"");
        foreach (char c in s)
        {
            if (c == '"' || c == '\\') b.Append('\\').Append(c);
            else if (c < ' ' || char.IsSurrogate(c)) b.Append("\\u").Append(((int)c).ToString("x4"));
            else b.Append(c);
        }
        return b.Append('"').ToString();
    }
}
