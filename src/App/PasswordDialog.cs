using System.Windows;
using System.Windows.Controls;
using KeyVault.Core;

namespace KeyVault.App
{
    internal static class PasswordDialog
    {
        /// <summary>Returns null if cancelled. With choosing=true the password is entered twice and length-checked.</summary>
        public static string Ask(Window owner, string title, string message, bool choosing)
        {
            var window = (Window)Xaml.Load("PasswordDialog.xaml");
            window.Owner = owner;
            window.Title = title;
            ((TextBlock)window.FindName("Message")).Text = message;
            var first = (PasswordBox)window.FindName("First");
            var second = (PasswordBox)window.FindName("Second");
            var error = (TextBlock)window.FindName("Error");
            if (!choosing) ((FrameworkElement)window.FindName("ConfirmGroup")).Visibility = Visibility.Collapsed;

            ((Button)window.FindName("Ok")).Click += (s, e) =>
            {
                string problem = null;
                if (choosing && first.Password.Length < BackupFile.MinPasswordLength)
                    problem = "Use at least " + BackupFile.MinPasswordLength + " characters.";
                else if (choosing && first.Password != second.Password)
                    problem = "The two passwords do not match.";

                if (problem == null) window.DialogResult = true;
                else { error.Text = problem; error.Visibility = Visibility.Visible; }
            };
            window.Loaded += (s, e) => first.Focus();

            return window.ShowDialog() == true ? first.Password : null;
        }
    }
}
