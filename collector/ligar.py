"""
Liga a Lively no PC: a API e, se estava ligado, o servico de coleta.

    python -m collector.ligar        # o que a tarefa "Lively" do Windows roda ao entrar

Sem isso, cada reinicio do PC deixava a Lively parada ate alguem ligar: em
dezembro, quatro jogos comecaram a ser acompanhados de 49 min a 3,5 h depois
do inicio (22/12/2026).

O que ja esta de pe fica como esta. O servico so sobe se estava ligado quando o
PC desligou: quem o desligou pela interface (encerrado_em gravado) decidiu
deixar desligado. Sobe pelo mesmo caminho do botao (collector.lancar).

A tarefa (PowerShell, na pasta do repositorio, sem precisar de administrador):

    $u = "$env:USERDOMAIN\\$env:USERNAME"
    $a = New-ScheduledTaskAction -Execute "$PWD\\.venv\\Scripts\\pythonw.exe" -Argument '-m collector.ligar' -WorkingDirectory $PWD
    $g = New-ScheduledTaskTrigger -AtLogOn -User $u; $g.Delay = 'PT1M'
    $c = New-ScheduledTaskSettingsSet -Priority 4 -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable -ExecutionTimeLimit (New-TimeSpan -Minutes 10)
    Register-ScheduledTask -TaskName Lively -Action $a -Trigger $g -Settings $c -Principal (New-ScheduledTaskPrincipal -UserId $u -LogonType Interactive)

Prioridade 4: a padrao da tarefa (7) deixava a Lively abaixo do normal. E o
Windows poe o processo da tarefa em modo de eficiencia: a API, o servico e os
coletores saem dele ao subir (processo.sem_economia).
"""
import os
import subprocess
import sys
import time
import urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path

try:  # instalado como pacote
    from . import config, db, processo, yt
except ImportError:  # rodando o arquivo direto
    import config
    import db
    import processo
    import yt

PORTA = int(os.environ.get("LIVELY_PORTA", "8000"))
DADOS = config.RAIZ / "data"
BATIMENTO_MAX = timedelta(minutes=5)   # o mesmo de api/routers/operacao.py
# o Agendador de Tarefas roda em prioridade abaixo do normal e os filhos herdam:
# a API respondia 4x mais devagar (22/12). A tarefa usa prioridade 4 e, por
# garantia, a API e o servico sobem pedindo a normal.
NORMAL = getattr(subprocess, "NORMAL_PRIORITY_CLASS", 0)


def _python():
    """python.exe (de console) ao lado do interpretador atual, que na tarefa e o pythonw.exe."""
    exe = Path(sys.executable)
    alt = exe.with_name("python.exe")
    return str(alt if exe.name.lower() == "pythonw.exe" and alt.exists() else exe)


def _escrever(msg):
    with open(DADOS / "lively.log", "a", encoding="utf-8") as f:
        f.write(f"{msg}\n")


def api_de_pe():
    try:
        with urllib.request.urlopen(f"http://127.0.0.1:{PORTA}/", timeout=5) as r:
            return r.status == 200
    except Exception:
        return False


def ligar_api():
    flags = getattr(subprocess, "CREATE_NO_WINDOW", 0) | getattr(subprocess, "CREATE_NEW_PROCESS_GROUP", 0) | NORMAL
    with open(DADOS / "api.log", "a", encoding="utf-8") as out, open(DADOS / "api.err.log", "a", encoding="utf-8") as err:
        subprocess.Popen([_python(), "-m", "api.main"], cwd=str(config.RAIZ), stdout=out, stderr=err,
                         stdin=subprocess.DEVNULL, creationflags=flags,
                         env={**os.environ, "PYTHONIOENCODING": "utf-8"})
    for _ in range(60):
        time.sleep(1)
        if api_de_pe():
            return True
    return False


def _batimento(con):
    return con.execute("SELECT ultimo_ciclo, encerrado_em, pid FROM servico_batimento WHERE id = 1").fetchone()


def servico_de_pe(b):
    if not b or b["encerrado_em"]:
        return False
    t = yt.parse_ts(b["ultimo_ciclo"])
    return bool(t and datetime.now(timezone.utc) - t <= BATIMENTO_MAX and processo.vivo(b["pid"]))


def ligar_servico(con):
    con.execute("UPDATE servico_batimento SET parar_pedido_em = NULL WHERE id = 1")
    con.commit()
    _escrever(f"\n--- ligado ao entrar no Windows em {db.agora()} ---")
    r = subprocess.run([_python(), "-m", "collector.lancar", str(DADOS / "lively.log")], cwd=str(config.RAIZ),
                       capture_output=True, text=True, timeout=30,
                       creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0) | NORMAL)
    if r.returncode != 0 or not r.stdout.strip().isdigit():
        raise RuntimeError((r.stderr or r.stdout).strip()[-300:])
    return int(r.stdout.strip())


def main():
    DADOS.mkdir(parents=True, exist_ok=True)
    if not api_de_pe():
        if not ligar_api():
            _escrever(f"[ligar] a API nao respondeu depois de ligar ({db.agora()}); veja data/api.err.log")
    con = db.conectar()
    try:
        b = _batimento(con)
        if servico_de_pe(b):
            return
        if b and b["encerrado_em"]:
            _escrever(f"[ligar] servico desligado pela interface em {b['encerrado_em']}: fica desligado")
            return
        if not config.API_KEY:
            _escrever("[ligar] YT_API_KEY nao configurada no .env: o servico nao liga")
            return
        try:
            ligar_servico(con)
        except Exception as e:
            _escrever(f"[ligar] o servico nao ligou: {e}")
    finally:
        con.close()


if __name__ == "__main__":
    main()
