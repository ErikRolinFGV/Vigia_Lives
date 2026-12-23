"""Processo vivo nesta maquina? Usado pelo servico e pela API (so stdlib)."""
import os
import sys


def sem_economia():
    """
    Tira este processo do modo de eficiencia do Windows 11 (EcoQoS). Ligada
    pela tarefa do Windows (collector/ligar.py), a Lively rodava 5,6 vezes
    mais devagar: o sistema poe o processo sem janela em nucleo lento. Medido
    em 22/12/2026: a mesma conta, 0,75 s na tarefa, 0,13 s depois disto. A API,
    o servico e cada coletor chamam ao subir. Fora do Windows nao faz nada.
    """
    if sys.platform != "win32":
        return False
    try:
        import ctypes
        from ctypes import wintypes

        class Estado(ctypes.Structure):  # PROCESS_POWER_THROTTLING_STATE
            _fields_ = [("Version", wintypes.ULONG), ("ControlMask", wintypes.ULONG), ("StateMask", wintypes.ULONG)]

        k = ctypes.WinDLL("kernel32", use_last_error=True)
        k.GetCurrentProcess.restype = wintypes.HANDLE
        k.SetProcessInformation.argtypes = [wintypes.HANDLE, ctypes.c_int, ctypes.c_void_p, wintypes.DWORD]
        # velocidade de execucao sob controle do processo (0x1) e desligada (0)
        e = Estado(1, 0x1, 0x0)
        return bool(k.SetProcessInformation(k.GetCurrentProcess(), 4, ctypes.byref(e), ctypes.sizeof(e)))  # ProcessPowerThrottling
    except Exception:
        return False


def vivo(pid) -> bool:
    """Na duvida (sem pid, sem permissao), responde que sim."""
    if not pid:
        return True
    if sys.platform == "win32":
        import ctypes
        k = ctypes.windll.kernel32
        h = k.OpenProcess(0x1000, False, int(pid))  # PROCESS_QUERY_LIMITED_INFORMATION
        if not h:
            return False
        codigo = ctypes.c_ulong()
        ok = k.GetExitCodeProcess(h, ctypes.byref(codigo))
        k.CloseHandle(h)
        return not ok or codigo.value == 259  # STILL_ACTIVE
    try:
        os.kill(int(pid), 0)
    except ProcessLookupError:
        return False
    except PermissionError:
        pass
    return True
