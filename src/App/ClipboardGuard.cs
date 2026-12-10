using System;
using System.IO;
using System.Runtime.InteropServices;
using System.Windows;
using System.Windows.Threading;

namespace KeyVault.App
{
    /// <summary>Copies secrets without adding them to clipboard history or cloud sync, and clears them afterwards.</summary>
    internal sealed class ClipboardGuard
    {
        public const int ClearAfterSeconds = 30;

        private readonly DispatcherTimer timer = new DispatcherTimer { Interval = TimeSpan.FromSeconds(ClearAfterSeconds) };
        private string pending;

        public event Action Cleared;

        public ClipboardGuard()
        {
            timer.Tick += (s, e) =>
            {
                if (ClearIfOurs() && Cleared != null) Cleared();
            };
        }

        public bool CopySecret(string secret)
        {
            var data = new DataObject();
            data.SetData(DataFormats.UnicodeText, secret);
            // Windows clipboard formats that opt out of history (Win+V), cloud clipboard and monitors.
            data.SetData("ExcludeClipboardContentFromMonitorProcessing", new MemoryStream(new byte[4]));
            data.SetData("CanIncludeInClipboardHistory", new MemoryStream(new byte[4]));
            data.SetData("CanUploadToCloudClipboard", new MemoryStream(new byte[4]));

            if (!TryClipboard(() => Clipboard.SetDataObject(data, true))) return false;
            pending = secret;
            timer.Stop();
            timer.Start();
            return true;
        }

        public bool CopyPlain(string text)
        {
            return TryClipboard(() => Clipboard.SetDataObject(text, true));
        }

        /// <summary>
        /// Clears the clipboard if it still holds the secret we put there. Returns true if it was cleared.
        /// If the clipboard is busy the timer keeps running and tries again.
        /// </summary>
        public bool ClearIfOurs()
        {
            if (pending == null) { timer.Stop(); return false; }

            bool ours = false;
            if (!TryClipboard(() => ours = Clipboard.ContainsText() && Clipboard.GetText() == pending)) return false;
            if (ours && !TryClipboard(Clipboard.Clear)) return false;

            pending = null;
            timer.Stop();
            return ours;
        }

        private static bool TryClipboard(Action action)
        {
            for (int attempt = 0; attempt < 5; attempt++)
            {
                try { action(); return true; }
                catch (COMException) { System.Threading.Thread.Sleep(50); }
            }
            return false;
        }
    }
}
