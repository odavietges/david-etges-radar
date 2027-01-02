# THE PULSE · Agendador em homologação

O Worker utiliza quatro Cron Triggers UTC e um banco D1 para registrar cada janela. A chave composta por ambiente, data e janela impede que o mesmo evento seja aceito duas vezes. Só o workflow do GitHub pesquisa e publica. Este pacote não contém credenciais, rotas HTTP ou instruções para alterar DNS.

## Preparar a conta

1. Confirmar plano Workers Free, disponibilidade de quatro dos cinco Cron Triggers por conta e limites de D1. Medir o tempo de CPU em homologação. O limite gratuito por evento é de 10 ms. Não habilitar plano pago automaticamente.
2. Criar uma GitHub App privada, sem webhooks, instalada somente em odavietges/david-etges-radar, com Actions escrita, Contents leitura e Metadata leitura. A permissão de Actions abrange o repositório. Restringir o acesso ao Worker e à chave. Não cadastrar senha pessoal, chave do Codex ou token de usuário no agendador.
3. Em ambiente privado com Wrangler autenticado, copiar a pasta do agendador para fora do Git. Executar os comandos abaixo nessa cópia. Substituir REPLACE_WITH_D1_ID no wrangler.toml local pelo ID retornado e manter MODE em test.

```sh
npx wrangler d1 create pulse-sinop
```

4. Inicializar a tabela. Cadastrar CLIENT_ID e INSTALLATION_ID pelos prompts protegidos. Usar a chave privada da App em PKCS#8 DER, codificada em base64, diretamente pelo fluxo protegido de entrada. A variável APP_PEM deve apontar para o arquivo protegido fora do repositório. Nunca exibir os valores, gravá-los em logs ou enviá-los por chat.

```sh
set -euo pipefail
npx wrangler d1 execute pulse-sinop --remote --file schema.sql
npx wrangler secret put CLIENT_ID
npx wrangler secret put INSTALLATION_ID
openssl pkcs8 -topk8 -nocrypt -in "$APP_PEM" -outform DER | openssl base64 -A | npx wrangler secret put PRIVATE_KEY_DER
npx wrangler deploy
```

## Critérios antes da ativação

- Em test, cada chamada dispara apenas testar-publicacao.yml na branch pulse/janelas-sinop. Conferir a identidade da App, a branch, a duração de CPU e os quatro resultados do GitHub. Se o ambiente de teste não estiver disponível, interromper a integração.
- Testar duplicidade, falha de autenticação, execução ativa, edição já existente e cancelamento. Um registro claimed sem confirmação bloqueia repetição automática. Investigar o histórico de Actions antes de qualquer ação manual. O estado sent indica aceitação do disparo, sem garantir publicação.
- Confirmar a revisão dos arquivos de workflow e a preservação dos testes. O publicador desta revisão remove os dois crons antigos. Integrar fora das janelas somente quando for possível ativar o Worker em seguida. Registrar o commit de integração para reversão. Garantir que não exista outro publicador ativo.
- Depois da integração, alterar MODE para live na configuração privada e implantar novamente. Verificar os eventos em UTC às 14h53, 15h33, 15h38 e 16h23. Atualizar a tarefa Avisar THE PULSE para 11h33 em America/Cuiaba e configurar uma conferência final às 12h23 apenas se a edição ainda não tiver sido anunciada. Preservar a antiga tarefa publicadora do ChatGPT pausada.
- Acompanhar sete dias, separando disparo, espera em fila, pesquisa, commit, Pages, verificação pública e confirmação do aviso. Comparar a cobertura por instrumento. Não prometer pontualidade a partir dos testes locais.

## Reversão

Suspender os disparos externos e confirmar que não há pesquisa em curso. Reverter somente a mudança operacional por um novo commit revisado, preservando as edições posteriores. Restaurar 05h30 e 06h45 no publicador e 07h30 no monitor e no aviso. Conferir o head, o Pages e a validação pública. Não usar force push, apagar histórico ou restaurar uma cópia antiga da página.

## Referências

- [Limites do Workers](https://developers.cloudflare.com/workers/platform/limits/)
- [Cron Triggers](https://developers.cloudflare.com/workers/configuration/cron-triggers/)
- [D1](https://developers.cloudflare.com/d1/platform/pricing/)
- [Tokens de instalação](https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/generating-an-installation-access-token-for-a-github-app)
- [Disparo de workflows](https://docs.github.com/en/rest/actions/workflows#create-a-workflow-dispatch-event)
