# corsani-site

Site da **Corsani Materiais de Construção** (Ilhota/SC): www.corsani.com.br

Página única em HTML puro (`public/index.html`, com imagens embutidas), servida por nginx.

## Deploy (Easypanel, servidor Resan Cloud)

Projeto próprio **corsani** no Easypanel, separado do projeto **aura**.

1. Easypanel: **Create Project** → `corsani`.
2. Dentro dele: **+ Service → App** → nome `site`.
3. **Source**: GitHub → repositório `batistwillian-blip/corsani-site`, branch `main`.
4. **Build**: *Dockerfile* (caminho `Dockerfile`).
5. **Domains**: adicionar `www.corsani.com.br` e `corsani.com.br`, ambos com HTTPS, porta **80**.
6. **Deploy**.

O nginx redireciona `corsani.com.br` para `https://www.corsani.com.br`.
Health check: `GET /healthz` → `ok`.

## DNS (Registro.br)

| Tipo | Nome | Valor |
|------|------|-------|
| A | corsani.com.br (vazio) | IP do servidor |
| A | www | IP do servidor |

Não mexer nos registros MX (e-mail).

## Atualizar o site

Editar `public/index.html`, fazer push na `main` e clicar em **Deploy** no Easypanel (auto-deploy desligado).
