# toca. 🐱

> Teu dinheiro mora aqui. O Nico cuida dele.

Plataforma pessoal de organização financeira com assistente de IA: contas
manuais e conexão bancária opcional via Open Finance, importação de extrato
(PDF, CSV e OFX), categorização automática que aprende com o histórico, metas,
limites por categoria e o **Nico** — um assistente que conversa, organiza o
dinheiro, lembra do que você contar e vigia suas finanças com cinco agentes
(Vigia, Arrumador, Sentinela, Missão e Reclamão) que avisam no próprio chat.
Pronta para hospedar e instalar como app no celular (PWA), com dados guardados
no seu próprio servidor e nenhuma senha de banco pedida, nunca.

> **Zero dependências:** só precisa do Node.js 18 ou mais novo. Não tem
> `npm install`, não tem banco de dados externo — os dados ficam num arquivo
> JSON na pasta `data/`.

---

## 1. Rodar no seu computador (teste rápido)

Pré-requisito: [Node.js](https://nodejs.org) 18+ instalado.

```bash
# dentro da pasta do projeto:
APP_PASSWORD="uma-senha-forte-so-sua" node server.js
```

Abra **http://localhost:3000** e entre com a senha que você definiu.

No Windows (PowerShell):

```powershell
$env:APP_PASSWORD="uma-senha-forte-so-sua"; node server.js
```

> ⚠️ **Sem `APP_PASSWORD` o acesso fica bloqueado de propósito.** É a trava que
> impede qualquer pessoa de abrir suas finanças quando o app estiver na
> internet. Nunca hospede sem ela e nunca compartilhe essa senha.

Para ligar a conversa livre do Nico com IA, adicione também a chave do Groq (grátis, passo 4):

```bash
APP_PASSWORD="sua-senha" GROQ_API_KEY="gsk_sua_chave" node server.js
```

Na 1.4.2 dá para **falar com o Nico por voz** no navegador: o botão de microfone na aba dele usa o reconhecimento do navegador quando existe; no modo Groq (Ajustes), grava até 2 minutos e o servidor transcreve no Groq Whisper com a `GROQ_API_KEY` — o áudio não é gravado em disco. O texto sempre cai no campo para revisar antes de enviar.

Na 1.4.0 o Nico conversa livre (opina, simula, monta plano de divisão) e entende dinheiro futuro com compromissos a receber/pagar e plano executado com confirmação. Sem a chave, compromissos, plano e comandos locais continuam funcionando; só a conversa livre com IA fica desativada. Notificações (resumo semanal, lembrete, metas e limites) são do app Android (APK); na web os interruptores ficam salvos nas configurações.

## 2. Variáveis de ambiente

| Variável | Obrigatória? | Para quê |
|---|---|---|
| `APP_PASSWORD` | **Sim** | Senha de acesso ao app. Sem ela, ninguém entra. |
| `GROQ_API_KEY` | Não | Chave gratuita do Groq para o chat e a categorização por IA. |
| `PORT` | Não | Porta do servidor (padrão `3000`). Hospedagens definem sozinhas. |
| `DATA_DIR` | Não | Pasta onde ficam os dados (padrão `./data`). |
| `SESSION_SECRET` | Não | Texto longo e aleatório para assinar o cookie de login. Se não definir, é derivado da senha. |

Veja também o arquivo `.env.example` (só de exemplo, sem valores reais).

## 3. Hospedar na internet

O app é um servidor Node comum: qualquer hospedagem que rode `node server.js`
serve. Três caminhos:

### Opção A — Render (grátis para começar)

1. Suba esta pasta para um repositório no GitHub (o `.gitignore` já protege
   `.env` e `data/` — confira antes de commitar!).
2. Em [render.com](https://render.com): **New → Web Service** e conecte o repositório.
3. Build command: deixe vazio (ou `echo ok`). Start command: `npm start`.
4. Em **Environment**, adicione `APP_PASSWORD` e `GROQ_API_KEY`.
5. Deploy. Você ganha uma URL `https://seu-app.onrender.com` com HTTPS.

### Opção B — Railway

1. Em [railway.app](https://railway.app): **New Project → Deploy from GitHub repo**.
2. O Railway detecta o Node e roda `npm start` sozinho.
3. Em **Variables**, adicione `APP_PASSWORD` e `GROQ_API_KEY`.
4. Em **Settings → Networking**, gere o domínio público.

### Opção C — VPS / servidor próprio (Ubuntu)

```bash
# instale o Node 20+ (nodesource) e copie a pasta do projeto para o servidor
cd plataforma-financeira-app
APP_PASSWORD="sua-senha" GROQ_API_KEY="gsk_sua_chave" PORT=3000 node server.js
```

Para manter rodando e com HTTPS, use um gerenciador de processos (ex.: `pm2`)
atrás de um proxy reverso (Caddy ou Nginx + Let's Encrypt). HTTPS é importante:
é ele que permite **instalar como app** no celular e protege sua senha no caminho.

### ⚠️ Cuidado com disco efêmero

Em planos gratuitos (Render free etc.), o disco pode ser **apagado a cada
deploy ou reinício** — seus dados somem junto. Para não perder nada:

- Faça **backup** com frequência pelo botão **⬇ Backup JSON** no card de Contas
  (e restaure com **⬆ Restaurar**), **ou**
- Use um plano com **disco persistente** e aponte `DATA_DIR` para ele, **ou**
- Rode num VPS, onde o disco é seu.

## 4. Chave gratuita do Groq (assistente de IA)

1. Crie a conta gratuita em [console.groq.com](https://console.groq.com)
   (não precisa adicionar cartão; fique no plano **Free**).
2. Abra **API Keys → Create API Key**, dê um nome (ex.: `plataforma-financeira`)
   e copie a chave (começa com `gsk_`, só aparece uma vez).
3. Em **Data Controls**, ative **Zero Data Retention** para a Groq não reter
   as conversas.
4. Coloque a chave na variável `GROQ_API_KEY` da hospedagem.

A chave fica **só no servidor** — nunca vai para o navegador. O assistente
recebe apenas um **resumo agregado** (saldos, totais do mês, categorias),
calculado pelo servidor: sem senha bancária e sem extrato completo. Quem faz
as contas é o sistema; a IA só interpreta e explica. Lançamentos sugeridos
pela conversa ("gastei 18 no lanche") só são gravados depois da sua confirmação
na tela. O plano gratuito tem limite diário de mensagens; se acabar, o app
avisa com jeitinho e o resto continua funcionando.

**Nunca compartilhe sua chave nem a coloque em código público (GitHub etc.).**
Se vazar, apague a chave no console do Groq e gere outra.

## 5. Instalar como app no celular 📱

Com o app hospedado em **HTTPS**, ele vira um aplicativo instalável (PWA):

- **Android (Chrome):** abra a URL do seu app → menu **⋮ → Instalar app**
  (ou toque no botão ⬇ na barra lateral, quando aparecer).
- **iPhone (Safari):** abra a URL → botão **Compartilhar** → **Adicionar à
  Tela de Início**.

Ele abre em tela cheia, com ícone próprio, igual a um app da loja. O visual
(HTML/CSS/JS) fica em cache para abrir rápido; **seus dados financeiros nunca
são cacheados** pelo service worker — vêm sempre do servidor, atrás da senha.

## 6. Como usar

1. **Cadastre suas contas** com o saldo de hoje (Inter, Nubank, carteira…).
2. **Importe o extrato** do banco em CSV ou OFX (botão *Importar extrato*):
   você revisa a prévia, ajusta categorias (ou pede pra IA categorizar) e
   duplicados são ignorados automaticamente se importar o mesmo arquivo de novo.
3. **Lance na mão** com *+ Lançamento* ou **conte pro assistente**:
   "gastei 18 no lanche" vira uma proposta para você confirmar.
4. **Acompanhe**: gráfico por mês (Entradas/Gastos/Sobra, 6/12/Tudo),
   calendário com os dias em que entrou/saiu dinheiro, donut por categoria e
   saldo de cada conta. Transferências entre suas contas não contam como gasto.
5. **Backup**: baixe o JSON de vez em quando e guarde num lugar seguro.

## 7. Estrutura do projeto

```
server.js              servidor Node (API + arquivos estáticos), zero dependências
public/index.html      tela do app
public/styles.css      visual dark premium + Liquid Glass
public/app.js          interface, gráficos, importação, chat
public/manifest.webmanifest + public/sw.js + public/icons/   PWA instalável
data/dados.json        seus dados (criado automaticamente; fora do Git)
```

## 8. Segurança — resumo honesto

- Login por senha (`APP_PASSWORD`) com cookie `httpOnly` assinado; sem senha
  configurada, o acesso é bloqueado.
- A chave do Groq só existe no servidor (variável de ambiente).
- Não há conexão automática com bancos nem pedido de senha bancária: a
  atualização é por importação de extrato e lançamento manual.
- Use uma senha forte e única, hospede com HTTPS e faça backup. Quem tiver a
  senha e a URL vê suas finanças — trate os dois como segredo.

## 9. Compartilhar extrato e trava PIN (1.4.3)

- **Compartilhar direto**: com o PWA instalado e logado, compartilhe o
  PDF/CSV/OFX do app do banco para a **toca.** — ela abre na prévia de
  importação (conta sugerida pelo nome do arquivo/última usada). Nada é
  importado sem confirmação; o arquivo fica só em memória no servidor por
  até 10 minutos e é apagado na primeira abertura. Sem login, o
  compartilhamento é recusado e nada é guardado.
- **Trava PIN**: em **Ajustes → Segurança**, ative um PIN de 4 a 6 dígitos
  (guardado como hash com salt neste navegador, fora do backup). Na web não
  há impressão digital do app Android; a trava é só PIN, além da senha do
  servidor. Restaurar backup não ativa a trava.

## 10. Ícones nus, logos de empresa e qualidade adaptativa (1.4.4)

Mesmas mudanças do APK: ícones sem tile, marca da empresa nos lançamentos
conhecidos (SVG local, offline), vidro morfológico e modo leve automático
em aparelho fraco (Ajustes → Animações). Cache do service worker: toca-shell-v17.

## 11. Bancos conectados — Meu Pluggy / Open Finance (1.4.5, opcional por conta)

Mesma integração do APK, com uma diferença de segurança: na web as
credenciais do Meu Pluggy ficam **só no servidor** — ou nas variáveis
`PLUGGY_CLIENT_ID`, `PLUGGY_CLIENT_SECRET` e `PLUGGY_ITEM_IDS`, ou gravadas
pela tela de Ajustes num arquivo `pluggy.json` dentro do `DATA_DIR`
(permissão 0600). O navegador nunca recebe o Client Secret; as chamadas à
Pluggy passam por um proxy autenticado do servidor. Backup JSON nunca leva
credenciais nem vínculos.

Opcional por conta, como no APK: conta conectada sincroniza, conta manual
segue com lançamento/importação/compartilhar extrato, dá para pausar ou
voltar pra manual sem perder lançamentos, e falha de uma conta não trava as
outras. Cache do service worker: toca-shell-v18.

## 12. Agentes do Nico (1.4.6)

Mesmos cinco modos do APK — **Vigia** (duplicada, assinatura que subiu,
categoria fora do padrão), **Arrumador** (recategorizar com
Aplicar/Ignorar, aprendendo com a correção), **Sentinela** (limite em
80%/100% e sobra em risco), **Missão** semanal leve e **Reclamão**
bem-humorado e discreto por padrão. Seção na aba do Nico e toggles em
**Ajustes → Agentes do Nico** (todos ligados por padrão). Cálculo
determinístico sobre os dados do servidor, frases locais, nada sem
confirmação. Na web não há push novo: os achados ficam no app (quem
notifica, com teto de 3/dia, é o APK). Achados, missão e configuração
entram no **backup JSON v4**; backups v1–v3 restauram com os agentes no
padrão. Cache do service worker: toca-shell-v19.

## 13. Agentes dentro do chat (1.4.7)

Sem painel de agentes no topo da aba do Nico: achado novo entra como
mensagem do agente na conversa com cartão de ação, status e comandos
(ligar/desligar, missão, aplicar sugestão) respondem no chat e o Nico
sugere o agente certo pra situação. Controle manual em Ajustes →
Agentes do Nico. O resumo enviado ao Groq inclui o estado dos agentes.

## 14. Interação estilo Pierre + Tony (1.4.8)

Mesmos padrões do APK, no chat: briefing do dia 1x ao abrir a aba do
Nico (desligável em Ajustes), resposta com número exato local
("quantas vezes pedi delivery esse mês?", "quais assinaturas tenho?",
gastos do mês por categoria, sobrou/entrou/saiu — sem dado, "não sei"
honesto), correção por mensagem do último lançamento ("corrige: foi 45",
com confirmação), uma mensagem várias ações num cartão único, memória
do Nico (apelido/fatos, "esquece isso", visível/apagável em Ajustes,
fora do backup por padrão) e agente personalizado criado no chat
("me avisa se delivery passar de 150", até 10 regras; na web o achado
fica no app, quem notifica é o APK). Confirmações curtas "Feito." e
chips de sugestão contextuais. Backup JSON **v5**; v1–v4 restauram.
Cache do service worker: toca-shell-v21.

## 15. Correção dos cartões de agente (1.4.9)

Cartão de agente resolvido/lido/dispensado não volta mais: o `renderChat`
recolava os cartões no fim da conversa a cada mensagem nova (parecia
pendente de novo) — agora cada cartão fica na posição onde estava, com o
selo do estado final (Resolvido/Lido/Dispensado/Ignorado) e sem botões.
"Marcar visto" é estado tratado: não reapresenta, não entra no briefing,
nas sugestões nem no resumo enviado ao Groq. Mesmo achado nunca vira dois
balões e achado duplicado no estado/backup é deduplicado com o estado
tratado vencendo. Missão aceita troca os botões para Concluir/Dispensar.
Service worker `toca-shell-v22`.

---

## Licença

MIT — veja o arquivo [`LICENSE`](LICENSE). Você pode usar, copiar, modificar
e até vender este código, desde que mantenha o aviso de copyright. Sem
garantia nenhuma. As fontes Inter e Sora têm licenças próprias (OFL), nos
arquivos `public/fonts/OFL-*.txt`.

## Deploy na Vercel

O pacote já vem adaptado: `api/index.js` expõe o servidor como função e
`vercel.json` roteia tudo para ela, incluindo os arquivos de `public/`.
Configure em Settings → Environment Variables: `APP_PASSWORD` (obrigatória)
e, se quiser o chat com IA, `GROQ_API_KEY`. Depois, redeploy.

**Atenção:** na Vercel o sistema de arquivos é temporário (`/tmp`), então os
dados gravados podem sumir quando a função reinicia. Para uso sério e
permanente, rode num servidor com disco (VPS, Render, Railway, Fly.io) ou
ligue um banco externo. Na Vercel, trate como demonstração.
