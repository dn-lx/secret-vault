using System;
using System.Collections.Generic;
using System.Linq;
using System.Text;

namespace KeyVault.Core
{
    /// <summary>Turns API key entries into .env text. The result is NOT encrypted.</summary>
    public static class EnvExport
    {
        public static string Build(IEnumerable<Entry> entries)
        {
            var text = new StringBuilder();
            text.Append("# Exported from Key Vault. This file is NOT encrypted. Do not commit or share it.\n");
            var used = new HashSet<string>();
            foreach (Entry entry in entries.Where(e => e.Type == EntryType.ApiKey))
            {
                string baseName = VariableName(entry.Name);
                string name = baseName;
                for (int n = 2; !used.Add(name); n++) name = baseName + "_" + n;
                text.Append(name).Append('=').Append(Quote(entry.Secret ?? "")).Append('\n');
            }
            return text.ToString();
        }

        public static string VariableName(string entryName)
        {
            var name = new StringBuilder();
            foreach (char c in (entryName ?? "").ToUpperInvariant())
            {
                if ((c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9')) name.Append(c);
                else if (name.Length > 0 && name[name.Length - 1] != '_') name.Append('_');
            }
            string result = name.ToString().TrimEnd('_');
            if (result.Length == 0) return "KEY";
            return char.IsDigit(result[0]) ? "_" + result : result;
        }

        /// <summary>Single quotes keep the value literal; double quotes are used only when that is impossible.</summary>
        private static string Quote(string value)
        {
            if (value.IndexOf('\'') < 0 && value.IndexOf('\n') < 0 && value.IndexOf('\r') < 0)
                return "'" + value + "'";
            return "\"" + value.Replace("\\", "\\\\").Replace("\"", "\\\"").Replace("\r", "").Replace("\n", "\\n") + "\"";
        }
    }
}
