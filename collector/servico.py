"""
Servico da Lively: o processo que ninguem chama e que nao pode parar.

    lives-servico                 # roda ate Ctrl+C
    lives-servico --ciclo 30      # segundos entre ciclos (padrao 60)

Tambem sobe e para pela interface (POST /api/operacao/servico/ligar|desligar):
desligar grava um pedido no banco, e o servico sai sozinho em poucos segundos.

A cada ciclo:
  1. grava o batimento (a interface so diz "coleta de pe" se ele existir) e,
     uma vez por dia, copia o banco para data/backups (as 7 mais novas, ou
     LIVELY_BACKUPS_MANTER) e, com LIVELY_BACKUP_ENVIAR, leva a copia para
     fora da maquina
  2. le a agenda de cada canal acompanhado: a cada 5 min, ou a cada ciclo se
     uma live esta para comecar (aba /streams e de graca; a confirmacao com
     videos.list custa 1 unidade, num lote so para os canais do ciclo)
  3. sobe um coletor para cada live no ar sem coletor (todas, ou so as
     escolhidas, conforme o modo de coleta do canal)
  4. fecha coletas cujo processo morreu, para a live nao ficar "no ar"
     para sempre na interface
  5. roda os jobs vencidos de depois da live (+1 h ... +7 d)
  6. uma vez por dia, le a playlist de uploads de cada canal (comparacao)
  7. rele as lives coladas pelo link (avulsas, de canal nao acompanhado): a cada
     ciclo perto do horario, a cada 5 min no ar, a cada 30 min longe dele
  8. com LIVELY_SINAL_URL, avisa o monitor de fora que o ciclo rodou (sem
     sinal, ele manda e-mail: deploy/README.md, "Aviso de fora")

Cada coletor e um processo separado (python -m collector.collector):
se um deles cair, o servico e as outras coletas seguem. A audiencia das
coletas abertas e lida pelo servico, numa thread, num lote so por minuto
(ler_audiencias); o coletor le o chat e so le a audiencia se o lote faltar.
"""
import argparse
import os
import signal
import subprocess
import sys
import threading
import time
import urllib.request
from datetime import datetime, timedelta, timezone

try:  # instalado como pacote
    from . import backup, config, db, processo, publico, registro, report, acompanhamento, yt
except ImportError:  # rodando o arquivo direto
    import backup
    import config
    import db
    import processo
    import publico
    import registro
    import report
    import acompanhamento
    import yt

AGENDA_CADA = timedelta(minutes=5)
UPLOADS_CADA = timedelta(hours=24)
# Perto do horario marcado, a agenda e lida a cada ciclo: o chat comeca
# a existir quando a live sobe, nao quando o horario chega.
JANELA_QUENTE = timedelta(minutes=15)
ATRASO_MAX = timedelta(hours=2)

AVULSAS_LONGE = timedelta(minutes=30)

_parar = False
_avulsas_lidas_em = None
_coletores: dict[str, subprocess.Popen] = {}


def _sinal(sig, frame):
    global _parar
    _parar = True
    print("\n[lively] encerrando: os coletores em andamento continuam ate o fim de cada live")


# log("...") so na tela; log.aviso/log.erro tambem no banco (pagina Registro)
log = registro.Registro("servico")


def _agora():
    return datetime.now(timezone.utc)


def _velho(iso, idade):
    t = yt.parse_ts(iso) if iso else None
    return not t or _agora() - t > idade


def batimento(con, iniciado_em):
    con.execute(
        """INSERT INTO servico_batimento (id, iniciado_em, ultimo_ciclo, pid) VALUES (1,?,?,?)
           ON CONFLICT(id) DO UPDATE SET iniciado_em=excluded.iniciado_em,
             ultimo_ciclo=excluded.ultimo_ciclo, pid=excluded.pid, encerrado_em=NULL""",
        (iniciado_em, db.agora(), os.getpid()))
    con.commit()


def _pedido_parar(con):
    """A interface pediu para desligar?"""
    r = con.execute("SELECT parar_pedido_em FROM servico_batimento WHERE id = 1").fetchone()
    return bool(r and r[0])


def _esperar(con, segundos):
    """Dorme ate o proximo ciclo; Ctrl+C ou pedido da interface interrompem."""
    global _parar
    for i in range(segundos):
        if _parar:
            return
        if i % 5 == 0 and _pedido_parar(con):
            log("a interface pediu para desligar")
            _parar = True
            return
        time.sleep(1)


def _live_quente(con, canal_id):
    """
    Ha live agendada para comecar em breve (ou atrasada ha pouco) neste
    canal? Atrasada ha mais de ATRASO_MAX nao conta: live apagada ou que
    nunca subiu fica "agendada" no banco para sempre, e deixava o canal
    quente o dia inteiro (agenda relida a cada minuto, ~60 un./h a toa).
    """
    agora = _agora()
    limite = (agora + JANELA_QUENTE).isoformat(timespec="seconds")
    piso = (agora - ATRASO_MAX).isoformat(timespec="seconds")
    return con.execute(
        """SELECT 1 FROM live WHERE canal_id=? AND status='agendada'
           AND agendada_para IS NOT NULL AND agendada_para <= ? AND agendada_para >= ? LIMIT 1""",
        (canal_id, limite, piso)).fetchone() is not None


def ler_agendas(con):
    canais = con.execute("SELECT canal_id, nome, agenda_lida_em, uploads_lidos_em FROM canal "
                         "WHERE acompanhado = 1 AND removido_em IS NULL").fetchall()
    nome = {c["canal_id"]: c["nome"] for c in canais}
    vencidos = [c["canal_id"] for c in canais
                if _velho(c["agenda_lida_em"], AGENDA_CADA) or _live_quente(con, c["canal_id"])]
    if vencidos:
        # os canais vencidos no mesmo ciclo dividem um videos.list (1 unidade por 50 ids)
        try:
            feitos = acompanhamento.sincronizar_agendas(
                con, vencidos, avisar=log,
                falhou=lambda c, e: log.erro(f"agenda de {nome[c]} falhou, tento no próximo ciclo", e))
        except yt.ErroCota:
            raise
        except Exception as e:
            log.erro("agenda dos canais falhou, tento no próximo ciclo", e)
            feitos = {}
        for c, n in feitos.items():
            if n:
                log(f"agenda de {nome[c]}: {n} transmissões")
    for c in canais:
        if _velho(c["uploads_lidos_em"], UPLOADS_CADA):
            try:
                publico.registrar_uploads(con, c["canal_id"], max_paginas=2)
                con.execute("UPDATE canal SET uploads_lidos_em=? WHERE canal_id=?", (db.agora(), c["canal_id"]))
                con.commit()
            except yt.ErroCota:
                raise
            except Exception as e:
                log.erro(f"uploads de {c['nome']} falharam", e)


def ler_avulsas(con):
    """
    Lives coladas pelo link nao tem agenda de canal que as releia. Um lote
    so para todas (1 unidade), com a mesma pressa da agenda: perto do
    horario, todo ciclo; no ar, a cada 5 min; longe, a cada 30 min.
    """
    global _avulsas_lidas_em
    agora = _agora()
    linhas = con.execute(
        """SELECT status, agendada_para, coletar, parar_pedido_em FROM live
           WHERE avulsa = 1 AND status IN ('agendada','ao_vivo')""").fetchall()
    if not linhas:
        return
    # a que ninguem coleta (tirada da coleta, ou encerrada pela interface com o
    # video ainda no ar) so precisa saber quando acaba: entra no lote, mas nao
    # apressa a leitura. 23/12: uma radio 24 h colada em 01/12 e encerrada em
    # 02/12 fazia o lote a cada 5 min, 288 un./dia a toa.
    em_uso = [l for l in linhas if l["coletar"] != 0 and l["parar_pedido_em"] is None]
    marcadas = [yt.parse_ts(l["agendada_para"]) for l in em_uso if l["status"] == "agendada" and l["agendada_para"]]
    quente = any(t and agora - ATRASO_MAX <= t <= agora + JANELA_QUENTE for t in marcadas)
    cada = timedelta(0) if quente else AGENDA_CADA if any(l["status"] == "ao_vivo" for l in em_uso) else AVULSAS_LONGE
    if _avulsas_lidas_em and agora - _avulsas_lidas_em < cada:
        return
    try:
        acompanhamento.acompanhar_avulsas(con, avisar=log)
        _avulsas_lidas_em = agora
    except yt.ErroCota:
        raise
    except Exception as e:
        log.erro("lives pelo link falharam, tento no próximo ciclo", e)


def subir_coletores(con):
    """Uma live no ar, de canal acompanhado ou colada pelo link, sem coletor vivo: sobe um."""
    no_ar = con.execute(
        """SELECT l.video_id, l.titulo, l.coleta_inicio, l.coleta_fim, l.coletor_pid
           FROM live l JOIN canal c ON c.canal_id = l.canal_id
           WHERE l.status = 'ao_vivo'
             -- canal acompanhado, ou live colada pelo link (canal nao acompanhado)
             AND ((c.acompanhado = 1 AND c.removido_em IS NULL) OR l.avulsa = 1)
             -- encerrada pela interface: a decisao de parar vale ate o fim da live
             AND l.parar_pedido_em IS NULL
             -- escolhida, ou o canal coleta todas e esta nao foi tirada
             AND (l.coletar = 1 OR (l.coletar IS NULL AND c.modo_coleta = 'todas'))""").fetchall()
    for l in no_ar:
        p = _coletores.get(l["video_id"])
        if p and p.poll() is None:
            continue
        # coletor subido por um servico anterior (reiniciado no meio da live):
        # segue vivo, entao nao sobe outro para o mesmo video
        if l["coleta_inicio"] and not l["coleta_fim"] and l["coletor_pid"] and processo.vivo(l["coletor_pid"]):
            continue
        log(f"live no ar: {l['titulo']} — subindo coletor")
        _coletores[l["video_id"]] = subprocess.Popen(
            # "--video=": id que comeca com hifen ("-YJrkJd6ge8", 22/10) virava
            # outra opcao para o argparse, e o coletor morria ao subir
            [sys.executable, "-m", "collector.collector", f"--video={l['video_id']}"],
            cwd=str(config.RAIZ),
            # o coletor recebe o proprio Ctrl+C; o do servico nao o derruba
            creationflags=getattr(subprocess, "CREATE_NEW_PROCESS_GROUP", 0),
        )


def fechar_orfas(con):
    """
    Coleta aberta (coleta_inicio sem coleta_fim) sem processo vivo: o
    coletor morreu sem fechar. Fecha na hora da ultima chamada registrada,
    que e o ultimo momento em que a coleta comprovadamente existia.
    """
    abertas = con.execute(
        "SELECT video_id, canal_id, coletor_pid FROM live WHERE coleta_inicio IS NOT NULL AND coleta_fim IS NULL").fetchall()
    for l in abertas:
        p = _coletores.get(l["video_id"])
        if p and p.poll() is None:
            continue
        if p is None and l["coletor_pid"] and processo.vivo(l["coletor_pid"]):
            continue  # coletor de um servico anterior, ainda rodando
        ultima = con.execute("SELECT MAX(chamado_em) FROM coleta_log WHERE video_id=?", (l["video_id"],)).fetchone()[0]
        # coletor recem-subido ainda sem chamada: espera o proximo ciclo
        if p is None and not _velho(ultima, timedelta(minutes=3)):
            continue
        con.execute("UPDATE live SET coleta_fim=? WHERE video_id=?", (ultima or db.agora(), l["video_id"]))
        con.commit()
        # o coletor fecha a propria coleta ao terminar: chegar aqui e ele ter caido
        log.aviso(f"coleta aberta sem coletor (o coletor caiu): fechada em {ultima}", video_id=l["video_id"])
        try:
            report.pos_coleta(con, l["video_id"])
        except Exception as e:
            log.erro("momentos da coleta falharam", e, video_id=l["video_id"])
        _coletores.pop(l["video_id"], None)


def ler_audiencias(con, rodada=0):
    """
    Audiencia de todas as coletas abertas num videos.list so (1 unidade para
    ate 50 lives): cada coletor lia a sua a cada minuto, e com duas lives no ar
    eram duas unidades (22/12: ~380 un./dia). Cada live ganha a sua linha em
    coleta_log, que e de onde saem a cobertura e o custo da coleta; o custo da
    chamada vai para uma live por vez (`rodada`), para dividir por igual.
    So entram coletas com o coletor vivo: a de um coletor que caiu o servico
    fecha (fechar_orfas), e a leitura nao pode parecer coleta.
    """
    abertas = [r["video_id"] for r in con.execute(
        """SELECT video_id, coletor_pid FROM live WHERE coleta_inicio IS NOT NULL AND coleta_fim IS NULL
           AND status = 'ao_vivo' ORDER BY video_id""").fetchall()
        if r["coletor_pid"] and processo.vivo(r["coletor_pid"])]
    if not abertas:
        return 0
    k = rodada % len(abertas)
    abertas = abertas[k:] + abertas[:k]
    n = 0
    for item in yt.videos(con, abertas, part=config.PARTES_VIDEO, por_video=True):
        publico.gravar_audiencia(con, publico.gravar_leitura_live(con, item, registrar=True))
        n += 1
    return n


def _audiencias():
    """Thread: um lote de audiencia a cada INTERVALO_AUDIENCIA, sem esperar o resto do ciclo."""
    con = db.conectar()
    rodada = 0
    while not _parar:
        t = time.monotonic()
        espera = config.INTERVALO_AUDIENCIA
        try:
            ler_audiencias(con, rodada)
        except yt.ErroCota:
            # o ciclo principal ja avisa; os coletores, sem leitura recente, leem
            # sozinhos, recebem a cota esgotada e fecham a coleta, como antes
            espera = 15 * 60
        except Exception as e:
            log.erro("audiência em lote falhou; os coletores leem sozinhos se faltar", e)
        rodada += 1
        while not _parar and time.monotonic() - t < espera:
            time.sleep(1)


BACKUP_CADA = timedelta(hours=23)
BACKUPS_MANTER = config.BACKUPS_MANTER
_backup_rodando = False


def _backup():
    global _backup_rodando
    try:
        try:
            destino = backup.copiar(backup.PASTA / f"lives-{datetime.now().date().isoformat()}.db")
            backup.limpar(BACKUPS_MANTER)
            log(f"cópia do banco feita: {destino.name} ({destino.stat().st_size / 1e6:.0f} MB)")
        except Exception as e:
            log.erro("a cópia diária do banco falhou, tento no próximo ciclo", e)
            return
        if not config.BACKUP_ENVIAR:
            return
        try:
            t = time.monotonic()
            mb = backup.enviar(destino)
            log(f"cópia levada para fora da máquina: {mb:.0f} MB em {time.monotonic() - t:.0f} s")
        except Exception as e:
            # a copia local ficou e conta como a do dia: quem tenta de novo e a de amanha
            log.erro("a cópia do banco não saiu da máquina; a de amanhã tenta de novo", e)
    finally:
        _backup_rodando = False


def copiar_banco():
    """
    Uma copia do banco por dia (collector/backup.py), as BACKUPS_MANTER mais novas, sem
    parar o ciclo: no PC nao havia copia automatica desde 07/12. A conta e
    pela idade da ultima copia, e nao pela hora, porque o PC nem sempre esta
    ligado de madrugada.
    """
    global _backup_rodando
    if _backup_rodando:
        return
    copias = sorted(backup.PASTA.glob("lives-????-??-??.db"))
    if copias and time.time() - copias[-1].stat().st_mtime < BACKUP_CADA.total_seconds():
        return
    _backup_rodando = True
    threading.Thread(target=_backup, name="copia-do-banco", daemon=True).start()


SINAL_CADA = timedelta(minutes=5)
_ultimo_sinal = {"em": None, "falha": None, "chegou": True}


def _mandar_sinal(url, falha):
    try:
        req = urllib.request.Request(url + "/fail" if falha else url, data=falha.encode() if falha else None,
                                     headers={"User-Agent": "Lively"})
        urllib.request.urlopen(req, timeout=10).close()
        if not _ultimo_sinal["chegou"]:
            log("o monitor de fora voltou a receber o sinal de vida")
        _ultimo_sinal["chegou"] = True
    except Exception as e:
        if _ultimo_sinal["chegou"]:
            log(f"o sinal de vida não chegou ao monitor de fora ({e}); sigo tentando")
        _ultimo_sinal["chegou"] = False


def sinal_de_vida(falha=None):
    """
    Diz ao monitor de fora (LIVELY_SINAL_URL, o healthchecks.io do
    deploy/README.md) que o ciclo rodou. Sem sinal por um tempo, ele manda
    e-mail: e o aviso de quando a maquina, a rede ou o servico caem e nao sobra
    ninguem para anotar no Registro. Com `falha` (cota esgotada), o aviso vai
    na hora, com o motivo. Um sinal a cada 5 min, ou na hora se o estado muda;
    numa thread, para a rede ruim nao atrasar o ciclo.
    """
    if not config.SINAL_URL:
        return
    agora = time.monotonic()
    if _ultimo_sinal["em"] is not None and falha == _ultimo_sinal["falha"] and agora - _ultimo_sinal["em"] < SINAL_CADA.total_seconds():
        return
    _ultimo_sinal.update(em=agora, falha=falha)
    threading.Thread(target=_mandar_sinal, args=(config.SINAL_URL.rstrip("/"), falha),
                     name="sinal-de-vida", daemon=True).start()


def ciclo(con, iniciado_em):
    batimento(con, iniciado_em)
    copiar_banco()
    ler_agendas(con)
    ler_avulsas(con)
    subir_coletores(con)
    fechar_orfas(con)
    publico.agendar_faltantes(con)
    n = publico.rodar_jobs(con)
    if n:
        log(f"{n} leitura(s) de depois da live feitas")
    registro.limpar(con)


def main():
    p = argparse.ArgumentParser(description="Servico da Lively: acompanha os canais e sobe coletores quando uma live entra no ar")
    p.add_argument("--ciclo", type=int, default=60, help="segundos entre ciclos")
    a = p.parse_args()
    if not config.API_KEY:
        sys.exit("YT_API_KEY nao configurada. Veja o README e crie o arquivo .env")
    signal.signal(signal.SIGINT, _sinal)
    log.capturar_quedas()
    processo.sem_economia()

    con = db.conectar()
    iniciado = db.agora()
    # pedido de parada antigo nao vale para este processo
    con.execute("UPDATE servico_batimento SET parar_pedido_em = NULL WHERE id = 1")
    con.commit()
    log(f"de pé. Ciclo de {a.ciclo}s. Ctrl+C para parar.")
    threading.Thread(target=_audiencias, name="audiencia-em-lote", daemon=True).start()
    while not _parar:
        try:
            ciclo(con, iniciado)
            sinal_de_vida()
        except yt.ErroCota as e:
            log.erro("cota do YouTube esgotada, tento de novo a cada 15 min")
            sinal_de_vida("cota do YouTube esgotada")
            _esperar(con, 15 * 60)
            continue
        except Exception as e:
            log.erro("ciclo falhou, sigo no próximo", e)
        _esperar(con, a.ciclo)
    # os coletores em andamento seguem ate o fim de cada live
    con.execute("UPDATE servico_batimento SET encerrado_em = ?, parar_pedido_em = NULL WHERE id = 1", (db.agora(),))
    con.commit()
    con.close()
    log("parado")


if __name__ == "__main__":
    main()
