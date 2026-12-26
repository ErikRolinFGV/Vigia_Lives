"""
Copia do banco, segura com o servico e os coletores gravando.

    python -m collector.backup                    # data/backups/lives-AAAA-MM-DD.db
    python -m collector.backup --para copia.db    # num arquivo escolhido
    python -m collector.backup --manter 7         # apaga as diarias mais velhas
    python -m collector.backup --enviar           # e leva a copia para fora da maquina

Usa a API de backup do SQLite: copiar o arquivo lives.db direto, com o
banco em uso, pode pegar uma pagina pela metade e as alteracoes que ainda
estao no -wal. E o que leva o banco do PC para o servidor
(deploy/README.md). A copia diaria e o servico que faz (collector/servico.py),
no PC e no servidor.
"""
import argparse
import gzip
import os
import shlex
import shutil
import sqlite3
import subprocess
import sys
from datetime import date
from pathlib import Path

try:  # instalado como pacote
    from . import config
except ImportError:  # rodando o arquivo direto
    import config

PASTA = config.RAIZ / "data" / "backups"


def copiar(destino: Path) -> Path:
    destino.parent.mkdir(parents=True, exist_ok=True)
    tmp = destino.with_suffix(destino.suffix + ".parcial")
    origem = sqlite3.connect(f"file:{config.CAMINHO_DB}?mode=ro", uri=True, timeout=60)
    alvo = sqlite3.connect(tmp)
    try:
        # em blocos, soltando o banco entre eles: um coletor nao espera
        origem.backup(alvo, pages=256, sleep=0.05)
        ok = alvo.execute("PRAGMA integrity_check").fetchone()[0]
        if ok != "ok":
            raise RuntimeError(f"copia com defeito: {ok}")
    finally:
        alvo.close()
        origem.close()
    tmp.replace(destino)
    return destino


def limpar(manter: int):
    """Apaga as copias diarias alem das `manter` mais novas."""
    diarias = sorted(PASTA.glob("lives-????-??-??.db"))
    for velha in diarias[:-manter] if manter > 0 else []:
        velha.unlink()


def enviar(arquivo: Path) -> float:
    """
    Leva a copia para fora da maquina com o comando de LIVELY_BACKUP_ENVIAR
    (deploy/README.md, "Copias do banco"). Comprime antes: 519 MB viraram
    208 MB em 6 s (26/12/2026). O comando recebe o .gz no lugar de {arquivo}
    (ou no fim, se nao houver {arquivo}); o .gz sai daqui depois. Devolve os
    MB enviados. Comando que sai com erro levanta, com o fim do que ele disse.
    """
    for velho in PASTA.glob("lives-*.db.gz"):  # sobra de um envio interrompido
        velho.unlink(missing_ok=True)
    gz = arquivo.with_name(arquivo.name + ".gz")
    try:
        with open(arquivo, "rb") as f, gzip.open(gz, "wb", compresslevel=1) as g:
            shutil.copyfileobj(f, g, 1 << 20)
        cmd = config.BACKUP_ENVIAR
        if os.name == "nt":  # o Windows recebe a linha de comando inteira
            alvo = f'"{gz}"'
            args = cmd.replace("{arquivo}", alvo) if "{arquivo}" in cmd else f"{cmd} {alvo}"
        else:
            args = shlex.split(cmd)
            if any("{arquivo}" in x for x in args):
                args = [x.replace("{arquivo}", str(gz)) for x in args]
            else:
                args.append(str(gz))
        r = subprocess.run(args, capture_output=True, text=True, errors="replace", timeout=3600)
        if r.returncode != 0:
            raise RuntimeError(f"o envio saiu com {r.returncode}: {(r.stderr or r.stdout).strip()[-500:]}")
        return gz.stat().st_size / 1e6
    finally:
        gz.unlink(missing_ok=True)


def main():
    p = argparse.ArgumentParser(description="Copia segura do banco da Lively")
    p.add_argument("--para", type=Path, help="arquivo de destino (padrao: data/backups/lives-<data>.db)")
    p.add_argument("--manter", type=int, default=0, help="copias diarias a manter (0 = nao apaga nenhuma)")
    p.add_argument("--enviar", action="store_true", help="leva a copia para fora da maquina (LIVELY_BACKUP_ENVIAR)")
    a = p.parse_args()
    if not config.CAMINHO_DB.exists():
        sys.exit(f"banco nao encontrado: {config.CAMINHO_DB}")
    if a.enviar and not config.BACKUP_ENVIAR:
        sys.exit("LIVELY_BACKUP_ENVIAR nao esta no .env (deploy/README.md, \"Copias do banco\")")
    destino = copiar(a.para or PASTA / f"lives-{date.today().isoformat()}.db")
    if not a.para and a.manter:
        limpar(a.manter)
    print(f"copia em {destino} ({destino.stat().st_size / 1e6:.1f} MB)")
    if a.enviar:
        print(f"enviada para fora da maquina ({enviar(destino):.0f} MB comprimida)")


if __name__ == "__main__":
    main()
