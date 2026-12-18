# Meu Ponto

Aplicativo pessoal de controle de ponto (PWA), feito para jornada de segunda a sexta no formato 5x2: meta de 8h24 por dia e 42h por semana, com intervalo de 1h30.

## Como funciona

- Um toque registra entrada, saída pro intervalo, volta do intervalo e saída.
- Dashboard com anel do dia e painel girando entre hora de sair e gráfico da semana.
- Seção "Meu dia" com barrinha de progresso, curva de horas acumuladas e linha do tempo.
- Alerta quando falta bater algum toque e banco de horas acumulado.
- Registros salvos somente no aparelho (localStorage), sem login e sem servidor.
- Exportar/importar backup em JSON dentro do próprio aplicativo.

## Publicação

Site publicado na Vercel: https://meu-ponto-gregory.vercel.app

Os ícones PNG são gerados por `tools/generate-icons.py` (requer Pillow).
