# JM Serviços — controle de ordens de serviço da JM Transportes

App de uma página só (`os.html`) para celular e computador, com o layout de apps de gestão de guincho
(barra inferior, menu lateral, abas e cartões) e as cores do site https://jmautossocorro.vercel.app
(grafite #171C23, aço #344B63, prata #C0C8D0). Tem modo escuro (padrão) e claro.

## Telas
- **Dashboard**: acionamentos ativos, serviços de hoje, faturamento e lucro do mês, a receber, notas a vencer.
- **Serviços** (abas):
  - *Dashboard*: serviços do mês, faturamento, serviços sem valor, pagamentos pendentes, serviços sem
    fechamento de lote, top faturamento por cliente / colaboradores / contratados / agregados e consulta por motorista.
  - *Serviços*: filtros por nome, placa, protocolo, mês, motorista, status e tipo; seleção múltipla para criar
    lote ou marcar recebido; exportar Excel.
  - *Lotes*: agrupa serviços não pagos por cliente para emitir a nota; “Sincronizar” atualiza o lote para
    Faturado/Pago conforme a nota.
  - *Notas Fiscais*: notas pendentes, total a receber e pago (líquido de retenções), filtros por período e status.
- **Acionamentos**: chamados em andamento em Cards, Lista ou Kanban (Tela TV), contadores do dia, motoristas
  disponíveis, mapa, envio dos dados ao motorista e aviso ao segurado pelo WhatsApp. Ao concluir, gera o serviço.
- **Checklists**: vistoria de coleta/entrega com itens, combustível, km, avarias e fotos; impressão.
- **Perfil**: dados da empresa (saem nas impressões), tema e som.
- Menu lateral: clientes/assistências, colaboradores e motoristas (próprio, contratado, agregado), caminhões,
  itens do checklist, relatório mensal, relatório de agregados (repasses), exportar dados e backup.

## Pedidos pelo site
`solicitar.html` é a página pública para clientes pedirem atendimento (nome, telefone, serviço, veículo, local com GPS,
destino, ocorrido). O pedido é gravado na tabela `jm_solicitacoes` do Supabase (projeto central-24h-jm) — o público só
consegue inserir. O app lê os pedidos pelas funções `jm_solicitacoes_listar` / `jm_solicitacoes_marcar`, que exigem a
chave secreta salva em **Perfil → Pedidos do site** (fica só no aparelho). Os pedidos aparecem no topo de
**Acionamentos**, com som e aviso no sino; **Aceitar** abre o acionamento já preenchido.

## IA (Vercel AI Gateway)
A função `api/ia.js` (Vercel Function) fala com o AI Gateway usando a variável `AI_GATEWAY_API_KEY` do projeto
`jm-servicos` (fica só no servidor). Ela só atende quem manda a mesma **chave secreta** de Perfil → Conexão online
(conferida no Supabase) e limita 20 pedidos por minuto. Modelo padrão `google/gemini-3-flash` (troque com `MODELO_IA`).
- **Resumo do dia/período** no Dashboard: a IA escreve 3 a 5 frases com os números da tela; gera sozinho quando os
  números mudam (no máximo a cada 30 min) e fica guardado no aparelho. O botão de atualizar força um novo.
- **Ler print ou PDF com IA** em Novo Serviço e Novo Acionamento: foto, print (viaNET, WhatsApp) ou PDF — inclusive
  escaneado — preenche protocolo, segurado, veículo, placa, origem, destino, valor, km, data, tipo e assistência.
- **Analisar fotos com IA** no Checklist: aponta avarias visíveis, itens para conferir e fotos faltando; na entrega
  compara com a coleta do mesmo serviço/placa. “Copiar avarias para o checklist” joga o texto no campo Avarias.

## Importar PDF da assistência
Em **Novo Acionamento** e **Novo Serviço** há o botão *Importar PDF da assistência*. O PDF é lido no próprio aparelho
(pdf.js) e o sistema procura protocolo, segurado, telefone, veículo, placa, cor, origem, destino, valor, km, data e a
assistência (cadastra automaticamente se for nova). PDF escaneado (imagem) não tem texto e não é lido.

## Como colocar no site
Copie `os.html` para a pasta do site (ao lado de `index.html`) e publique: `https://jmautossocorro.vercel.app/os.html`.
A página tem `noindex`.

## Dados e sincronização
Os dados ficam no navegador (localStorage, chave `jm-app-v2`; a versão anterior `jm-os-v1` é migrada). Com a chave
salva em **Perfil → Conexão online**, cada registro (serviços, acionamentos, lotes, notas, checklists, cadastros e
configurações) é enviado para a tabela `jm_app_registros` do Supabase e os outros aparelhos com a mesma chave recebem as
mudanças (a cada 20 s, ao voltar para o app e no botão atualizar). Alteração ainda não enviada vence a do servidor;
exclusões também são repassadas. O contador de numeração é mesclado pelo maior valor (no servidor e no app). Sem
internet, as alterações ficam guardadas e vão quando a conexão voltar. Com a sincronização ligada, restaurar backup só
**adiciona** o que não existe.
