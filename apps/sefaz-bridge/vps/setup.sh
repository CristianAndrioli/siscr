#!/usr/bin/env bash
# Sobe a ponte na VPS (Ubuntu/Debian). Rodar de novo atualiza a imagem.
set -euo pipefail
cd "$(dirname "$0")"

if ! command -v docker >/dev/null 2>&1; then
  curl -fsSL https://get.docker.com | sudo sh
fi

if [ ! -f .env ]; then
  cp .env.example .env
  sed -i "s/^BRIDGE_TOKEN=$/BRIDGE_TOKEN=$(openssl rand -hex 32)/" .env
  echo "Criado vps/.env com BRIDGE_TOKEN gerado. Preencha TUNNEL_TOKEN e rode ./setup.sh de novo."
  exit 1
fi

sed -i 's/\r$//' .env
sudo docker compose up -d --build
sudo docker compose ps
echo
echo "Diagnóstico (IP de saída + handshake TLS com Sefin/SEFAZ):"
sudo docker compose exec -T bridge node -e "fetch('http://127.0.0.1:8788/diag').then(r=>r.text()).then(console.log)"
