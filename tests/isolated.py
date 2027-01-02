"""Runs a command in a window station of its own: a separate clipboard, and no windows on your screen.

    python tests/isolated.py node tests/e2e.mjs

Other programs on a desktop in use change the clipboard too, which makes the copy tests fail now and then.
The command and everything it starts end after 10 minutes (ISOLATED_TIMEOUT, in seconds) or with this script.
"""
import ctypes
import msvcrt
import os
import subprocess
import sys
import tempfile
from ctypes import wintypes as w

WINSTA_ALL, DESKTOP_ALL = 0x000F037F, 0x000F01FF
UOI_NAME, STARTF_USESTDHANDLES, CREATE_NO_WINDOW, CREATE_SUSPENDED = 2, 0x100, 0x08000000, 0x4
WAIT_TIMEOUT, JOB_EXTENDED_LIMITS, KILL_ON_JOB_CLOSE = 0x102, 9, 0x2000
LIMIT = float(os.environ.get('ISOLATED_TIMEOUT', 600))


class StartupInfo(ctypes.Structure):
    _fields_ = [('cb', w.DWORD), ('reserved', w.LPWSTR), ('desktop', w.LPWSTR), ('title', w.LPWSTR),
                ('x', w.DWORD), ('y', w.DWORD), ('width', w.DWORD), ('height', w.DWORD),
                ('columns', w.DWORD), ('rows', w.DWORD), ('fill', w.DWORD), ('flags', w.DWORD),
                ('show', w.WORD), ('cb_reserved2', w.WORD), ('reserved2', ctypes.c_void_p),
                ('stdin', w.HANDLE), ('stdout', w.HANDLE), ('stderr', w.HANDLE)]


class ProcessInfo(ctypes.Structure):
    _fields_ = [('process', w.HANDLE), ('thread', w.HANDLE), ('pid', w.DWORD), ('tid', w.DWORD)]


class BasicLimits(ctypes.Structure):
    _fields_ = [('process_time', ctypes.c_int64), ('job_time', ctypes.c_int64), ('flags', w.DWORD),
                ('min_set', ctypes.c_size_t), ('max_set', ctypes.c_size_t), ('processes', w.DWORD),
                ('affinity', ctypes.c_size_t), ('priority', w.DWORD), ('scheduling', w.DWORD)]


class ExtendedLimits(ctypes.Structure):
    _fields_ = [('basic', BasicLimits), ('io', ctypes.c_uint64 * 6), ('process_memory', ctypes.c_size_t),
                ('job_memory', ctypes.c_size_t), ('peak_process', ctypes.c_size_t), ('peak_job', ctypes.c_size_t)]


user32 = ctypes.WinDLL('user32', use_last_error=True)
kernel32 = ctypes.WinDLL('kernel32', use_last_error=True)
user32.CreateWindowStationW.restype = user32.GetProcessWindowStation.restype = user32.CreateDesktopW.restype = w.HANDLE
user32.CreateWindowStationW.argtypes = [w.LPCWSTR, w.DWORD, w.DWORD, ctypes.c_void_p]
user32.CreateDesktopW.argtypes = [w.LPCWSTR, w.LPCWSTR, ctypes.c_void_p, w.DWORD, w.DWORD, ctypes.c_void_p]
user32.SetProcessWindowStation.argtypes = [w.HANDLE]
user32.GetUserObjectInformationW.argtypes = [w.HANDLE, ctypes.c_int, ctypes.c_void_p, w.DWORD, ctypes.POINTER(w.DWORD)]
kernel32.WaitForSingleObject.argtypes = [w.HANDLE, w.DWORD]
kernel32.GetExitCodeProcess.argtypes = [w.HANDLE, ctypes.POINTER(w.DWORD)]


def need(result):
    if not result:
        raise ctypes.WinError(ctypes.get_last_error())
    return result


kernel32.CreateJobObjectW.restype = w.HANDLE
kernel32.SetInformationJobObject.argtypes = [w.HANDLE, ctypes.c_int, ctypes.c_void_p, w.DWORD]
kernel32.AssignProcessToJobObject.argtypes = [w.HANDLE, w.HANDLE]
kernel32.TerminateJobObject.argtypes = [w.HANDLE, w.UINT]
kernel32.WaitForSingleObject.argtypes = [w.HANDLE, w.DWORD]
kernel32.ResumeThread.argtypes = [w.HANDLE]


def new_job():
    """Whatever is in it dies when this script does, however that happens."""
    job = need(kernel32.CreateJobObjectW(None, None))
    limits = ExtendedLimits()
    limits.basic.flags = KILL_ON_JOB_CLOSE
    need(kernel32.SetInformationJobObject(job, JOB_EXTENDED_LIMITS, ctypes.byref(limits), ctypes.sizeof(limits)))
    return job


def run(command):
    """Returns the exit code and what the command printed."""
    ours = need(user32.GetProcessWindowStation())
    station = need(user32.CreateWindowStationW(None, 0, WINSTA_ALL, None))
    name = ctypes.create_unicode_buffer(256)
    need(user32.GetUserObjectInformationW(station, UOI_NAME, name, ctypes.sizeof(name), ctypes.byref(w.DWORD())))
    need(user32.SetProcessWindowStation(station))
    try:
        need(user32.CreateDesktopW('Default', None, None, 0, DESKTOP_ALL, None))
    finally:
        user32.SetProcessWindowStation(ours)

    with tempfile.TemporaryFile() as output:
        handle = msvcrt.get_osfhandle(output.fileno())
        os.set_handle_inheritable(handle, True)
        startup = StartupInfo(desktop=name.value + '\\Default', flags=STARTF_USESTDHANDLES, stdout=handle, stderr=handle)
        startup.cb = ctypes.sizeof(startup)
        info, code = ProcessInfo(), w.DWORD()
        line = ctypes.create_unicode_buffer(subprocess.list2cmdline(command))
        job = new_job()
        # Suspended until it is in the job, so that nothing it starts can be outside.
        need(kernel32.CreateProcessW(None, line, None, None, True, CREATE_NO_WINDOW | CREATE_SUSPENDED, None, None,
                                     ctypes.byref(startup), ctypes.byref(info)))
        if not kernel32.AssignProcessToJobObject(job, info.process):
            error = ctypes.get_last_error()
            kernel32.TerminateProcess(info.process, 1)
            raise ctypes.WinError(error)
        kernel32.ResumeThread(info.thread)
        timed_out = kernel32.WaitForSingleObject(info.process, int(LIMIT * 1000)) == WAIT_TIMEOUT
        if not timed_out:
            need(kernel32.GetExitCodeProcess(info.process, ctypes.byref(code)))
        # Also ends anything the command left running.
        kernel32.TerminateJobObject(job, 1)
        output.seek(0)
        printed = output.read()
        if timed_out:
            printed += f'\nStopped after {LIMIT:g} seconds: the command and everything it started were ended.\n'.encode()
        return (1 if timed_out else code.value), printed


if __name__ == '__main__':
    if len(sys.argv) < 2:
        sys.exit(__doc__)
    exit_code, printed = run(sys.argv[1:])
    sys.stdout.buffer.write(printed)
    sys.exit(exit_code)
