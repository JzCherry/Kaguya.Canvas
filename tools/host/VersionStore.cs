using System;
using System.IO;
using System.Linq;
using System.Collections.Generic;
using System.Text;
using System.Text.RegularExpressions;
using System.Security.Cryptography;
using System.Threading;

namespace KaguyaCanvasHost
{
    internal sealed class VersionStore
    {
        internal readonly string Root;
        internal string Current = "", Previous = "", Pending = "", Failed = "", Trial = "", Notice = "", Retired = "";
        private string StateFile { get { return Path.Combine(Root, "versions.txt"); } }
        private string RecoveryFile { get { return Path.Combine(Root, "versions.bak"); } }
        private readonly HashSet<string> damaged = new HashSet<string>();

        internal VersionStore(string root) { Root = Path.GetFullPath(root); }
        internal static string Number(string id) { return id.Split('-')[0]; }
        internal static Version ParseVersion(string version)
        {
            string[] parts = version.Split('.');
            int major = int.Parse(parts[0]);
            int minor = parts.Length > 1 ? int.Parse(parts[1]) : 0;
            int patch = parts.Length > 2 ? int.Parse(parts[2]) : 0;
            return new Version(major, minor, patch, 0);
        }
        internal static int Compare(string a, string b)
        {
            if (a == b) return 0;
            if (string.IsNullOrEmpty(a)) return -1;
            if (string.IsNullOrEmpty(b)) return 1;
            return ParseVersion(Number(a)).CompareTo(ParseVersion(Number(b)));
        }
        internal static bool Newer(string a, string b)
        {
            return a != "" && (b == "" || Compare(a, b) > 0);
        }
        internal static bool ValidVersion(string version)
        {
            return version != null && Regex.IsMatch(version, @"\A(?:0|[1-9][0-9]{0,4})\.(?:0|[1-9][0-9]{0,4})(?:\.(?:0|[1-9][0-9]{0,4}))?\z");
        }
        internal static bool ValidId(string id)
        {
            return id != null && id.Length <= 86 && ValidVersion(Number(id)) && Regex.IsMatch(id, @"\A[0-9.]+-[A-F0-9]{64}\z");
        }
        private static void Validate(string id)
        {
            if (!ValidId(id)) throw new InvalidDataException("Invalid program ID.");
        }
        internal string Exe(string id)
        {
            Validate(id);
            return Path.Combine(Root, "Kaguya.Canvas-v" + Number(id) + "-win-x64-" + BuildConfig.Edition + ".exe");
        }
        private string[] ReadLines(string path)
        {
            ManagedFiles.Plain(path);
            using (var stream = File.OpenRead(path))
            using (var reader = new StreamReader(stream))
            {
                ManagedFiles.SingleFile(stream);
                if (stream.Length > 1048576) throw new InvalidDataException();
                var rows = new List<string>();
                string row;
                while ((row = reader.ReadLine()) != null) rows.Add(row);
                return rows.ToArray();
            }
        }
        private string[] State(string path)
        {
            if (!File.Exists(path)) return null;
            try
            {
                var v = ReadLines(path);
                if (v.Length != 7 || v.Any(id => id != "" && !ValidId(id)) ||
                    (v[4] != "" && v[4] != v[2]) || (v[2] != "" && !Newer(v[2],v[0])) ||
                    (v[1] != "" && !Newer(v[0],v[1])) ||
                    (path == RecoveryFile && (v[0] == "" || v[2] != "" || v[4] != "")))
                    throw new InvalidDataException();
                return v;
            }
            catch (InvalidDataException) { damaged.Add(path); return null; }
        }
        internal void Read()
        {
            damaged.Clear();
            var values = State(StateFile);
            if (values != null && values[0] == "" && values[2] == "") values = null;
            values = values ?? State(RecoveryFile) ?? new[] {"","","","","","",""};
            Current = values[0]; Previous = values[1]; Pending = values[2]; Failed = values[3];
            Trial = values[4]; Notice = values[5]; Retired = values[6];
        }
        private static string PrepareWrite(string path, string hash)
        {
            if (!File.Exists(path)) return path;
            try { ManagedFiles.RemoveChecked(path,hash,true); }
            catch (InvalidDataException)
            {
                // A power cut can leave an unverifiable file. Never replace it.
                path += ".retry";
                if (File.Exists(path)) ManagedFiles.RemoveChecked(path,hash,true);
            }
            return path;
        }
        internal static void AtomicWrite(string path, byte[] data)
        {
            ManagedFiles.Plain(Path.GetDirectoryName(path));
            if (File.Exists(path)) ManagedFiles.Plain(path);
            string hash;
            using (var input = new MemoryStream(data)) hash = Digest(input);
            string temp = path + ".write-" + hash + ".tmp";
            using (new VersionStore(Path.GetDirectoryName(path)).Lock("write",200))
            {
                temp = PrepareWrite(temp,hash);
                ManagedFiles.WriteNew(temp,file => file.Write(data,0,data.Length));
                if (File.Exists(path)) File.Replace(temp, path, null);
                else File.Move(temp, path);
            }
        }
        internal void Save()
        {
            if (damaged.Remove(StateFile)) ManagedFiles.PreserveDamaged(StateFile);
            AtomicWrite(StateFile, Encoding.ASCII.GetBytes(string.Join("\n",
                Current, Previous, Pending, Failed, Trial, Notice, Retired) + "\n"));
            // An interrupted trial must never become a trusted recovery target.
            if (Current == "") return;
            var backup = new[] { Current, Previous, "", Failed, "", Notice, "" };
            try
            {
                var old = State(RecoveryFile);
                if (old != null && old.SequenceEqual(backup)) return;
                if (damaged.Remove(RecoveryFile)) ManagedFiles.PreserveDamaged(RecoveryFile);
                AtomicWrite(RecoveryFile, Encoding.ASCII.GetBytes(string.Join("\n",backup) + "\n"));
            }
            catch (IOException) { }
            catch (InvalidDataException) { }
            catch (UnauthorizedAccessException) { }
        }
        internal FileStream Lock(string name, int attempts)
        {
            string path = Path.Combine(Root,name + ".lock");
            ManagedFiles.Plain(Root);
            if (File.Exists(path)) ManagedFiles.Plain(path);
            for (int i = 0; ; i++)
            {
                try { return File.Open(path, FileMode.OpenOrCreate, FileAccess.ReadWrite, FileShare.None); }
                catch (IOException) { if (i >= attempts) throw; Thread.Sleep(50); }
            }
        }
        internal bool Running()
        {
            try { using (Lock("run", 0)) return false; }
            catch (IOException) { return true; }
        }
        internal static string Digest(Stream input)
        {
            using (var sha = SHA256.Create()) return BitConverter.ToString(sha.ComputeHash(input)).Replace("-", "");
        }
        internal FileStream Verified(string path, string id)
        {
            Validate(id);
            ManagedFiles.Plain(path);
            var input = File.Open(path, FileMode.Open, FileAccess.Read, FileShare.Read);
            try
            {
                ManagedFiles.SingleFile(input);
                if ((File.GetAttributes(path) & FileAttributes.ReparsePoint) != 0 || !id.EndsWith("-" + Digest(input), StringComparison.Ordinal))
                    throw new InvalidDataException("Program verification failed.");
                input.Position = 0;
                return input;
            }
            catch { input.Dispose(); throw; }
        }
        internal string SnapshotRaw()
        {
            return string.Join("\n", Current, Previous, Pending, Failed, Trial, Notice, Retired) + "\n";
        }
        internal void RestoreRaw(string raw)
        {
            if (string.IsNullOrEmpty(raw)) return;
            string[] v = raw.Replace("\r\n", "\n").Split('\n');
            if (v.Length > 7 && v[7] == "") v = v.Take(7).ToArray();
            if (v.Length != 7 || v.Any(id => id != "" && !ValidId(id))) return;
            Current = v[0]; Previous = v[1]; Pending = v[2]; Failed = v[3];
            Trial = v[4]; Notice = v[5]; Retired = v[6];
            Save();
        }
        internal void ApplySwitched(string targetId, string previousId, bool isUpgrade)
        {
            Validate(targetId);
            if (previousId != "") Validate(previousId);
            Trial = "";
            Pending = "";
            Notice = "";
            Retired = "";
            if (isUpgrade && Newer(targetId, previousId))
            {
                Previous = previousId;
                Current = targetId;
            }
            else
            {
                // Keep state compatible with older v9.0/v9.1/v9.2 VersionStore invariants.
                Current = targetId;
                Previous = "";
                if (Failed != "" && !Newer(targetId, Failed)) Failed = "";
            }
            if (Previous != "" && !Newer(Current, Previous)) Previous = "";
            Save();
        }
        // Only the executable actually running can confirm a version. Never copy the original.
        internal bool Confirm(string id, bool trial)
        {
            Validate(id);
            if (trial && (id != Trial || id != Pending)) throw new InvalidDataException();
            if (Trial != "" && Trial != id) Failed = Notice = Retired = Trial;
            Trial = "";
            if (Current != id)
            {
                if (Newer(id, Current)) Previous = Current;
                else Previous = "";
                Current = id;
                Notice = "";
            }
            if (Previous != "" && !Newer(Current, Previous)) Previous = "";
            if (Failed != "" && !Newer(Current, Failed) && trial) Failed = "";
            if (Pending != "" && (!Newer(Pending, Current) || (Failed != "" && !Newer(Pending, Failed)))) Pending = "";
            Save();
            return true;
        }

        internal void Stage(string source, string id)
        {
            Validate(id);
            if (!Newer(id,Current) || !Newer(id,Failed) || Trial != "" ||
                (Pending != "" && Pending != id && !Newer(id,Pending))) throw new InvalidOperationException();
            string dest = Exe(id);
            if (!File.Exists(dest))
            {
                var temp = PrepareWrite(dest + ".staging",id.Split('-')[1]);
                using (var input = Verified(source,id))
                {
                    var list = Owned();
                    list.Add(id);
                    Record(list);
                    ManagedFiles.WriteNew(temp,output => input.CopyTo(output));
                }
                File.Move(temp,dest);
            }
            using (Verified(dest,id)) { }
            Pending = id;
            Save();
        }

        internal void Reject()
        {
            if (Trial == "" || Trial != Pending) return;
            Failed = Notice = Retired = Trial;
            Pending = Trial = "";
            Save();
        }

        private string Inventory { get { return Path.Combine(Root, "programs.txt"); } }
        private HashSet<string> Owned()
        {
            var list = new HashSet<string>();
            if (File.Exists(Inventory))
            {
                try
                {
                    foreach (var id in ReadLines(Inventory)) { Validate(id); list.Add(id); }
                }
                catch (InvalidDataException) { damaged.Add(Inventory); list.Clear(); }
            }
            return list;
        }
        private void Record(HashSet<string> list)
        {
            if (damaged.Remove(Inventory)) ManagedFiles.PreserveDamaged(Inventory);
            AtomicWrite(Inventory, Encoding.ASCII.GetBytes(string.Join("\n",list)));
        }
        internal void InterruptedWrites(bool apply, ResourceCache.Result report)
        {
            using (Lock("write",40))
            foreach (var path in Directory.EnumerateFiles(Root,"*.write-*.tmp*").ToArray())
            {
                var match = Regex.Match(Path.GetFileName(path),
                    @"\A(?:programs\.txt|versions\.(?:txt|bak)|updates\.json|download(?:-[a-f0-9]{8}|\.retry)?\.sha256|shortcut\.json|assets\.keep|assets-[a-f0-9]{16}-[a-f0-9]{32}\.map)\.write-([A-F0-9]{64})\.tmp(?:\.retry)?\z");
                if (!match.Success) continue;
                try
                {
                    long size = ManagedFiles.RemoveChecked(path,match.Groups[1].Value,apply);
                    report.Outside += size;
                    report.Available += size;
                    if (apply) report.Removed += size;
                }
                catch (InvalidDataException) { report.Protected++; }
                catch { report.Held++; }
            }
        }
        internal void Reclaim(bool apply, ResourceCache.Result report)
        {
            if (Current == "" || Trial != "") return;
            var list = Owned();
            bool changed = false;
            foreach (var id in list.ToArray())
            {
                if (id == Current || id == Previous || id == Pending) continue;
                bool isRetired = id == Retired;
                if (!isRetired)
                {
                    // Preserve archived historical versions; only reclaim leftover .staging temp files.
                    try
                    {
                        foreach (var path in new[] { Exe(id) + ".staging.retry", Exe(id) + ".staging" })
                        {
                            if (!File.Exists(path)) continue;
                            long length = ManagedFiles.RemoveChecked(path,id.Split('-')[1],apply);
                            report.Outside += length;
                            report.Available += length;
                            if (apply) report.Removed += length;
                        }
                    }
                    catch (InvalidDataException) { report.Protected++; }
                    catch (Exception) { report.Held++; }
                    continue;
                }
                if (Maintenance.Referenced(Root,Exe(id))) continue;
                try
                {
                    foreach (var path in new[] { Exe(id), Exe(id) + ".staging.retry", Exe(id) + ".staging" })
                    {
                        if (!File.Exists(path)) continue;
                        long length = ManagedFiles.RemoveChecked(path,id.Split('-')[1],apply);
                        report.Outside += length;
                        report.Available += length;
                        if (apply) report.Removed += length;
                    }
                    if (apply) { list.Remove(id); changed = true; }
                }
                catch (InvalidDataException) { report.Protected++; }
                catch (Exception) { report.Held++; }
            }
            if (apply && changed) Record(list);
        }
    }
}
