using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Security.Cryptography;
using System.Text;

namespace KeyVault.Core
{
    /// <summary>
    /// Windows Data Protection API, CurrentUser scope: only the same Windows account
    /// on the same PC can decrypt the result.
    /// </summary>
    public static class Dpapi
    {
        private static readonly byte[] Entropy = Encoding.UTF8.GetBytes("KeyVault.v1");

        public static byte[] Protect(byte[] plain)
        {
            return ProtectedData.Protect(plain, Entropy, DataProtectionScope.CurrentUser);
        }

        public static byte[] Unprotect(byte[] cipher)
        {
            return ProtectedData.Unprotect(cipher, Entropy, DataProtectionScope.CurrentUser);
        }
    }

    /// <summary>Reads and writes the encrypted vault file.</summary>
    public sealed class VaultStore
    {
        private static readonly byte[] Magic = Encoding.ASCII.GetBytes("KVLT1\n");

        public string FilePath { get; private set; }

        public VaultStore(string directory)
        {
            FilePath = Path.Combine(directory, "vault.dat");
        }

        /// <summary>
        /// Returns an empty vault if none exists yet. Throws VaultException if a file
        /// exists but cannot be read, so that it is never silently overwritten.
        /// </summary>
        public VaultData Load()
        {
            if (!File.Exists(FilePath)) return VaultData.Empty();

            byte[] file = File.ReadAllBytes(FilePath);
            if (file.Length <= Magic.Length || !file.Take(Magic.Length).SequenceEqual(Magic))
                throw new VaultException("The vault file is damaged or is not a Key Vault file:\n" + FilePath);

            byte[] plain;
            try
            {
                plain = Dpapi.Unprotect(file.Skip(Magic.Length).ToArray());
            }
            catch (CryptographicException ex)
            {
                throw new VaultException(
                    "Windows could not decrypt the vault. It can only be opened by the Windows account " +
                    "and PC that created it, or the file is damaged:\n" + FilePath, ex);
            }

            try
            {
                return VaultData.Deserialize(plain);
            }
            finally
            {
                Array.Clear(plain, 0, plain.Length);
            }
        }

        /// <summary>Writes to a temporary file first; the previous version is kept as vault.dat.bak.</summary>
        public void Save(VaultData data)
        {
            Directory.CreateDirectory(Path.GetDirectoryName(FilePath));

            byte[] plain = data.Serialize();
            byte[] cipher;
            try
            {
                cipher = Dpapi.Protect(plain);
            }
            finally
            {
                Array.Clear(plain, 0, plain.Length);
            }

            string temp = FilePath + ".tmp";
            using (var stream = new FileStream(temp, FileMode.Create, FileAccess.Write))
            {
                stream.Write(Magic, 0, Magic.Length);
                stream.Write(cipher, 0, cipher.Length);
                stream.Flush(true);
            }

            if (File.Exists(FilePath)) File.Replace(temp, FilePath, FilePath + ".bak");
            else File.Move(temp, FilePath);
        }
    }

    public sealed class MergeResult
    {
        public int Added;
        public int Updated;
        public int Unchanged;
    }

    /// <summary>The open vault. Every change is saved immediately; a failed save leaves memory unchanged.</summary>
    public sealed class Vault
    {
        private readonly VaultStore store;
        private VaultData data;

        public Vault(VaultStore store)
        {
            this.store = store;
            data = store.Load();
        }

        public bool RequireWindowsHello
        {
            get { return data.RequireWindowsHello; }
            set { Commit(copy => copy.RequireWindowsHello = value); }
        }

        public int Count { get { return data.Entries.Count; } }

        /// <summary>Matches name, user name and notes. Secrets are deliberately not searched.</summary>
        public List<Entry> Search(string query)
        {
            string q = (query ?? "").Trim();
            return data.Entries
                .Where(e => q.Length == 0 || Contains(e.Name, q) || Contains(e.Username, q) || Contains(e.Notes, q))
                .OrderBy(e => e.Name, StringComparer.CurrentCultureIgnoreCase)
                .Select(e => e.Clone())
                .ToList();
        }

        public Entry Add(Entry entry)
        {
            Entry added = Normalize(entry);
            added.Id = Guid.NewGuid().ToString("N");
            added.Updated = DateTime.UtcNow.Ticks;
            Commit(copy => copy.Entries.Add(added));
            return added.Clone();
        }

        public void Update(Entry entry)
        {
            Entry changed = Normalize(entry);
            changed.Updated = DateTime.UtcNow.Ticks;
            Commit(copy =>
            {
                int index = copy.Entries.FindIndex(e => e.Id == changed.Id);
                if (index < 0) throw new VaultException("That entry no longer exists.");
                copy.Entries[index] = changed;
            });
        }

        public void Delete(string id)
        {
            Commit(copy => copy.Entries.RemoveAll(e => e.Id == id));
        }

        /// <summary>Adds missing entries; where both sides have an entry, the newer one wins. Nothing is deleted.</summary>
        public MergeResult Merge(IEnumerable<Entry> incoming)
        {
            var result = new MergeResult();
            Commit(copy =>
            {
                foreach (Entry source in incoming)
                {
                    Entry entry = Normalize(source);
                    if (string.IsNullOrEmpty(entry.Id)) entry.Id = Guid.NewGuid().ToString("N");
                    int index = copy.Entries.FindIndex(e => e.Id == entry.Id);
                    if (index < 0) { copy.Entries.Add(entry); result.Added++; }
                    else if (entry.Updated > copy.Entries[index].Updated) { copy.Entries[index] = entry; result.Updated++; }
                    else result.Unchanged++;
                }
            });
            return result;
        }

        public VaultData Snapshot()
        {
            return new VaultData
            {
                Version = VaultData.CurrentVersion,
                RequireWindowsHello = data.RequireWindowsHello,
                Entries = data.Entries.Select(e => e.Clone()).ToList()
            };
        }

        private void Commit(Action<VaultData> change)
        {
            VaultData copy = Snapshot();
            change(copy);
            store.Save(copy);
            data = copy;
        }

        private static Entry Normalize(Entry source)
        {
            Entry e = source.Clone();
            e.Name = (e.Name ?? "").Trim();
            if (e.Name.Length == 0) throw new VaultException("Please give the entry a name.");
            e.Type = e.Type == EntryType.Password ? EntryType.Password : EntryType.ApiKey;
            e.Username = (e.Username ?? "").Trim();
            e.Secret = e.Secret ?? "";
            e.Notes = e.Notes ?? "";
            return e;
        }

        private static bool Contains(string text, string query)
        {
            return text != null && text.IndexOf(query, StringComparison.CurrentCultureIgnoreCase) >= 0;
        }
    }
}
