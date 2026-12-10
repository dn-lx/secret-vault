using System;
using System.IO;
using System.Linq;
using System.Security.Cryptography;
using System.Text;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Interop;
using Microsoft.Win32;
using KeyVault.Core;

namespace KeyVault.App
{
    public sealed class EntryItem
    {
        public Entry Entry { get; set; }
        public string Name { get { return Entry.Name; } }

        public string Subtitle
        {
            get
            {
                string type = Entry.Type == EntryType.Password ? "Password" : "API key";
                return string.IsNullOrEmpty(Entry.Username) ? type : type + " · " + Entry.Username;
            }
        }

        // Used by screen readers.
        public override string ToString() { return Entry.Name; }
    }

    internal sealed class MainWindow
    {
        private const string HiddenSecret = "••••••••••••";

        public Window Window { get; private set; }

        private readonly Vault vault;
        private readonly ClipboardGuard clipboard = new ClipboardGuard();
        private Entry selected;
        private Entry editing;
        private bool revealed;

        private readonly Grid mainArea, lockPanel;
        private readonly ListBox entryList;
        private readonly TextBox searchBox, viewUsername, viewSecret, viewNotes, editName, editUsername, editSecretPlain, editNotes;
        private readonly PasswordBox editSecretHidden;
        private readonly ComboBox editType;
        private readonly CheckBox editShowSecret, helloCheck;
        private readonly TextBlock searchHint, emptyTitle, emptyText, viewName, viewType, editTitle, editError, statusText, lockMessage;
        private readonly Button addButton, backupButton, restoreButton, exportButton, copyUserButton, copySecretButton,
            revealButton, editButton, deleteButton, saveButton, cancelButton, unlockButton;
        private readonly FrameworkElement emptyPanel, viewPanel, editPanel;

        public MainWindow(Vault vault)
        {
            this.vault = vault;
            Window = (Window)Xaml.Load("MainWindow.xaml");

            mainArea = Find<Grid>("MainArea");
            lockPanel = Find<Grid>("LockPanel");
            entryList = Find<ListBox>("EntryList");
            searchBox = Find<TextBox>("SearchBox");
            searchHint = Find<TextBlock>("SearchHint");
            emptyPanel = Find<FrameworkElement>("EmptyPanel");
            emptyTitle = Find<TextBlock>("EmptyTitle");
            emptyText = Find<TextBlock>("EmptyText");
            viewPanel = Find<FrameworkElement>("ViewPanel");
            viewName = Find<TextBlock>("ViewName");
            viewType = Find<TextBlock>("ViewType");
            viewUsername = Find<TextBox>("ViewUsername");
            viewSecret = Find<TextBox>("ViewSecret");
            viewNotes = Find<TextBox>("ViewNotes");
            editPanel = Find<FrameworkElement>("EditPanel");
            editTitle = Find<TextBlock>("EditTitle");
            editName = Find<TextBox>("EditName");
            editType = Find<ComboBox>("EditType");
            editUsername = Find<TextBox>("EditUsername");
            editSecretHidden = Find<PasswordBox>("EditSecretHidden");
            editSecretPlain = Find<TextBox>("EditSecretPlain");
            editShowSecret = Find<CheckBox>("EditShowSecret");
            editNotes = Find<TextBox>("EditNotes");
            editError = Find<TextBlock>("EditError");
            statusText = Find<TextBlock>("StatusText");
            lockMessage = Find<TextBlock>("LockMessage");
            addButton = Find<Button>("AddButton");
            backupButton = Find<Button>("BackupButton");
            restoreButton = Find<Button>("RestoreButton");
            exportButton = Find<Button>("ExportButton");
            helloCheck = Find<CheckBox>("HelloCheck");
            copyUserButton = Find<Button>("CopyUserButton");
            copySecretButton = Find<Button>("CopySecretButton");
            revealButton = Find<Button>("RevealButton");
            editButton = Find<Button>("EditButton");
            deleteButton = Find<Button>("DeleteButton");
            saveButton = Find<Button>("SaveButton");
            cancelButton = Find<Button>("CancelButton");
            unlockButton = Find<Button>("UnlockButton");

            searchBox.TextChanged += (s, e) =>
            {
                searchHint.Visibility = searchBox.Text.Length == 0 ? Visibility.Visible : Visibility.Collapsed;
                RefreshList(selected == null ? null : selected.Id);
            };
            entryList.SelectionChanged += (s, e) =>
            {
                var item = entryList.SelectedItem as EntryItem;
                ShowEntry(item == null ? null : item.Entry);
            };
            addButton.Click += (s, e) => BeginEdit(null);
            editButton.Click += (s, e) => BeginEdit(selected);
            deleteButton.Click += (s, e) => Guard(DeleteSelected);
            saveButton.Click += (s, e) => Guard(SaveEdit);
            cancelButton.Click += (s, e) => EndEdit(selected == null ? null : selected.Id);
            editShowSecret.Checked += (s, e) => ToggleEditSecret();
            editShowSecret.Unchecked += (s, e) => ToggleEditSecret();
            revealButton.Click += (s, e) => { revealed = !revealed; RenderSecret(); };
            copySecretButton.Click += (s, e) => CopySecret();
            copyUserButton.Click += (s, e) => CopyUser();
            backupButton.Click += (s, e) => Guard(BackUp);
            restoreButton.Click += (s, e) => Guard(Restore);
            exportButton.Click += (s, e) => Guard(ExportEnv);
            helloCheck.Click += async (s, e) => await ChangeHelloSetting();
            unlockButton.Click += async (s, e) => await Unlock();
            clipboard.Cleared += () => Status("Clipboard cleared.");
            Window.PreviewKeyDown += OnKeyDown;
            Window.Closing += (s, e) => clipboard.ClearIfOurs();
            Window.Loaded += async (s, e) => await OnLoaded();

            if (vault.RequireWindowsHello) ShowLock(true);
            else RefreshList(null);
            Status("Encrypted for your Windows account on this PC. Use “Back up” to keep a copy or move to another PC.");
        }

        private T Find<T>(string name) where T : class
        {
            var element = Window.FindName(name) as T;
            if (element == null) throw new InvalidOperationException("Missing UI element " + name);
            return element;
        }

        // ---- Lock ----

        private async Task OnLoaded()
        {
            bool available = await WindowsHello.IsAvailable();
            helloCheck.IsChecked = vault.RequireWindowsHello;
            if (!available && !vault.RequireWindowsHello)
            {
                helloCheck.IsEnabled = false;
                helloCheck.ToolTip = "Set up Windows Hello (PIN, face or fingerprint) in Windows Settings first.";
            }
            if (vault.RequireWindowsHello) await Unlock();
        }

        private void ShowLock(bool locked)
        {
            lockPanel.Visibility = locked ? Visibility.Visible : Visibility.Collapsed;
            mainArea.Visibility = locked ? Visibility.Collapsed : Visibility.Visible;
        }

        private async Task Unlock()
        {
            unlockButton.IsEnabled = false;
            try
            {
                if (!await WindowsHello.IsAvailable())
                {
                    // The lock is a convenience gate; if Hello was removed, do not strand the user.
                    OpenAfterUnlock();
                    Status("Windows Hello is not set up on this PC any more, so the start lock was skipped.");
                }
                else if (await WindowsHello.Verify(Handle, "Unlock Key Vault"))
                {
                    OpenAfterUnlock();
                }
                else
                {
                    lockMessage.Text = "Windows Hello did not confirm you. Try again.";
                }
            }
            catch (Exception ex)
            {
                lockMessage.Text = "Windows Hello failed: " + ex.Message;
            }
            finally
            {
                unlockButton.IsEnabled = true;
            }
        }

        private void OpenAfterUnlock()
        {
            ShowLock(false);
            RefreshList(null);
        }

        private async Task ChangeHelloSetting()
        {
            bool wanted = helloCheck.IsChecked == true;
            helloCheck.IsEnabled = false;
            try
            {
                bool available = await WindowsHello.IsAvailable();
                // Confirm before changing in either direction. Turning it off is allowed if Hello is gone.
                bool confirmed = available ? await WindowsHello.Verify(Handle, "Change the Key Vault start lock") : !wanted;
                if (confirmed)
                {
                    vault.RequireWindowsHello = wanted;
                    Status(wanted ? "Key Vault will ask for Windows Hello when it starts." : "Start lock turned off.");
                }
                else
                {
                    Status("Windows Hello did not confirm you. Nothing changed.");
                }
            }
            catch (Exception ex)
            {
                ShowError("Windows Hello failed: " + ex.Message);
            }
            finally
            {
                helloCheck.IsChecked = vault.RequireWindowsHello;
                helloCheck.IsEnabled = true;
            }
        }

        private IntPtr Handle { get { return new WindowInteropHelper(Window).Handle; } }

        // ---- List and details ----

        private void RefreshList(string selectId)
        {
            var items = vault.Search(searchBox.Text).Select(e => new EntryItem { Entry = e }).ToList();
            entryList.ItemsSource = items;
            entryList.SelectedItem = items.FirstOrDefault(i => i.Entry.Id == selectId);
            if (entryList.SelectedItem == null) ShowEntry(null);
            else entryList.ScrollIntoView(entryList.SelectedItem);
        }

        private void ShowEntry(Entry entry)
        {
            selected = entry;
            revealed = false;
            editPanel.Visibility = Visibility.Collapsed;
            viewPanel.Visibility = entry == null ? Visibility.Collapsed : Visibility.Visible;
            emptyPanel.Visibility = entry == null ? Visibility.Visible : Visibility.Collapsed;

            if (entry == null)
            {
                bool empty = vault.Count == 0;
                bool noMatch = !empty && entryList.Items.Count == 0;
                emptyTitle.Text = empty ? "Your vault is empty" : noMatch ? "No matches" : "Select an entry";
                emptyText.Text = empty
                    ? "Choose “New entry” to store your first API key or password."
                    : noMatch ? "Nothing matches your search." : "Pick one from the list to view or copy it.";
                viewSecret.Text = viewUsername.Text = viewNotes.Text = "";
                return;
            }

            viewName.Text = entry.Name;
            viewType.Text = entry.Type == EntryType.Password ? "Password" : "API key";
            viewUsername.Text = entry.Username;
            viewNotes.Text = entry.Notes;
            copyUserButton.IsEnabled = !string.IsNullOrEmpty(entry.Username);
            copySecretButton.IsEnabled = !string.IsNullOrEmpty(entry.Secret);
            RenderSecret();
        }

        private void RenderSecret()
        {
            if (selected == null) return;
            viewSecret.Text = string.IsNullOrEmpty(selected.Secret) ? "" : revealed ? selected.Secret : HiddenSecret;
            revealButton.Content = revealed ? "Hide" : "Show";
        }

        private void CopySecret()
        {
            if (selected == null || string.IsNullOrEmpty(selected.Secret)) return;
            Status(clipboard.CopySecret(selected.Secret)
                ? "Secret copied. The clipboard will be cleared in " + ClipboardGuard.ClearAfterSeconds + " seconds."
                : "Another program is using the clipboard. Try again.");
        }

        private void CopyUser()
        {
            if (selected == null || string.IsNullOrEmpty(selected.Username)) return;
            Status(clipboard.CopyPlain(selected.Username) ? "User name copied." : "Another program is using the clipboard. Try again.");
        }

        // ---- Editing ----

        private void BeginEdit(Entry entry)
        {
            editing = entry == null ? new Entry { Type = EntryType.ApiKey } : entry.Clone();
            editTitle.Text = entry == null ? "New entry" : "Edit entry";
            editName.Text = editing.Name ?? "";
            editType.SelectedIndex = editing.Type == EntryType.Password ? 1 : 0;
            editUsername.Text = editing.Username ?? "";
            editNotes.Text = editing.Notes ?? "";
            editShowSecret.IsChecked = false;
            editSecretHidden.Password = editing.Secret ?? "";
            editSecretPlain.Text = "";
            editSecretHidden.Visibility = Visibility.Visible;
            editSecretPlain.Visibility = Visibility.Collapsed;
            editError.Visibility = Visibility.Collapsed;

            viewSecret.Text = "";
            viewPanel.Visibility = Visibility.Collapsed;
            emptyPanel.Visibility = Visibility.Collapsed;
            editPanel.Visibility = Visibility.Visible;
            SetBrowsingEnabled(false);
            editName.Focus();
        }

        private string EditedSecret
        {
            get { return editShowSecret.IsChecked == true ? editSecretPlain.Text : editSecretHidden.Password; }
        }

        private void ToggleEditSecret()
        {
            bool show = editShowSecret.IsChecked == true;
            if (show) editSecretPlain.Text = editSecretHidden.Password;
            else
            {
                editSecretHidden.Password = editSecretPlain.Text;
                editSecretPlain.Text = "";
            }
            editSecretPlain.Visibility = show ? Visibility.Visible : Visibility.Collapsed;
            editSecretHidden.Visibility = show ? Visibility.Collapsed : Visibility.Visible;
        }

        private void SaveEdit()
        {
            if (editName.Text.Trim().Length == 0)
            {
                editError.Text = "Please give the entry a name.";
                editError.Visibility = Visibility.Visible;
                editName.Focus();
                return;
            }

            editing.Name = editName.Text;
            editing.Type = editType.SelectedIndex == 1 ? EntryType.Password : EntryType.ApiKey;
            editing.Username = editUsername.Text;
            editing.Secret = EditedSecret;
            editing.Notes = editNotes.Text;

            string id = editing.Id;
            if (id == null) id = vault.Add(editing).Id;
            else vault.Update(editing);

            searchBox.Text = "";
            EndEdit(id);
            Status("Saved.");
        }

        private void EndEdit(string selectId)
        {
            editing = null;
            editSecretHidden.Password = "";
            editSecretPlain.Text = "";
            SetBrowsingEnabled(true);
            RefreshList(selectId);
        }

        private void SetBrowsingEnabled(bool enabled)
        {
            entryList.IsEnabled = searchBox.IsEnabled = addButton.IsEnabled =
                backupButton.IsEnabled = restoreButton.IsEnabled = exportButton.IsEnabled = enabled;
        }

        private void DeleteSelected()
        {
            if (selected == null) return;
            var answer = MessageBox.Show(Window, "Delete “" + selected.Name + "”?\n\nThis cannot be undone.",
                "Delete entry", MessageBoxButton.YesNo, MessageBoxImage.Warning, MessageBoxResult.No);
            if (answer != MessageBoxResult.Yes) return;
            vault.Delete(selected.Id);
            RefreshList(null);
            Status("Entry deleted.");
        }

        // ---- Backup, restore, export ----

        private void BackUp()
        {
            if (vault.Count == 0) { Status("There is nothing to back up yet."); return; }

            string password = PasswordDialog.Ask(Window, "Back up vault",
                "Choose a password for the backup file. You need it to restore. It cannot be recovered if you forget it.", true);
            if (password == null) return;

            var dialog = new SaveFileDialog
            {
                Filter = "Key Vault backup (*.kvbackup)|*.kvbackup",
                FileName = "keyvault-" + DateTime.Now.ToString("yyyy-MM-dd") + ".kvbackup",
                DefaultExt = ".kvbackup"
            };
            if (dialog.ShowDialog(Window) != true) return;

            Busy(() => File.WriteAllBytes(dialog.FileName, BackupFile.Create(vault.Snapshot(), password)));
            Status("Encrypted backup saved: " + dialog.FileName);
        }

        private void Restore()
        {
            var dialog = new OpenFileDialog { Filter = "Key Vault backup (*.kvbackup)|*.kvbackup|All files (*.*)|*.*" };
            if (dialog.ShowDialog(Window) != true) return;
            if (new FileInfo(dialog.FileName).Length > 50 * 1024 * 1024)
                throw new VaultException("This is not a Key Vault backup file.");

            string password = PasswordDialog.Ask(Window, "Restore backup", "Enter the password of this backup file.", false);
            if (password == null) return;

            VaultData data = null;
            Busy(() => data = BackupFile.Open(File.ReadAllBytes(dialog.FileName), password));
            MergeResult result = vault.Merge(data.Entries);
            searchBox.Text = "";
            RefreshList(null);
            Status("Restore finished: " + result.Added + " added, " + result.Updated + " updated, " + result.Unchanged + " already up to date.");
        }

        private void ExportEnv()
        {
            var entries = vault.Search("");
            int count = entries.Count(e => e.Type == EntryType.ApiKey);
            if (count == 0) { Status("There are no API key entries to export."); return; }

            var answer = MessageBox.Show(Window,
                "The .env file is NOT encrypted. Anyone and any program that can open it can read your keys.\n\n" +
                "Delete it when you are done, and never commit it to git or send it to anyone.\n\n" +
                "Export " + count + " API key(s)? Passwords are not included.",
                "Export unencrypted file", MessageBoxButton.YesNo, MessageBoxImage.Warning, MessageBoxResult.No);
            if (answer != MessageBoxResult.Yes) return;

            var dialog = new SaveFileDialog { Filter = "Environment file (*.env)|*.env|All files (*.*)|*.*", FileName = "keys.env" };
            if (dialog.ShowDialog(Window) != true) return;
            File.WriteAllText(dialog.FileName, EnvExport.Build(entries), new UTF8Encoding(false));
            Status("Exported UNENCRYPTED file: " + dialog.FileName);
        }

        // ---- Helpers ----

        private void OnKeyDown(object sender, KeyEventArgs e)
        {
            if (lockPanel.Visibility == Visibility.Visible) return;
            bool ctrl = (Keyboard.Modifiers & ModifierKeys.Control) != 0;
            if (editing == null && ctrl && e.Key == Key.F) { searchBox.Focus(); searchBox.SelectAll(); e.Handled = true; }
            else if (editing == null && ctrl && e.Key == Key.N) { BeginEdit(null); e.Handled = true; }
            else if (editing != null && ctrl && e.Key == Key.S) { Guard(SaveEdit); e.Handled = true; }
            else if (editing != null && e.Key == Key.Escape && !editType.IsDropDownOpen) { EndEdit(selected == null ? null : selected.Id); e.Handled = true; }
        }

        private void Busy(Action action)
        {
            Mouse.OverrideCursor = Cursors.Wait;
            try { action(); }
            finally { Mouse.OverrideCursor = null; }
        }

        private void Guard(Action action)
        {
            try { action(); }
            catch (VaultException ex) { ShowError(ex.Message); }
            catch (IOException ex) { ShowError(ex.Message); }
            catch (UnauthorizedAccessException ex) { ShowError(ex.Message); }
            catch (CryptographicException ex) { ShowError(ex.Message); }
        }

        private void ShowError(string message)
        {
            MessageBox.Show(Window, message, "Key Vault", MessageBoxButton.OK, MessageBoxImage.Error);
        }

        private void Status(string text)
        {
            statusText.Text = text;
            statusText.ToolTip = text;
        }
    }
}
