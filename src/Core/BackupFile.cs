using System;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;

namespace KeyVault.Core
{
    /// <summary>
    /// Password-protected backup that can be restored on any PC.
    /// Layout: "KVBK1" | iterations (int32) | salt (16) | iv (16) | AES-256-CBC ciphertext | HMAC-SHA256 (32).
    /// Keys come from PBKDF2-SHA256 (600,000 iterations); the HMAC covers everything before it.
    /// </summary>
    public static class BackupFile
    {
        public const int MinPasswordLength = 10;
        private const int Iterations = 600000;
        private const int MaxIterations = 5000000;
        private const int SaltLength = 16;
        private const int IvLength = 16;
        private const int MacLength = 32;
        private static readonly byte[] Magic = Encoding.ASCII.GetBytes("KVBK1");
        private static readonly int HeaderLength = 5 + 4 + SaltLength + IvLength;

        public static byte[] Create(VaultData data, string password)
        {
            if (password == null || password.Length < MinPasswordLength)
                throw new VaultException("The backup password needs at least " + MinPasswordLength + " characters.");

            byte[] salt = RandomBytes(SaltLength);
            byte[] iv = RandomBytes(IvLength);
            byte[] encKey, macKey;
            DeriveKeys(password, salt, Iterations, out encKey, out macKey);

            byte[] plain = data.Serialize();
            byte[] cipher;
            using (var aes = NewAes(encKey, iv))
            using (var encryptor = aes.CreateEncryptor())
                cipher = encryptor.TransformFinalBlock(plain, 0, plain.Length);
            Array.Clear(plain, 0, plain.Length);

            using (var stream = new MemoryStream())
            {
                var writer = new BinaryWriter(stream);
                writer.Write(Magic);
                writer.Write(Iterations);
                writer.Write(salt);
                writer.Write(iv);
                writer.Write(cipher);
                writer.Flush();
                using (var hmac = new HMACSHA256(macKey))
                    writer.Write(hmac.ComputeHash(stream.ToArray()));
                writer.Flush();
                return stream.ToArray();
            }
        }

        public static VaultData Open(byte[] file, string password)
        {
            if (file.Length < HeaderLength + 16 + MacLength || !file.Take(Magic.Length).SequenceEqual(Magic))
                throw new VaultException("This is not a Key Vault backup file.");

            int iterations = BitConverter.ToInt32(file, Magic.Length);
            if (iterations < 1 || iterations > MaxIterations)
                throw new VaultException("The backup file is damaged.");

            byte[] salt = Slice(file, Magic.Length + 4, SaltLength);
            byte[] iv = Slice(file, Magic.Length + 4 + SaltLength, IvLength);
            byte[] encKey, macKey;
            DeriveKeys(password ?? "", salt, iterations, out encKey, out macKey);

            int signedLength = file.Length - MacLength;
            byte[] expected;
            using (var hmac = new HMACSHA256(macKey))
                expected = hmac.ComputeHash(file, 0, signedLength);
            int difference = 0;
            for (int i = 0; i < MacLength; i++) difference |= expected[i] ^ file[signedLength + i];
            if (difference != 0)
                throw new VaultException("Wrong password, or the backup file is damaged.");

            byte[] plain;
            using (var aes = NewAes(encKey, iv))
            using (var decryptor = aes.CreateDecryptor())
                plain = decryptor.TransformFinalBlock(file, HeaderLength, signedLength - HeaderLength);

            try
            {
                return VaultData.Deserialize(plain);
            }
            finally
            {
                Array.Clear(plain, 0, plain.Length);
            }
        }

        private static void DeriveKeys(string password, byte[] salt, int iterations, out byte[] encKey, out byte[] macKey)
        {
            // One PBKDF2 block, then split with HMAC: asking PBKDF2 for 64 bytes would double
            // the waiting time for the user without slowing down an attacker.
            byte[] master = Pbkdf2(password, salt, iterations);
            using (var hmac = new HMACSHA256(master))
            {
                encKey = hmac.ComputeHash(Encoding.ASCII.GetBytes("encrypt"));
                macKey = hmac.ComputeHash(Encoding.ASCII.GetBytes("authenticate"));
            }
            Array.Clear(master, 0, master.Length);
        }

        /// <summary>PBKDF2-SHA256 using Windows' native code, many times faster than the .NET Framework class.</summary>
        internal static byte[] Pbkdf2(string password, byte[] salt, int iterations)
        {
            IntPtr algorithm;
            Native(BCryptOpenAlgorithmProvider(out algorithm, "SHA256", null, 0x8 /* use as HMAC */));
            byte[] secret = Encoding.UTF8.GetBytes(password);
            try
            {
                var key = new byte[32];
                Native(BCryptDeriveKeyPBKDF2(algorithm, secret, secret.Length, salt, salt.Length, (ulong)iterations, key, key.Length, 0));
                return key;
            }
            finally
            {
                Array.Clear(secret, 0, secret.Length);
                BCryptCloseAlgorithmProvider(algorithm, 0);
            }
        }

        private static void Native(int status)
        {
            if (status != 0) throw new CryptographicException("Windows key derivation failed (0x" + status.ToString("X8") + ").");
        }

        [DllImport("bcrypt.dll", CharSet = CharSet.Unicode)]
        private static extern int BCryptOpenAlgorithmProvider(out IntPtr algorithm, string id, string implementation, int flags);

        [DllImport("bcrypt.dll")]
        private static extern int BCryptCloseAlgorithmProvider(IntPtr algorithm, int flags);

        [DllImport("bcrypt.dll")]
        private static extern int BCryptDeriveKeyPBKDF2(IntPtr algorithm, byte[] password, int passwordLength,
            byte[] salt, int saltLength, ulong iterations, byte[] key, int keyLength, int flags);

        private static Aes NewAes(byte[] key, byte[] iv)
        {
            Aes aes = Aes.Create();
            aes.Mode = CipherMode.CBC;
            aes.Padding = PaddingMode.PKCS7;
            aes.Key = key;
            aes.IV = iv;
            return aes;
        }

        private static byte[] RandomBytes(int length)
        {
            var bytes = new byte[length];
            using (var rng = RandomNumberGenerator.Create()) rng.GetBytes(bytes);
            return bytes;
        }

        private static byte[] Slice(byte[] source, int offset, int length)
        {
            var result = new byte[length];
            Buffer.BlockCopy(source, offset, result, 0, length);
            return result;
        }
    }
}
