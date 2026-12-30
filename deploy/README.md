# Levar a Lively para um servidor

Hoje a Lively roda no PC: se ele dorme, desliga ou perde a internet, a
coleta para. No servidor, o mesmo código roda sempre ligado, como serviço
do sistema, e o PC passa a ser só um jeito de abrir a interface.

Este guia é para um servidor **Linux com systemd** (Ubuntu, Debian e
parecidos). Nada aqui muda como a Lively roda no PC.

## O que roda no servidor

| serviço | o que faz | se cair |
|---|---|---|
| `lively-api` | API e interface, em `127.0.0.1:8000` | volta sozinho em 5 s |
| `lively` | o serviço de coleta: lê a agenda dos canais e sobe um coletor por live no ar | volta sozinho em 30 s; pausado pela interface, fica pausado |
| nginx | recebe o acesso de fora, HTTPS (o login é da interface) | — |

Os coletores são filhos do serviço de coleta. Reiniciar o serviço ou a API não derruba
uma coleta em andamento, como no PC. A cópia diária do banco também é o
serviço de coleta que faz, como no PC ([Cópias do banco](#cópias-do-banco)).

## O que o servidor precisa ter

- Linux com systemd e acesso por SSH, com permissão para instalar pacotes
- Python 3.11 ou mais, com `venv` (`sudo apt install python3 python3-venv`)
- Node 18 ou mais, só para construir a interface (`sudo apt install nodejs npm`)
- git e nginx
- Ligado o tempo todo, com o relógio certo (NTP)
- 2 vCPU e 2 GB de RAM bastam para começar. No PC, em 26/12/2026, a API
  usava 140 MB (250 MB no pico) e o serviço de coleta 30 MB, mais um
  coletor por live no ar.
- **Disco: 40 GB.** O banco tem 496 MB (26/12/2026) e cresceu 264 MB de
  07/12 a 22/12, com 70 lives: cerca de 1 MB por hora de live. Cada cópia
  diária ocupa o mesmo que o banco, e ficam 7. Hoje isso dá uns 4 GB; o
  resto é folga para o banco crescer. O `collector.checar` avisa quando o
  disco livre fica abaixo de 3 vezes o tamanho do banco.

## Passo a passo

### 1. Código e segredos

```bash
git clone https://github.com/ErikRolinFGV/Vigia_Lives.git ~/lively
cd ~/lively
```

Copie o `.env` do PC para `~/lively/.env` (por `scp`, nunca pelo
GitHub). Ele tem a chave da API do YouTube e o `PID_SALT`.

> **O `PID_SALT` precisa ser o mesmo do PC.** Ele define o pseudônimo de
> quem escreve no chat. Com outro salt, cada pessoa do histórico vira uma
> pessoa nova. Se o `.env` chegar sem ele e o banco já tiver autores, o
> serviço se recusa a subir e avisa.

### 2. Instalar

```bash
bash deploy/instalar.sh
sudo loginctl enable-linger $USER   # serviços sobem no boot, sem ninguém logado
```

O script cria o ambiente Python, constrói a interface, instala os serviços
e liga a API. **A coleta não é ligada**: isso fica para a troca.
Sem conta, ninguém entra na interface: a sua conta de admin está no passo 6.

### 3. Ensaio, com a coleta ainda no PC

```bash
.venv/bin/python -m collector.checar
```

Confere Python, `.env`, banco, disco, relógio, a chave da API (1 unidade)
e, principalmente, **se o YouTube entrega a página dos canais a partir do
IP do servidor**. A agenda depende dessa página. Alguns datacenters
recebem uma tela de consentimento ou um bloqueio em vez dela. Se essa
conferência falhar, pare aqui e converse antes de seguir.

### 4. A troca do PC para o servidor

Num horário sem live marcada:

1. **No PC:** pause a Lively pela interface e espere as coletas em
   andamento terminarem. O item "Ao vivo" do menu fica sem número.
   Depois, desligue a tarefa que liga a Lively quando você entra no
   Windows (PowerShell, sem precisar de administrador):
   ```
   Disable-ScheduledTask -TaskName Lively
   ```
2. **No PC:** copie o banco com segurança:
   ```
   .venv\Scripts\python -m collector.backup --para lives-servidor.db
   ```
3. Envie para o servidor:
   ```
   scp lives-servidor.db usuario@servidor:~/lively/data/lives.db
   ```
4. **No servidor:** confira e ligue:
   ```bash
   .venv/bin/python -m collector.checar
   systemctl --user start lively
   tail -f data/lively.log
   ```
5. A partir daqui, **não ligue mais a Lively do PC.** Ligada nos dois, com a
   mesma chave, ela coleta tudo em dobro e gasta a cota em dobro. O banco
   que ficou no PC para de ser atualizado: o de verdade passa a ser o do
   servidor.

### 5. Acesso de fora: nginx e HTTPS

Quem protege os dados é o login da própria interface (`api/acessos.py`):
toda rota da API pede uma conta. O nginx só recebe o acesso de fora e
cuida do HTTPS.

```bash
sudo cp deploy/nginx/lively.conf /etc/nginx/sites-available/lively
sudo nano /etc/nginx/sites-available/lively       # troque lively.exemplo.br
sudo ln -s /etc/nginx/sites-available/lively /etc/nginx/sites-enabled/
sudo nginx -t && sudo systemctl reload nginx
sudo certbot --nginx -d lively.exemplo.br          # HTTPS, se houver domínio
```

> **Use HTTPS quando o acesso for de fora.** Sem ele, a senha e o cookie
> da sessão passam pela rede sem criptografia.

### 6. As contas

Contas são criadas no servidor, pela linha de comando. Não há cadastro
nem "esqueci a senha" pela tela.

```bash
.venv/bin/python -m api.acessos criar erik --admin --escolher   # a sua: você digita a senha
.venv/bin/python -m api.acessos criar cazetv --dias 3           # visitante: a senha é gerada e mostrada uma vez
.venv/bin/python -m api.acessos compartilhar cazetv @cazetv     # um canal seu, com o histórico, no espaço dele
.venv/bin/python -m api.acessos listar                          # contas, e o que cada visitante acompanha e recebeu
.venv/bin/python -m api.acessos revogar cazetv                  # derruba na hora
```

Cada visitante usa o app de verdade, num **espaço próprio**: os canais
que ele adiciona, as lives que ele cola pelo link e os canais que você
compartilhar com ele. O admin vê tudo. As regras ficam em `api/escopo.py`
e valem na API, não só nos botões.

| | admin | visitante |
|---|---|---|
| vê | tudo | o espaço dele |
| adiciona canais, coleta pelo link | sim | sim, até 3 canais próprios |
| marca lives, encerra coleta, descarta, publica, exporta | sim | em toda live que vê |
| modo de coleta, foto, parar de acompanhar | sim | só nos canais que ele adicionou |
| liga e pausa a Lively, Registro do sistema, contas | sim | não |

Um visitante não consegue adicionar um canal que já tem dados de outra
conta: a tela pede para ele falar com o admin, que decide se compartilha.
A cota do YouTube é uma só para todas as contas: o visitante vê o total
previsto do dia, mas não o título das coletas dos outros.

Para uma apresentação: crie o visitante na véspera com `--dias 2`,
compartilhe os canais que fazem sentido mostrar, mande o link e o usuário
por um canal e a senha por outro, e revogue depois. Os canais que o
visitante adicionou continuam acompanhados depois de revogar: o `listar`
mostra quais são, e você os para pela interface.
`python -m api.acessos senha cazetv` gera outra senha e encerra as sessões
abertas.

O `.env` ganha sozinho um `SESSAO_SEGREDO` na primeira vez que alguém
entra: é o que assina o cookie da sessão. Trocar esse valor só obriga todo
mundo a entrar de novo (diferente do `PID_SALT`, que não pode mudar).
A `CONEXAO_CHAVE` aparece na primeira vez que alguém conecta um canal: leve-a
junto com o `.env`; sem ela, cada dono precisa conectar de novo.

O link público de relatório (`/r/...`) continua abrindo sem login, como
deve: ele só mostra números agregados.

Sem domínio nem acesso de fora, dá para usar só por túnel SSH, sem nginx:
`ssh -L 8000:127.0.0.1:8000 usuario@servidor` e abrir
`http://localhost:8000` no PC.

## Dia a dia

| para | comando |
|---|---|
| ver se está tudo de pé | `systemctl --user status lively lively-api` |
| acompanhar o serviço e as coletas | `tail -f data/lively.log` |
| log da API | `journalctl --user -u lively-api -f` |
| atualizar o código | `git pull && bash deploy/instalar.sh`, depois `systemctl --user restart lively-api` |
| carregar código novo no serviço de coleta | `systemctl --user restart lively`: os coletores em andamento seguem com o código antigo até a live acabar |
| cópia do banco agora | `.venv/bin/python -m collector.backup` (com `--enviar`, leva para fora também) |
| backups | `ls data/backups/` |
| contas | `.venv/bin/python -m api.acessos listar` (e `criar`, `senha`, `revogar`) |

Servidor instalado antes de 07/12/2026, com os serviços no nome antigo: o
`instalar.sh` tira os antigos e instala os `lively*`. Se a coleta estava
ligada, ela volta ligada, e as coletas em andamento seguem.

## Cópias do banco

Uma vez por dia, o serviço de coleta copia o banco para `data/backups/`
(`lives-AAAA-MM-DD.db`) e apaga as mais velhas: ficam 7. Para guardar
outra quantidade, ponha `LIVELY_BACKUPS_MANTER=14` no `.env`. Se a cópia
falhar, o aviso aparece no Registro do sistema.

Cópias que ficam só no servidor somem junto com ele. Para guardar cada
cópia em outro lugar, ponha no `.env` o comando que leva um arquivo para
lá:

```
LIVELY_BACKUP_ENVIAR=rclone copy {arquivo} cofre:
```

Depois de cada cópia diária, o serviço comprime o arquivo (519 MB viram
uns 210 MB), roda o comando com `{arquivo}` trocado pelo arquivo
comprimido e apaga o comprimido. Se o comando falhar, o aviso aparece no
Registro do sistema e a cópia do dia seguinte tenta de novo. Para testar
na hora: `.venv/bin/python -m collector.backup --enviar`.

Com o [rclone](https://rclone.org/) o destino pode ser um bucket de
armazenamento de objetos (o da própria Magalu Cloud, por exemplo, que é
compatível com S3), o Backblaze B2, o Cloudflare R2 ou um Google Drive.
Configure no servidor com `rclone config`:

1. um remoto para o destino (para a Magalu: tipo `s3`, com a chave, o
   segredo e o endereço que o painel do bucket mostra);
2. um remoto do tipo `crypt` por cima dele, chamado `cofre`. Ele
   criptografa cada arquivo antes de sair da máquina. **Guarde as senhas
   dele fora do servidor**: sem elas, as cópias não abrem.

O banco tem o nome de quem escreve no chat (veja [Privacidade](#privacidade)),
por isso a cópia sai criptografada. A Lively não apaga nada no destino: as
cópias antigas saem por uma regra de expiração do próprio bucket, ou com
`rclone delete --min-age 30d cofre:`.

## Erros e avisos: onde ver

Você não precisa entrar na máquina para saber se algo deu errado:

- **Na interface:** **Minha conta → Registro do sistema** (só o admin vê).
  Lá ficam os avisos e erros do serviço, de cada coletor e da API, com a
  live envolvida e o detalhe técnico (traceback). O mesmo erro repetido em
  poucos minutos vira uma linha só, com a contagem. Ficam 60 dias.
- **No cabeçalho:** aparece **"erro novo"** quando houve erro depois da
  última vez que você abriu o Registro.

O que vai para o Registro:

| origem | exemplos |
|---|---|
| serviço | agenda de um canal que não leu, ciclo que falhou, cota esgotada, coletor que caiu no meio da live |
| coletor | chat que parou de responder, rede fora, cota esgotada, processo que caiu |
| API | qualquer erro não previsto numa tela (a tela mostra uma mensagem amigável), Lively que não ligou pelo botão |

O histórico fino, linha a linha, continua em texto:

| para | comando |
|---|---|
| o serviço e os coletores (cada linha diz de qual live é) | `tail -f data/lively.log` |
| a API | `journalctl --user -u lively-api -f` |

O `data/lively.log` gira toda semana (8 semanas guardadas) depois do
passo 4 da lista que o `instalar.sh` mostra no fim.

### Aviso de fora

O Registro só mostra o que a Lively conseguiu anotar. Se a máquina cair, a
rede sumir ou o serviço travar, não há quem anote. Para isso existe o
aviso de fora: o serviço de coleta manda um sinal de vida a cada 5 minutos
para o [healthchecks.io](https://healthchecks.io) (tem plano grátis), e o
site manda e-mail quando o sinal some.

1. Crie uma conta no healthchecks.io e um check novo.
2. Em "Change Schedule", ponha Period de 5 minutos e Grace Time de 10
   minutos.
3. Copie o endereço de ping (`https://hc-ping.com/...`) para o `.env`:
   ```
   LIVELY_SINAL_URL=https://hc-ping.com/...
   ```
4. `systemctl --user restart lively`. Em 1 minuto o check fica verde no
   site.

| o que houve | quando chega o e-mail |
|---|---|
| máquina desligada, sem rede, serviço de coleta parado ou travado | 15 minutos sem sinal |
| cota do YouTube esgotada | na hora, com o motivo |
| voltou ao normal | no primeiro sinal depois disso |

Vai pausar a coleta pela interface? O sinal para junto, e o e-mail chega
do mesmo jeito: pause o check no site também (ele volta sozinho com o
próximo sinal). A interface fora do ar, com o serviço de pé, não dispara o
aviso: o systemd religa a API em 5 s.

O endereço de ping fica só no `.env`: quem o tiver consegue mandar sinal no
lugar da Lively.

## Voltar para o PC

Pause a coleta do servidor (`systemctl --user stop lively`), copie o
banco de volta com `collector.backup` + `scp`, religue a tarefa do Windows
(`Enable-ScheduledTask -TaskName Lively`) e ligue a Lively do PC pela
interface. O caminho é o mesmo da troca, ao contrário.

## Privacidade

O banco guarda o nome e o canal de quem escreve no chat por 90 dias
(tabela `autor_identidade`, apagada sozinha depois disso). Num servidor de
terceiros, combine com o responsável quem tem acesso à máquina, às cópias
em `data/backups/` e ao destino das cópias de fora. Nunca coloque `.env`,
`data/` ou backups no GitHub: o repositório é público.

## O que ainda falta para abrir para clientes

- Cadastro de contas e compartilhamento pela tela (hoje: linha de comando)
- Troca de senha e recuperação por e-mail pela tela (hoje: linha de comando)
- Banco Postgres, se houver vários clientes ou muito volume (SQLite aguenta
  bem o volume de hoje)
- Aviso por e-mail dos erros do Registro. O [aviso de fora](#aviso-de-fora)
  já cobre a máquina parada e a cota esgotada; os outros erros ficam na
  página Registro do sistema, e é preciso abrir para ver
