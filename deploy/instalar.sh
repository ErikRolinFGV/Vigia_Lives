#!/usr/bin/env bash
# Instala a Lively num servidor Linux, como servicos do usuario (sem sudo,
# a nao ser o "loginctl enable-linger" do fim). Rode da raiz do projeto:
#
#     bash deploy/instalar.sh
#
# Pode rodar de novo depois de um git pull: refaz o ambiente e a interface
# e reinstala os servicos. NAO liga o servico de coleta (lively): a troca do
# PC para o servidor e manual (deploy/README.md, "A troca"), para nunca haver
# dois ligados ao mesmo tempo.
set -euo pipefail

RAIZ="$(cd "$(dirname "$0")/.." && pwd)"
cd "$RAIZ"
PY="${PYTHON:-python3}"

passo() { printf '\n== %s\n' "$*"; }
falha() { printf 'ERRO: %s\n' "$*" >&2; exit 1; }

passo "conferindo o que o servidor precisa ter"
command -v "$PY" >/dev/null || falha "$PY nao encontrado (precisa de Python 3.11 ou mais)"
"$PY" -c 'import sys; sys.exit(sys.version_info < (3, 11))' \
  || falha "Python 3.11 ou mais e necessario; este e $("$PY" --version)"
"$PY" -c 'import venv, sqlite3' 2>/dev/null || falha "falta o modulo venv (no Debian/Ubuntu: sudo apt install python3-venv)"
command -v npm >/dev/null || falha "npm nao encontrado (Node 18 ou mais, so para construir a interface)"
command -v systemctl >/dev/null || falha "systemctl nao encontrado: este script e para servidores com systemd"
[ -f .env ] || falha ".env nao existe em $RAIZ. Copie o .env do PC (com o MESMO PID_SALT) antes de instalar"

passo "ambiente Python (.venv) e dependencias da API"
[ -d .venv ] || "$PY" -m venv .venv
.venv/bin/pip install --quiet --upgrade pip
.venv/bin/pip install --quiet -e ".[api]"

passo "interface (web/dist)"
(cd web && npm ci --silent && npm run build --silent)

passo "configuracao do servidor no .env"
# o botao "Ligar a Lively" da interface liga o servico, em vez de um processo
# solto. As variaveis com o nome antigo (antes de 07/12/2026) saem ou mudam.
sed -i -e '/^VIGIA_LIGAR_CMD=/d' -e 's/^VIGIA_HOST=/LIVELY_HOST=/' -e 's/^VIGIA_PORTA=/LIVELY_PORTA=/' .env
grep -q '^LIVELY_LIGAR_CMD=' .env || printf '\nLIVELY_LIGAR_CMD=systemctl --user start lively\n' >> .env
mkdir -p data

passo "servicos (systemctl --user)"
DESTINO="$HOME/.config/systemd/user"
mkdir -p "$DESTINO"
# Ate 07/12/2026 os servicos tinham outro nome (vigia*). Saem aqui; se o de
# coleta estava ligado, o novo sobe no lugar dele. Os coletores em andamento
# seguem (KillMode=process) e o servico novo os reconhece pelo pid.
# O timer de copia (lively-backup*) tambem sai: desde 26/12/2026 quem copia o
# banco e o proprio servico de coleta, como no PC. Os dois juntos faziam duas
# copias por dia, e o servico apagava as que o timer guardava a mais.
LIGAR_COLETA=0
if systemctl --user is-active --quiet vigia.service; then LIGAR_COLETA=1; fi
for u in vigia.service vigia-api.service vigia-backup.timer vigia-backup.service \
         lively-backup.timer lively-backup.service; do
  systemctl --user disable --now "$u" 2>/dev/null || true
  rm -f "$DESTINO/$u"
done
if [ -f data/vigia.log ] && [ ! -f data/lively.log ]; then mv data/vigia.log data/lively.log; fi
for u in lively.service lively-api.service; do
  sed "s#@RAIZ@#$RAIZ#g" "deploy/systemd/$u" > "$DESTINO/$u"
done
systemctl --user daemon-reload
systemctl --user enable --now lively-api.service
# o de coleta fica habilitado para subir no boot, mas nao e ligado agora
# (a nao ser que ja estivesse ligado com o nome antigo)
systemctl --user enable lively.service
if [ "$LIGAR_COLETA" = 1 ]; then systemctl --user start lively.service; fi

passo "conferencia final"
.venv/bin/python -m collector.checar --sem-cota || true

cat <<FIM

Instalado. A API esta em http://127.0.0.1:8000 (systemctl --user status lively-api).

Falta, uma vez so:
  1. Servicos no boot sem login: sudo loginctl enable-linger $USER
  2. nginx e HTTPS na frente da API: deploy/nginx/lively.conf
  3. Sua conta de admin: .venv/bin/python -m api.acessos criar SEU_NOME --admin --escolher
  4. Girar o data/lively.log toda semana (se existir /etc/logrotate.d/vigia, apague):
       sed -e "s#@RAIZ@#$RAIZ#g" -e "s#@USUARIO@#$USER#g" deploy/logrotate/lively | sudo tee /etc/logrotate.d/lively >/dev/null
  5. Ligar a coleta SO depois de pausar a do PC (deploy/README.md, "A troca"):
       systemctl --user start lively
FIM
