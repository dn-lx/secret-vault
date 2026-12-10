using System;
using System.Runtime.InteropServices;
using System.Runtime.InteropServices.WindowsRuntime;
using System.Threading.Tasks;
using Windows.Foundation;
using Windows.Security.Credentials.UI;

namespace KeyVault.App
{
    /// <summary>
    /// Asks Windows to confirm the user (face, fingerprint or PIN). This gates the app window;
    /// the encryption itself is tied to the Windows account, not to this prompt.
    /// </summary>
    internal static class WindowsHello
    {
        // Desktop apps must pass their window handle so the prompt appears in front of it.
        [ComImport, Guid("39E050C3-4E74-441A-8DC0-B81104DF949C"), InterfaceType(ComInterfaceType.InterfaceIsIInspectable)]
        private interface IUserConsentVerifierInterop
        {
            IAsyncOperation<UserConsentVerificationResult> RequestVerificationForWindowAsync(
                IntPtr appWindow, [MarshalAs(UnmanagedType.HString)] string message, [In] ref Guid riid);
        }

        public static async Task<bool> IsAvailable()
        {
            try
            {
                return await Await(UserConsentVerifier.CheckAvailabilityAsync()) == UserConsentVerifierAvailability.Available;
            }
            catch (Exception)
            {
                return false;
            }
        }

        public static async Task<bool> Verify(IntPtr window, string message)
        {
            return await Await(Request(window, message)) == UserConsentVerificationResult.Verified;
        }

        // The usual AsTask() helper needs Windows SDK metadata, which the build does not require.
        private static Task<T> Await<T>(IAsyncOperation<T> operation)
        {
            var result = new TaskCompletionSource<T>();
            operation.Completed = (finished, status) =>
            {
                if (status == AsyncStatus.Completed) result.TrySetResult(finished.GetResults());
                else if (status == AsyncStatus.Error) result.TrySetException(finished.ErrorCode);
                else result.TrySetCanceled();
            };
            return result.Task;
        }

        private static IAsyncOperation<UserConsentVerificationResult> Request(IntPtr window, string message)
        {
            var interop = (IUserConsentVerifierInterop)WindowsRuntimeMarshal.GetActivationFactory(typeof(UserConsentVerifier));
            Guid iid = typeof(IAsyncOperation<UserConsentVerificationResult>).GUID;
            return interop.RequestVerificationForWindowAsync(window, message, ref iid);
        }
    }
}
