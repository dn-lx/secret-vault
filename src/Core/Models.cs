using System;
using System.Collections.Generic;
using System.IO;
using System.Runtime.Serialization;
using System.Runtime.Serialization.Json;

namespace KeyVault.Core
{
    public static class EntryType
    {
        public const string ApiKey = "apikey";
        public const string Password = "password";
    }

    [DataContract]
    public sealed class Entry
    {
        [DataMember] public string Id;
        [DataMember] public string Name;
        [DataMember] public string Type;
        [DataMember] public string Username;
        [DataMember] public string Secret;
        [DataMember] public string Notes;
        /// <summary>UTC ticks of the last change; used to merge backups.</summary>
        [DataMember] public long Updated;

        public Entry Clone()
        {
            return (Entry)MemberwiseClone();
        }
    }

    [DataContract]
    public sealed class VaultData
    {
        public const int CurrentVersion = 1;

        [DataMember] public int Version;
        [DataMember] public bool RequireWindowsHello;
        [DataMember] public List<Entry> Entries;

        public static VaultData Empty()
        {
            return new VaultData { Version = CurrentVersion, Entries = new List<Entry>() };
        }

        public byte[] Serialize()
        {
            using (var stream = new MemoryStream())
            {
                new DataContractJsonSerializer(typeof(VaultData)).WriteObject(stream, this);
                return stream.ToArray();
            }
        }

        public static VaultData Deserialize(byte[] json)
        {
            VaultData data;
            try
            {
                using (var stream = new MemoryStream(json))
                {
                    data = (VaultData)new DataContractJsonSerializer(typeof(VaultData)).ReadObject(stream);
                }
            }
            catch (SerializationException ex)
            {
                throw new VaultException("The vault contents are damaged.", ex);
            }

            if (data == null) throw new VaultException("The vault contents are damaged.");
            if (data.Version > CurrentVersion)
                throw new VaultException("This vault was written by a newer version of Key Vault. Please update the app.");
            if (data.Entries == null) data.Entries = new List<Entry>();
            return data;
        }
    }

    public sealed class VaultException : Exception
    {
        public VaultException(string message) : base(message) { }
        public VaultException(string message, Exception inner) : base(message, inner) { }
    }
}
