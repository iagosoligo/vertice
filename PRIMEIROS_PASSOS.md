# Migrar o Vértice para o Claude Code — primeiros passos

## 0. Antes de tudo
Faz uma **cópia de segurança** da pasta do Vértice inteira (por exemplo, copia `C:\vertice` para um disco externo ou para a pasta Sync).

## 1. Pôr estes ficheiros na raiz da pasta do Vértice
A raiz é a pasta que contém `app\` (por exemplo `C:\vertice`; se ainda não renomeaste, `C:\nuvem`). Copia para lá:
- `CLAUDE.md`
- `.gitignore`
- a pasta `docs\` (com `MAPA_FICHEIROS.md` e `FUNCIONALIDADES.md`)

Fica assim: `C:\vertice\CLAUDE.md`, `C:\vertice\.gitignore`, `C:\vertice\docs\...`, `C:\vertice\app\...`

## 2. Instalar o Git
Descarrega o **Git para Windows** em https://git-scm.com e instala com as opções por defeito.

## 3. Instalar o Claude Code
A forma mais simples: a **app de desktop do Claude** (https://claude.ai/download) → separador **Code** → escolher a pasta
do Vértice. (Também existe no terminal e no VS Code; as instruções atuais estão em
https://docs.claude.com/en/docs/claude-code/overview.)

## 4. Primeira sessão (copia esta mensagem)
> Lê o CLAUDE.md. Inicializa o git nesta pasta, usando o .gitignore que já está cá. Confirma que as pastas de dados
> (projetos, dados, saidas, potree, extras) ficam de fora, e faz o primeiro commit "Vértice 0.7 — estado inicial".
> Depois diz-me quantos ficheiros entraram e o tamanho do repositório.

Ele vai pedir autorização para correr comandos: lê o que vai fazer e aceita.

## 5. Trabalho do dia a dia
- **Uma tarefa por sessão.** No fim, pede: *"verifica, atualiza a documentação e faz commit"*.
- Entre tarefas diferentes, começa uma sessão nova (ou usa `/clear`): gasta menos uso.
- Para testar com obras reais, pede para trabalhar numa **cópia** do projeto.
- Se algo correr mal: *"volta ao último commit"* (o git guarda tudo).
- Antes de mudanças grandes, pede primeiro a proposta: *"propõe a abordagem antes de escrever código"*.

## 6. Testes automáticos (opcional, recomendado)
Para ele poder testar as páginas sozinho (como eu fazia aqui), pede-lhe na primeira tarefa:
> Instala o Playwright no ambiente conda "nuvem" e prepara um projeto de ensaio (cópia de um projeto meu) para os testes.

## 7. E este chat?
Continua útil para pensar, desenhar soluções e as dúvidas de Civil 3D. Para mexer no código do Vértice, passa a ser no Claude Code.
