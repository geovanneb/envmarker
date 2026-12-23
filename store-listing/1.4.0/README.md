# Environment Marker 1.4.0

Este diretório substitui as descrições e imagens de 1.3.x. Em cada idioma use `description.txt`, `release-notes.txt` e as cinco capturas em ordem numérica. Elas mostram faixa, popup, opções, lembrete e time. As páginas são fictícias. A conta de demonstração é local. A oferta paga é opcional. Os arquivos de fontes são anexos de revisão, separados dos instaladores.

## Chrome Web Store primeiro

Use o ZIP terminado em `-chrome.zip`, o ícone do pacote, cinco capturas 1280 × 800 e as peças 440 × 280 e 1400 × 560. Compare o SHA-256 com o registro de homologação antes do envio. O responsável pela publicação deve confrontar as respostas abaixo com o formulário atual e a [política de privacidade](../../PRIVACY.md). Confira se a [versão pública](https://github.com/geovanneb/envmarker/blob/master/PRIVACY.md) contém as mesmas declarações antes de enviar.

| Campo | Texto para revisão |
|---|---|
| Single purpose | Identify the active environment on user-selected sites with a colored label and an optional reminder before interacting. |
| storage | Store rules, preferences and optional team session information. Personal rules may sync via the browser. Large lists use local storage. |
| alarms | Refresh configured hosted rule files, optional team rules and remote notices periodically. |
| Host access | Users choose arbitrary sites. The content script compares their addresses locally and shows a label and reminder. Users can also import rules from a chosen HTTPS server. Local development supports loopback. |
| Remote code | No. Scripts ship with the extension. Configuration, notices and rules are data. No remote executable code is loaded. |
| Personal information and authentication | Disclose account identifiers and browser session credentials for optional Teams. Include the Firebase installation identifier and technical request data for notices, also without an account. Browser labels, version and check-in times support the session. Team rule IDs and preferred positions are sent when moving a team label. |
| Browsing | Page addresses are matched locally. Browsing history, page contents and reminder confirmations are not transmitted to the service. A configured file host receives the file request and ordinary network information. |
| Use | No data sales or advertising use. Respect Limited Use. The extension offers optional paid Teams. Personal labels and reminders work without an account. |

A finalidade e as permissões são as mesmas nos demais navegadores. Evite ativar campanha simultânea em banner, novidades e card. As imagens foram geradas sem anúncios remotos. Para reproduzir, rode `node store-listing/chrome-web-store/generate.mjs` na extensão com as dependências da extensão e de e2e instaladas. No Mac use Chrome for Testing sem outra sessão de testes em andamento, pois a automação muda o idioma desse navegador durante as capturas.

## Demais lojas

- Edge Add-ons usa `-edge.zip`. Use os textos e imagens sem marca do navegador, informe Teams como compra opcional e declare o acesso aos sites e o tratamento da sessão.
- Opera usa `-opera.zip` e `-opera-source.zip`. A partir da fonte, execute `npm ci` e `npm run package:opera` em Node 26. O gulpfile minifica código próprio e remove avaliação de strings do jscolor. Use os demais detalhes técnicos da nota de revisão AMO, exceto o consentimento próprio do Firefox.
- AMO usa `-firefox.zip`, `-firefox-source.zip` e [nota de revisão](../firefox-amo/reviewer.txt). Publicação desktop a partir do Firefox 140. Acrescente a exigência de versão e os limites de regex às [notas](../firefox-amo/notes.txt). Dados obrigatórios nenhum, opcionais technicalAndInteraction. A conexão voluntária do time é separada. Não selecionar Android nesta homologação.
- Safari para Mac usa o projeto `-safari-xcode.zip` e [metadados localizados](../app-store/listing.json). Versão 1.4.0, build 5. O titular deve confirmar o número livre no App Store Connect, assinar os dois alvos, revisar privacidade e validar acesso por site no arquivo assinado. Use imagens nativas nas dimensões solicitadas pelo App Store Connect. As capturas de Chromium não atestam execução no Safari.

## Conferência funcional

Abra example.com, ative o lembrete da regra EXAMPLE, escreva uma mensagem e salve. Recarregue a página, aguarde três segundos e confirme. Volte à aba após mais de um segundo. Confira a nova exibição e a permanência da faixa ao fechar. Revise a regra no popup. Teste busca, filtro, edição em lote e Desfazer. Importe somente expressões regulares dentro dos limites de complexidade. Regras já gravadas continuam disponíveis.
