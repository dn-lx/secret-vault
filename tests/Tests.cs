using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Security.Cryptography;
using System.Text;
using KeyVault.Core;

// All values in this file are made up.
internal static class Tests
{
    private const string FakeSecret = "fake-secret-VALUE-1234567890";
    private const string BackupPassword = "made-up backup password";
    private static int failed;
    private static int passed;

    private static int Main()
    {
        Run("DPAPI round trip", () =>
        {
            byte[] plain = Encoding.UTF8.GetBytes(FakeSecret);
            byte[] cipher = Dpapi.Protect(plain);
            Check(!Contains(cipher, FakeSecret), "ciphertext contains the plain text");
            Check(Dpapi.Unprotect(cipher).SequenceEqual(plain), "round trip differs");
        });

        Run("a missing vault file opens as empty", () => InTemp(dir =>
        {
            Check(new Vault(new VaultStore(dir)).Count == 0, "not empty");
            Check(!File.Exists(Path.Combine(dir, "vault.dat")), "opening must not create a file");
        }));

        Run("entries survive reopening, including unicode and multi-line text", () => InTemp(dir =>
        {
            var vault = new Vault(new VaultStore(dir));
            Entry added = vault.Add(new Entry { Name = "  Demo API  ", Type = EntryType.ApiKey, Username = "tester", Secret = "päss\"wörd'\n🔑", Notes = "line1\nline2" });
            Entry read = new Vault(new VaultStore(dir)).Search("").Single();
            Check(read.Id == added.Id && read.Name == "Demo API", "name or id differs");
            Check(read.Secret == "päss\"wörd'\n🔑" && read.Notes == "line1\nline2" && read.Username == "tester", "content differs");
        }));

        Run("nothing readable is written to disk", () => InTemp(dir =>
        {
            var vault = new Vault(new VaultStore(dir));
            Entry e = vault.Add(new Entry { Name = "VisibleName", Secret = FakeSecret, Username = "visible-user", Notes = "visible-note" });
            e.Notes = "second save";
            vault.Update(e);
            foreach (string file in Directory.GetFiles(dir))
            {
                byte[] bytes = File.ReadAllBytes(file);
                foreach (string text in new[] { FakeSecret, "VisibleName", "visible-user" })
                    Check(!Contains(bytes, text), Path.GetFileName(file) + " contains '" + text + "'");
            }
            Check(File.Exists(Path.Combine(dir, "vault.dat.bak")), "no .bak of the previous version");
            Check(!File.Exists(Path.Combine(dir, "vault.dat.tmp")), "temporary file left behind");
        }));

        Run("add, update, delete", () => InTemp(dir =>
        {
            var vault = new Vault(new VaultStore(dir));
            Entry a = vault.Add(new Entry { Name = "A", Secret = "1" });
            vault.Add(new Entry { Name = "B", Secret = "2" });
            a.Secret = "changed";
            vault.Update(a);
            Check(new Vault(new VaultStore(dir)).Search("A").Single().Secret == "changed", "update not saved");
            vault.Delete(a.Id);
            Check(new Vault(new VaultStore(dir)).Search("").Single().Name == "B", "delete not saved");
        }));

        Run("search matches name, user and notes but never the secret", () => InTemp(dir =>
        {
            var vault = new Vault(new VaultStore(dir));
            vault.Add(new Entry { Name = "Zeta mail", Username = "alice@example.test", Secret = "needle" });
            vault.Add(new Entry { Name = "Alpha db", Notes = "staging server", Secret = "x" });
            Check(vault.Search("ZETA").Count == 1, "name");
            Check(vault.Search("alice").Count == 1, "user");
            Check(vault.Search("staging").Count == 1, "notes");
            Check(vault.Search("needle").Count == 0, "secret was searched");
            Check(vault.Search("")[0].Name == "Alpha db", "not sorted by name");
        }));

        Run("an entry without a name is rejected and nothing changes", () => InTemp(dir =>
        {
            var vault = new Vault(new VaultStore(dir));
            Throws(() => vault.Add(new Entry { Name = "   ", Secret = "x" }));
            Check(vault.Count == 0, "entry was added");
        }));

        Run("editing a returned entry does not change the vault until saved", () => InTemp(dir =>
        {
            var vault = new Vault(new VaultStore(dir));
            vault.Add(new Entry { Name = "A", Secret = "1" });
            vault.Search("")[0].Secret = "tampered";
            Check(vault.Search("")[0].Secret == "1", "internal state leaked");
        }));

        Run("the Windows Hello setting is saved", () => InTemp(dir =>
        {
            var vault = new Vault(new VaultStore(dir));
            vault.RequireWindowsHello = true;
            Check(new Vault(new VaultStore(dir)).RequireWindowsHello, "not saved");
        }));

        Run("a damaged vault file is reported and left untouched", () => InTemp(dir =>
        {
            new Vault(new VaultStore(dir)).Add(new Entry { Name = "A", Secret = "1" });
            string path = Path.Combine(dir, "vault.dat");
            byte[] bytes = File.ReadAllBytes(path);
            bytes[bytes.Length - 5] ^= 0xFF;
            File.WriteAllBytes(path, bytes);
            Throws(() => new Vault(new VaultStore(dir)));
            Check(File.ReadAllBytes(path).SequenceEqual(bytes), "file was modified");
            File.WriteAllText(path, "garbage");
            Throws(() => new Vault(new VaultStore(dir)));
        }));

        Run("backup round trip into a second vault", () => InTemp(dir => InTemp(other =>
        {
            var vault = new Vault(new VaultStore(dir));
            vault.Add(new Entry { Name = "A", Secret = FakeSecret, Type = EntryType.Password });
            byte[] backup = BackupFile.Create(vault.Snapshot(), BackupPassword);
            Check(!Contains(backup, FakeSecret), "backup contains plain text");

            var target = new Vault(new VaultStore(other));
            MergeResult result = target.Merge(BackupFile.Open(backup, BackupPassword).Entries);
            Check(result.Added == 1 && target.Search("").Single().Secret == FakeSecret, "restore failed");
            result = target.Merge(BackupFile.Open(backup, BackupPassword).Entries);
            Check(result.Added == 0 && result.Unchanged == 1 && target.Count == 1, "restoring twice duplicated entries");
        })));

        Run("restore keeps the newer version of an entry", () => InTemp(dir =>
        {
            var vault = new Vault(new VaultStore(dir));
            Entry a = vault.Add(new Entry { Name = "A", Secret = "old" });
            VaultData old = vault.Snapshot();
            a.Secret = "new";
            vault.Update(a);
            vault.Merge(old.Entries);
            Check(vault.Search("")[0].Secret == "new", "older backup overwrote newer entry");

            Entry future = vault.Search("")[0];
            future.Secret = "newest";
            future.Updated += TimeSpan.TicksPerDay;
            Check(vault.Merge(new[] { future }).Updated == 1 && vault.Search("")[0].Secret == "newest", "newer backup ignored");
        }));

        Run("backup rejects wrong passwords, tampering, short passwords and other files", () =>
        {
            VaultData data = VaultData.Empty();
            data.Entries.Add(new Entry { Id = "1", Name = "A", Secret = FakeSecret });
            byte[] backup = BackupFile.Create(data, BackupPassword);
            Throws(() => BackupFile.Open(backup, "not the password"));
            foreach (int position in new[] { 10, 30, backup.Length - 40, backup.Length - 1 })
            {
                byte[] copy = (byte[])backup.Clone();
                copy[position] ^= 1;
                Throws(() => BackupFile.Open(copy, BackupPassword));
            }
            Throws(() => BackupFile.Open(backup.Take(40).ToArray(), BackupPassword));
            Throws(() => BackupFile.Open(Encoding.ASCII.GetBytes(new string('x', 200)), BackupPassword));
            Throws(() => BackupFile.Create(data, "short"));
        });

        Run("two backups of the same data differ (fresh salt and IV)", () =>
        {
            VaultData data = VaultData.Empty();
            Check(!BackupFile.Create(data, BackupPassword).SequenceEqual(BackupFile.Create(data, BackupPassword)), "identical output");
        });

        Run("native key derivation matches the .NET implementation", () =>
        {
            byte[] salt = Encoding.ASCII.GetBytes("0123456789abcdef");
            foreach (string password in new[] { BackupPassword, "ünïcode pässword 🔑" })
                using (var reference = new Rfc2898DeriveBytes(password, salt, 1000, HashAlgorithmName.SHA256))
                    Check(BackupFile.Pbkdf2(password, salt, 1000).SequenceEqual(reference.GetBytes(32)), "differs");
        });

        Run(".env export", () =>
        {
            var entries = new List<Entry>
            {
                new Entry { Name = "OpenAI key (dev)", Type = EntryType.ApiKey, Secret = "sk-fake$HOME#x" },
                new Entry { Name = "openai KEY dev", Type = EntryType.ApiKey, Secret = "second" },
                new Entry { Name = "9 lives", Type = EntryType.ApiKey, Secret = "it's\ntwo \"lines\"" },
                new Entry { Name = "Bank", Type = EntryType.Password, Secret = "must-not-export" }
            };
            string env = EnvExport.Build(entries);
            Check(env.Contains("\nOPENAI_KEY_DEV='sk-fake$HOME#x'\n"), "simple value");
            Check(env.Contains("\nOPENAI_KEY_DEV_2='second'\n"), "duplicate name");
            Check(env.Contains("\n_9_LIVES=\"it's\\ntwo \\\"lines\\\"\"\n"), "quoting");
            Check(!env.Contains("must-not-export"), "passwords must not be exported");
        });

        Console.WriteLine();
        Console.WriteLine(passed + " passed, " + failed + " failed");
        return failed == 0 ? 0 : 1;
    }

    private static void Run(string name, Action test)
    {
        try { test(); passed++; Console.WriteLine("  ok    " + name); }
        catch (Exception ex) { failed++; Console.WriteLine("  FAIL  " + name + ": " + ex.Message); }
    }

    private static void Check(bool condition, string message)
    {
        if (!condition) throw new Exception(message);
    }

    private static void Throws(Action action)
    {
        try { action(); }
        catch (VaultException) { return; }
        throw new Exception("expected a VaultException");
    }

    private static bool Contains(byte[] haystack, string needle)
    {
        // Latin-1 maps bytes one to one, so this is a plain byte search.
        Encoding latin1 = Encoding.GetEncoding(28591);
        string text = latin1.GetString(haystack);
        return text.Contains(latin1.GetString(Encoding.UTF8.GetBytes(needle)))
            || text.Contains(latin1.GetString(Encoding.Unicode.GetBytes(needle)));
    }

    private static void InTemp(Action<string> test)
    {
        string dir = Path.Combine(Path.GetTempPath(), "keyvault-test-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(dir);
        try { test(dir); }
        finally { Directory.Delete(dir, true); }
    }
}
