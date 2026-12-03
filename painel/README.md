# Painel de caixa — Corsani

Painel em `painel.corsani.com.br` para lançar as entradas de caixa do dia e acompanhar os números.

- **Painel:** total do período comparado com o período anterior, média por dia, melhor dia, entradas por dia ou semana, total por mês, média por dia da semana e divisão por forma de pagamento.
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
