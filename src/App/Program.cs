using System;
using System.IO;
using System.Reflection;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Windows;
using System.Windows.Markup;
using KeyVault.Core;

namespace KeyVault.App
{
    internal static class Xaml
    {
        public static object Load(string resourceName)
        {
            using (Stream stream = Assembly.GetExecutingAssembly().GetManifestResourceStream(resourceName))
                return XamlReader.Load(stream);
        }
    }

    internal static class Program
    {
        [STAThread]
        private static int Main(string[] args)
        {
            // --data <folder> keeps the vault somewhere else (used for testing).
            string directory = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), "KeyVault");
            if (args.Length == 2 && args[0] == "--data") directory = Path.GetFullPath(args[1]);

            var app = new Application();
            app.DispatcherUnhandledException += (s, e) =>
            {
                MessageBox.Show("Something went wrong:\n\n" + e.Exception.Message, "Key Vault", MessageBoxButton.OK, MessageBoxImage.Error);
                e.Handled = true;
            };

            // One window per vault, so two copies cannot overwrite each other's changes.
            bool first;
            using (var mutex = new Mutex(true, "Local\\KeyVault-" + Hash(directory.ToLowerInvariant()), out first))
            {
                if (!first)
                {
                    MessageBox.Show("Key Vault is already open.", "Key Vault", MessageBoxButton.OK, MessageBoxImage.Information);
                    return 0;
                }

                Vault vault;
                try
                {
                    vault = new Vault(new VaultStore(directory));
                }
                catch (Exception ex)
                {
                    MessageBox.Show(ex.Message + "\n\nNothing was changed. A previous version may exist as vault.dat.bak in the same folder.",
                        "Key Vault could not open your vault", MessageBoxButton.OK, MessageBoxImage.Error);
                    return 1;
                }

                app.Run(new MainWindow(vault).Window);
                GC.KeepAlive(mutex);
                return 0;
            }
        }

        private static string Hash(string text)
        {
            using (var sha = SHA256.Create())
                return BitConverter.ToString(sha.ComputeHash(Encoding.UTF8.GetBytes(text)), 0, 16).Replace("-", "");
        }
    }
}
