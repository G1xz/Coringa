# Coringa · câmera

Conta expressões de riso pela webcam, incluindo sorrisos discretos. No Windows, o compartilhamento de tela e os clipes podem incluir o som do sistema e o microfone, escolhidos separadamente. A contagem usa o MediaPipe Face Landmarker localmente.

## Iniciar

Para Windows, use o **Coringa-Setup-0.8.0.exe**. Essa versão instalada consulta as Releases públicas de `G1xz/Coringa`, baixa novas versões em segundo plano e aplica a atualização ao usar **Sair do Coringa**, preservando o uso durante a call. Basta instalar uma vez; o pacote portátil antigo não consegue instalar esse mecanismo sozinho.

O **Coringa-Windows.zip** continua disponível como opção portátil: extraia a pasta inteira e abra **Coringa.exe**. Ele não tem atualização automática. Ambos incluem runtime e modelo, sem exigir Node.js.

Para executar pelo código-fonte, instale [Node.js 22 ou superior](https://nodejs.org/). No Windows, abra **Iniciar Aplicativo.cmd**. Ou execute:

```sh
npm ci
npm run setup
npm run desktop
```

No aplicativo, digite seu apelido e clique em **Salvar** ou pressione Enter. Ele fica salvo para a próxima vez e pode ser editado inclusive durante a contagem ou dentro do lobby, sem zerar pontos ou criar outro participante. Não existe mais apelido automático “Você”. Depois clique em **Começar a contar**. Não exige calibrar fala nem fazer exercício antes de usar. Pause somente para trocar a câmera.

**Minimizar e fechar a janela mantêm o aplicativo ativo na bandeja**, perto do relógio do Windows. O ícone informa quando a câmera está ativa e a contagem atual. Use **Pausar e desligar câmera** pelo ícone ou **Sair do Coringa** para encerrar de verdade. Não inicia com o Windows nem liga a câmera automaticamente: a medição começa com seu clique. O aplicativo precisa continuar em execução; computador desligado, suspensão forçada ou câmera indisponível interrompem a análise.

A versão desktop desativa a limitação de timers em segundo plano e mantém a análise com a janela escondida. Enquanto a medição está ativa, evita a suspensão automática do aplicativo, permitindo apagar a tela. Ao pausar, libera esse bloqueio. O sistema operacional continua podendo impor suspensão ou indisponibilidade da câmera.

O modo web continua disponível com `npm start` em **http://localhost:3000**. Trocar de aba não dispara mais uma pausa programada, mas o navegador pode limitar os timers, congelar ou descartar a aba. Fechar uma página encerra a execução dela. Para a garantia de funcionamento com janela fechada testada neste projeto, use o aplicativo desktop.

O setup baixa o modelo facial (~3,8 MB) e o conector de lobby para Windows (~56 MB), com versões fixas e SHA-256 verificado. O ZIP pronto já inclui os dois. A análise facial e o placar local funcionam sem internet depois da instalação; o lobby online precisa de conexão. Não exige chaves de API.

## Regra de contagem

- Usa o sorriso nos dois cantos da boca e sinais de olhos/bochechas. Movimento de mandíbula não determina uma risada e não bloqueia uma risada enquanto a pessoa fala. Sorrisos leves precisam de apoio em olhos ou bochechas; sorrisos fortes podem contar sem esse apoio. Uma piscada não serve como apoio.
- Inicia com os filtros visuais prontos, sem etapa de calibração de fala. **Ajustar rosto neutro (opcional)** permite registrar um segundo de rosto parado se você quiser ajustar o ponto de referência. Esse ajuste nunca é obrigatório e não pede para falar ou movimentar a boca. Guarda apenas estatísticas em memória, sem vídeo ou áudio.
- Exige sorriso forte ou apoio nos olhos/bochechas para sorrisos discretos. Formatos de lábios dominados por bico/funil e movimento só de um canto são rejeitados. Esses filtros são heurísticos, não um classificador treinado de fala versus riso.
- Uma expressão válida acima do limiar por pelo menos 400 ms soma o primeiro ponto. A partir dessa primeira confirmação, **cada 4 segundos adicionais de riso contínuo somam mais um ponto**, sem exigir voltar ao neutro. Aproximadamente 0,8 s de rosto neutro permitem um episódio novo, com seu próprio primeiro ponto.
- O intervalo de 4 segundos zera ao interromper o riso, perder o rosto, encontrar vários rostos ou ficar mais de 0,5 s sem uma observação válida. Pausas curtas não dão outro primeiro ponto, nem juntam trechos separados para ganhar um ponto extra. Tempo sem observação não é contabilizado retroativamente.
- Mais sensibilidade diminui o limiar para incluir expressões discretas. Menos sensibilidade exige um sorriso mais marcado. O indicador é intensidade relativa à calibração, não probabilidade de risada.
- Ausência de rosto e múltiplos rostos suspendem as decisões. Perder e reencontrar o rosto não deve contar de novo o mesmo sorriso. O app não identifica pessoas pela aparência.
- Ocultar a janela no aplicativo mantém a medição. Lacunas na observação não comprovam um sorriso ou retorno ao neutro e são ignoradas pelo contador.

**Expressão facial é uma aproximação de risada:** um sorriso posado também pode contar; risadas sem mudança facial podem passar despercebidas. Os filtros visuais ainda precisam ser validados com a câmera e fala reais de cada pessoa. Não garantem eliminar todos os falsos positivos. Ao filtrar fala, algumas risadinhas muito curtas ou sutis também podem deixar de contar. O app não determina emoção, intenção ou estado mental. Boa iluminação e enquadramento frontal ajudam. Não existe uma taxa de acerto validada para este contador.

## Placar e escopo

### Servidores da equipe e clipes privados

Em **Call**, entre com seu usuário e senha. O administrador cadastra contas em **Gerenciar contas**. Em instalações com vários servidores, qualquer conta pode criar um servidor e seu primeiro canal. Cada canal tem seu próprio placar e transmissão, e quem criou o servidor pode zerar o placar do canal. Para uma equipe com servidor único, defina `CORINGA_PRIMARY_SERVER` com o código de um servidor existente. A lista da equipe passa a oferecer só o canal desse servidor.

O Coringa guarda a sessão da equipe em armazenamento criptografado do Windows. **Sair da conta** encerra essa sessão. Fechar o app ou reiniciar o computador só sai da call.

Marque **Gravar meu microfone** antes de iniciar a captura de um clipe ou **Compartilhar meu microfone** antes de transmitir a tela. O Coringa usa a entrada padrão do Windows e libera o microfone ao parar a captura. Você pode incluir a voz com ou sem o som do Windows.

Em **Meus clipes**, escolha a duração entre 5 e 180 segundos, a resolução, 30 ou 60 FPS e se deseja gravar o som do Windows. Depois selecione a janela ou tela do jogo. **Clipar no Drive** envia o vídeo WebM quando você está conectado à equipe com o Drive ativo. **Salvar no PC** grava na pasta **Vídeos / Coringa**. A biblioteca reproduz os clipes do Drive e do PC dentro do app. Use **Abrir arquivo…** para assistir a um vídeo WebM ou MP4 salvo em outro lugar. A resolução e o FPS são alvos limitados pela fonte e pelo computador. A taxa de bits se ajusta à duração escolhida para limitar o tamanho do clipe.

Com o Drive conectado, a biblioteca mostra os clipes do próprio usuário e, para o administrador, os clipes encaminhados para divulgação. A API confere a propriedade antes de baixar ou encaminhar um arquivo. O proprietário da conta Google conserva acesso aos arquivos diretamente pelo Drive. Use uma conta/pasta privada para não expor material inédito por permissões do Google.

Para rodar o servidor da equipe, use Node 22+ e defina `CORINGA_TEAM_FILE` com o caminho para um arquivo privado dentro de diretório gravável pelo serviço. Crie o primeiro administrador com `node room-server.mjs create-admin usuario Apelido`, fornecendo a senha pela entrada padrão. Depois, inicie o servidor normalmente e configure HTTPS e proxy WebSocket. Execute o provisionamento inicial com o serviço parado.

Para ativar o Google Drive pessoal, habilite a Drive API no projeto Google Cloud e autorize a conta proprietária com OAuth, acesso offline e escopo `https://www.googleapis.com/auth/drive.file`. Configure no servidor `CORINGA_GOOGLE_CLIENT_ID`, `CORINGA_GOOGLE_CLIENT_SECRET` e `CORINGA_GOOGLE_REFRESH_TOKEN`. `CORINGA_GOOGLE_FOLDER_ID` é opcional e deve apontar para uma pasta privada acessível ao aplicativo. Guarde as credenciais no arquivo de ambiente do serviço, com acesso restrito, e reinicie o serviço. Ao entrar novamente, o Coringa passa a oferecer a biblioteca e upload. O servidor transmite o arquivo para uma sessão de upload do Drive, com máximo de 64 MiB e três envios concorrentes. Caso um envio falhe, o trecho fica no cliente para tentar novamente ou salvar no PC.

Conta um participante por câmera. O placar local pode ser exportado em JSON e apagado em **Zerar**. Renomear preserva a sessão, o tempo e os pontos; se o histórico já contém os dois apelidos, os totais locais são unidos. O armazenamento do aplicativo é separado do navegador usado anteriormente.

### Placar da call

Envie o instalador ou o [link da versão mais recente](https://github.com/G1xz/Coringa/releases/latest) para seus amigos. Quem escolher o ZIP portátil precisa trocar os arquivos manualmente nas próximas versões. Não precisa instalar Node.js.

1. O anfitrião informa seu apelido e clica em **Criar lobby online**.
2. Quando conectar, clica em **Copiar convite** e envia o texto `CORINGA1.…` para a turma.
3. Os amigos informam seus apelidos, colam o texto em **Convite do lobby** e clicam em **Entrar com convite**.
4. Cada pessoa clica em **Começar a contar** no próprio computador. O placar do lobby aparece para todos.

O convite contém o endereço e o código do lobby; os participantes não precisam configurar servidor, roteador, porta ou conta Cloudflare. O anfitrião mantém o aplicativo aberto ou na bandeja durante a call. Se ele usar **Sair do Coringa**, o lobby online encerra. Para a próxima call, crie outro lobby e mande o convite novo.

A implementação inicia o servidor de lobby em loopback e o expõe temporariamente por HTTPS usando [Cloudflare Quick Tunnels](https://developers.cloudflare.com/tunnel/get-started/quick-tunnels/). Trata-se de um lobby temporário para experimentar com a turma, sem garantia de disponibilidade ou endereço permanente. O conector não expõe os arquivos locais da aplicação. Apelidos, contagens, status e as prévias de câmera ativadas pelos participantes passam pelo serviço; a análise facial continua local.

### Câmeras do lobby

A grade **As câmeras da call** mostra uma prévia de cada participante, com seu apelido. A opção **Compartilhar minha câmera no lobby** controla o envio da própria imagem; ela está visível antes de iniciar e pode ser desligada a qualquer momento. Ao pausar a contagem, desligar o compartilhamento ou sair, a imagem deixa de ser exibida aos outros. É necessário usar esta versão tanto no anfitrião quanto nos participantes.

As câmeras enviam prévias de 320×240 por WebSocket, com até 10 quadros por segundo conforme a conexão. Em **Compartilhar tela**, escolha um monitor ou janela. **Compartilhar som do Windows** inclui o áudio do sistema, inclusive de outros aplicativos. Quem estiver na call pode usar **Ouvir telas compartilhadas** para silenciar a reprodução. O servidor retransmite o áudio para os membros do mesmo canal e mantém a última imagem de cada fonte em memória.

O conector incluído é `cloudflared` **2026.11.2**, obtido do [release oficial](https://github.com/cloudflare/cloudflared/releases/tag/2026.11.2), SHA-256 `555b46c85582461d189cac30d14ad05480d612613801be9f110b8ce08c5b2113`. Sua licença acompanha o pacote em `resources/CLOUDFLARED-LICENSE`. Ele só inicia ao criar lobby online e é encerrado junto com o aplicativo. Não se instala como serviço do Windows. Se o DNS local ainda não conhece um domínio novo de lobby, as requisições do app podem consultar os resolvers públicos da Cloudflare para esse domínio, mantendo a validação TLS e sem mudar o DNS do sistema.

O contador da sala é independente do histórico local. O apelido pode mudar a qualquer momento. O cliente guarda a identificação da sua participação para reentrar no mesmo lobby sem duplicar linhas nem perder a pontuação. O placar atualiza aproximadamente a cada 2,5 s, com reenvio após falhas de conexão. As credenciais de participação ficam em `lobby-sessions.json` no diretório de dados do aplicativo; não compartilhe esse arquivo. Salas ficam em memória, expiram após 24 h sem atividade e são perdidas ao reiniciar o anfitrião. Não há ranking permanente ou proteção contra clientes que inventem contagens nesta versão.

O app não precisa se integrar ao Discord: cada participante mede sua própria câmera e entra na mesma sala. Alguns drivers não permitem usar a câmera simultaneamente em dois programas; se isso acontecer, a câmera fica em apenas um deles ou é necessário um dispositivo virtual compatível.

### Servidor do placar

**Criar lobby online já inicia o servidor temporário e a conexão pública automaticamente.** As opções em **Conexão manual / rede local** são alternativas para quem prefere usar uma rede/VPN ou hospedar um servidor permanente. `localhost` na conexão manual só funciona para participantes de teste na mesma máquina.

Para teste local:

No aplicativo, use **Hospedar neste computador**, depois **Criar sala**. O app mostra os endereços de rede para os amigos. Esse servidor fica ativo enquanto o Coringa do anfitrião continuar aberto na bandeja. Isso atende a computadores na mesma rede ou VPN; não cria um servidor público na internet. Se necessário, permita a porta 3210 no firewall do anfitrião. Como alternativa pelo código:

```sh
npm run start:rooms
```

Para computadores na mesma rede ou VPN, inicie no computador anfitrião com `HOST=0.0.0.0`. Em PowerShell:

```powershell
$env:HOST = '0.0.0.0'
npm run start:rooms
```

Todos usam `http://IP-DO-ANFITRIAO:3210` no campo do servidor. O anfitrião precisa permitir a conexão na porta 3210 no firewall. Os demais computadores não devem usar localhost.

Para hospedar um servidor permanente em vez do lobby temporário, publique `room-server.mjs` e `lib/room-server.mjs` em um endereço acessível, com HTTPS. Um `Dockerfile.rooms` está incluído; o servidor usa somente módulos nativos de Node, aceita `PORT` e `HOST` e oferece `/health`. O desktop comunica com ele por HTTP(S), sem precisar expor a câmera ou o servidor local de arquivos. O lobby online temporário não precisa desse procedimento nem de alteração de firewall.

O placar facial usa uma chave de armazenamento própria: contagens da versão antiga de áudio não se misturam com as novas.

## Privacidade

`getUserMedia` solicita `audio: false` e apenas vídeo. A política HTTP também bloqueia o microfone. A análise facial ocorre localmente. **Dentro de um lobby, se Compartilhar minha câmera estiver marcado, prévias da câmera são enviadas ao anfitrião e exibidas aos participantes pelo túnel Cloudflare.** Desmarcar permite continuar contando sem compartilhar a imagem. Não há gravação de clipes. **Fechar a janela mantém a câmera e o compartilhamento ativo na bandeja**; pausar ou sair libera a câmera e retira sua prévia do lobby. O convite dá acesso ao placar e às prévias: envie-o somente à turma.

## Atualizações automáticas e publicação

O instalador NSIS inclui `electron-updater` 6.8.11. Ele verifica o GitHub ao iniciar e a cada seis horas, baixa a versão estável nova e a instala ao sair, sem fechar uma call automaticamente. A integridade do download é conferida pelo manifesto de atualização gerado no build. O mecanismo depende de a Release e seus arquivos estarem publicados no repositório configurado.

O workflow `.github/workflows/release.yml` gera e publica o instalador, o blockmap e `latest.yml` ao alterar a versão no `package.json` e enviar para `main`, ou ao enviar uma tag `v*`. O token de publicação é o `GITHUB_TOKEN` do próprio Actions; não há token de administrador dentro do app. Para uma release manual, envie os três arquivos de `dist/installer` para uma Release pública (não rascunho) da mesma versão. O build local não publica nada por conta própria.

```sh
npm run build:installer
```

## Testes

```sh
npm test
npx playwright install chromium
npm run test:smoke
npm run test:desktop
npm run test:tunnel
```

Os testes verificam regras faciais, convite, servidor com dois clientes independentes, autorização, retries e expiração. Chromium e Electron carregam o modelo real com câmera sintética sem rosto e testam a interface com expressões simuladas. O Electron verifica criar/copiar/entrar com convite, contagem a cada quatro segundos em segundo plano e liberação da câmera. Por padrão, seu transporte online é substituído por um servidor de teste local. `npm run test:tunnel` precisa de internet e verifica o HTTPS público real, dois participantes e sincronização; o túnel de teste é encerrado ao terminar. Defina `CORINGA_TEST_REAL_TUNNEL=1` para testar também a interface Electron pelo túnel real. Esses testes não estabelecem precisão acústica ou facial com risadas reais.

Para gerar o aplicativo Windows x64:

```sh
npm run setup
npm run build:desktop
```

O pacote sai em `dist/Coringa-win32-x64`. Distribua a pasta inteira, incluindo `resources`, não somente o executável. O binário de desenvolvimento não possui assinatura digital ou atualização automática.

## Modelo e implementação

- [MediaPipe Face Landmarker — documentação Google](https://ai.google.dev/edge/mediapipe/solutions/vision/face_landmarker/web_js).
- Modelo `face_landmarker/float16/1`, [arquivo oficial](https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task).
- SHA-256: `64184e229b263107bc2b804c6625db1341ff2bb731874b0bcc2fe6544e0bc9ff`.
- [MediaPipe — código e licença Apache-2.0](https://github.com/google-ai-edge/mediapipe). Respeite os termos do modelo disponibilizado pelo Google ao redistribuí-lo. Os pesos não entram no Git nem no ZIP de código; são obtidos pelo setup.

HTML/CSS/JS sem framework, com wrapper Electron. `public/vision.js` carrega o modelo; `lib/detector.mjs` agrupa episódios; `public/app.js` cuida da captura; `desktop/main.cjs` mantém a janela e bandeja; `server.mjs` serve arquivos locais. `room-server.mjs` recebe apenas metadados do placar. Não há endpoint de análise ou upload de imagem/áudio.
