# Painel de caixa — Corsani

Painel em `painel.corsani.com.br` para lançar as entradas de caixa do dia e acompanhar os números.

- **Panorama (tela inicial):** placar do mês (faturamento, meta ou mínimo para pagar as contas, projeção, média de 30 dias, a pagar e saldo previsto), indicadores de saúde em verde, amarelo e vermelho, resultado gerencial (entradas × pagamentos e DRE estimado pelo markup), financeiro dos próximos 30 dias e, embaixo, a análise de vendas por período (total, médias, ritmo, calendário, dia da semana, maiores dias, destaques e forma de pagamento). Resultado e financeiro só aparecem para administradores.
- **Balanço do ano** (admin): relatório anual em linguagem simples, para salvar em PDF: resumo em frases, faturamento mês a mês contra o ano anterior, tabela do ano, formas de pagamento, dias da semana, trimestres, resultado estimado, despesas por tipo, maiores credores, pontualidade, ponto de equilíbrio e compromissos do ano seguinte.
- **Custos variáveis** (Contas a pagar → Ajustes da análise): % de imposto sobre a venda (DAS/Simples) e % de taxa de cartão. Ponto de equilíbrio = despesas fixas ÷ margem de contribuição (margem bruta − imposto − cartão). Os planos marcados como imposto sobre a venda saem das despesas fixas para não contar duas vezes.
- **Lançamentos:** data, valor, forma de pagamento e observação. Mostra o total do dia e a lista do mês, que pode ser exportada em CSV para o Excel.
- **Importar** (admin): carrega um CSV `data;valor;forma;observacao`.
- **Usuários** (admin): administradores fazem tudo; operadores lançam, editam e consultam, mas não excluem.

Feito em Node 22 sem dependências externas. Os dados ficam em SQLite, no arquivo `/data/painel.db`.

## Publicar no Easypanel (projeto `corsani`)

1. Em **+ Serviço → App**, crie um app com o nome `painel`.
2. Na aba **Fonte → Github**, preencha o proprietário `batistwillian-blip`, o repositório `corsani-site`, o ramo `main` e o caminho de build `/painel`.
3. Em **Build**, escolha **Dockerfile** e informe o arquivo `Dockerfile`.
4. Em **Ambiente**, defina:
   ```
   ADMIN_USER=willian
   ADMIN_PASSWORD=<senha forte, com pelo menos 8 caracteres>
   ADMIN_NAME=Willian
   ```
   Essas variáveis só criam o primeiro administrador, quando o banco ainda está vazio. Depois disso, a senha é trocada dentro do painel.
5. Em **Montagens**, adicione um **Volume** com o nome `painel-dados` e o caminho de montagem `/data`. **Sem esse volume, os lançamentos se perdem a cada implantação.**
6. Em **Domínios**, adicione `painel.corsani.com.br` com HTTPS ligado, apontando para a porta `3000`.
7. Clique em **Implantar**.

No Registro.br, crie um registro **A** com o nome `painel`, apontando para `151.242.41.75`.

## Rodar localmente

```bash
DATA_DIR=./data ADMIN_USER=admin ADMIN_PASSWORD=trocar-123 node server.js
```

Depois, abra http://localhost:3000.

## Integração com o CH (contas a pagar)

A integração usa o módulo **Integrador BI** do CH. A tela **Contas a pagar** fica visível só para administradores.

### Tela de contas a pagar

- **Raio-x:** total em aberto (vencido, hoje, até 30 dias, depois), vencidas, próximos 7 e 30 dias, pagas no mês, pontualidade dos últimos 90 dias, atraso médio, prazo médio, ticket médio e maior título.
- **Análise de vendas:** quanto é preciso vender no mês (padrão: o próximo). A meta mínima é o maior entre (a) as entradas para pagar tudo o que vence no mês, mais os vencidos e as despesas fora do CH, e (b) o ponto de equilíbrio, que é igual a despesas ÷ margem, sendo margem = markup ÷ (1 + markup). Com markup de 80%, a margem é de 44,4%. Compara com a previsão de entradas do caixa, mostra semana a semana e cenários de markup e pode gravar o valor como meta do mês no painel. Markup, planos de contas de mercadoria e despesas fora do CH ficam em **Ajustes da análise**, gravados no banco (`settings.ap_config`).
- **Agenda e compromissos:** agenda semanal, calendário do mês (toque no dia para ver os títulos), compromissos por mês, fluxo de 30 dias, vencidas por atraso, plano de contas, maiores credores e lista com filtros.

### Modo ponte (recomendado)

O CH fica na rede interna da loja. O script `public/ponte-ch.ps1` roda no servidor da loja: às 8:30, 12:00, 15:00 e 18:00, lê os títulos no CH (localhost) e **envia** para `POST /api/ch/push` por HTTPS. Nenhuma porta da loja fica aberta.

1. Copie `ponte-ch.ps1` (também disponível em `https://painel.corsani.com.br/ponte-ch.ps1`) para `C:\CorsaniPonte` no servidor da loja e preencha token e CNPJ no topo.
2. Rode uma vez: `powershell -ExecutionPolicy Bypass -File C:\CorsaniPonte\ponte-ch.ps1`. Ele cria `chave-ponte.txt` e mostra a linha `CH_PUSH_KEY=...`.
3. No Easypanel, em **Ambiente**, defina `CH_PUSH_KEY` com esse valor e clique em Implantar.
4. Rode o script de novo (PowerShell como administrador). Ele envia os títulos e cria sozinho a tarefa agendada **Corsani - Ponte CH**, todos os dias nos horários de `$Horarios` (8:30, 12:00, 15:00 e 18:00). Se o servidor estiver desligado num horário, a tarefa roda assim que ele ligar.

O script também cria a tarefa **Corsani - Ponte CH (pedidos)**, que a cada minuto pergunta ao painel (`GET /api/ch/pedido`) se alguém clicou em **Atualizar do CH**. Se houver pedido, ela lê o CH e envia na hora. A tela espera a resposta e se atualiza sozinha, sem rodar nada à mão. Um pedido sem resposta em 2 horas é descartado.

Para mudar os horários, edite `$Horarios` no script e rode-o de novo. No painel, defina `CH_HORARIOS` com os mesmos horários (padrão `08:30,12:00,15:00,18:00`): é por eles que a tela avisa quando um envio não chegou.

O token do CH fica só no servidor da loja. A chave da ponte (64 caracteres) só permite enviar títulos; chaves erradas bloqueiam o IP por 30 min após 20 tentativas. O log fica em `C:\CorsaniPonte\ponte-ch.log`.

### Modo busca direta (alternativo)

Só funciona se o CHServerWeb estiver acessível pela internet. Em **Ambiente**: `CH_URL`, `CH_TOKEN`, `CH_CNPJ` (só números), `CH_EMPRESA=1` e, opcionalmente, `CH_HORARIOS=08:30,12:00,15:00,18:00` (deixe vazio para usar `CH_SYNC_MIN`, a cada N minutos). Se `CH_PUSH_KEY` estiver definida, o modo ponte tem prioridade.
