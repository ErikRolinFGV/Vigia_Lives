"""
Sobe o servico solto e sai na hora (python -m collector.lancar <log>).

A API chama este intermediario em vez de subir o servico direto: ele abre o
servico, escreve o pid na saida e termina. Sem um pai vivo, o servico deixa de
fazer parte da arvore de processos da API, e reiniciar ou fechar a API
(que no Windows costuma matar a arvore inteira) nao leva junto o servico e
as coletas em andamento.
"""
import os
import subprocess
import sys


def abrir_acrescentando(caminho):
    """
    fd do log em que toda escrita vai para o fim do arquivo, tambem nos
    processos filhos que herdam a saida (o servico e os coletores).

    No Windows o "a" do Python nao basta: quem acrescenta e o runtime de C do
    processo que abriu, e o filho herda o handle sem isso, escrevendo na
    posicao que o handle tem. Em 23/12 o servico foi reiniciado com uma coleta
    aberta, e o coletor do servico antigo e o servico novo passaram a escrever
    cada um na sua posicao, um apagando as linhas do outro. Um handle aberto so
    com FILE_APPEND_DATA (sem FILE_WRITE_DATA) faz o proprio Windows mandar
    cada escrita para o fim, venha de que processo vier.
    """
    if sys.platform != "win32":
        return os.open(caminho, os.O_WRONLY | os.O_APPEND | os.O_CREAT, 0o644)
    import _winapi
    import msvcrt
    FILE_APPEND_DATA, SYNCHRONIZE = 0x0004, 0x00100000
    COMPARTILHADO = 0x1 | 0x2 | 0x4          # leitura, escrita e apagar: a API le o log
    OPEN_ALWAYS, FILE_ATTRIBUTE_NORMAL = 4, 0x80
    h = _winapi.CreateFile(os.fspath(caminho), FILE_APPEND_DATA | SYNCHRONIZE, COMPARTILHADO, 0,
                           OPEN_ALWAYS, FILE_ATTRIBUTE_NORMAL, 0)
    return msvcrt.open_osfhandle(h, os.O_APPEND)


def main():
    log = sys.argv[1]
    # sem janela: o python do .venv e um lancador que abre o python de
    # verdade como filho, e com DETACHED_PROCESS esse filho ganhava uma
    # janela de console propria (fechar a janela matava o servico).
    # CREATE_NO_WINDOW da um console escondido, herdado pelos coletores.
    # Grupo proprio: o Ctrl+C do terminal da API nao derruba o servico.
    flags = getattr(subprocess, "CREATE_NO_WINDOW", 0) | getattr(subprocess, "CREATE_NEW_PROCESS_GROUP", 0)
    saida = abrir_acrescentando(log)
    try:
        p = subprocess.Popen(
            [sys.executable, "-m", "collector.servico"],
            stdout=saida, stderr=subprocess.STDOUT, stdin=subprocess.DEVNULL,
            # saida em arquivo: sem isso o Windows grava em cp1252 e um titulo
            # com emoji derruba o servico (e os coletores, que herdam o ambiente)
            env={**os.environ, "PYTHONIOENCODING": "utf-8", "PYTHONUNBUFFERED": "1"},
            creationflags=flags,
            start_new_session=sys.platform != "win32",
        )
    finally:
        os.close(saida)
    print(p.pid, flush=True)


if __name__ == "__main__":
    main()
