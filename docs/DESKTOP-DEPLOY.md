# 💻 HiAnoter — Execução Desktop e Deploy Web/Servidor

Este guia cobre tudo o que um usuário, administrador ou agente de IA precisa para rodar o **HiAnoter** localmente (Windows, Linux, macOS), expor na rede local ou publicar em um servidor de produção com HTTPS e gateway patrocinado.

---

## 1. Pré-requisitos

| Ferramenta | Versão mínima | Instalação rápida |
|---|---|---|
| **Python** | 3.11+ (3.12/3.13 recomendados) | Windows: `winget install Python.Python.3.12` · macOS: `brew install python` · Ubuntu/Debian: `sudo apt install python3 python3-venv` |
| **Node.js + npm** | 18+ (22+ se também compilar Android) | Windows: `winget install OpenJS.NodeJS.LTS` · macOS: `brew install node` · Linux: NodeSource / nvm |
| **FFmpeg** | Qualquer versão recente no `PATH` | Windows: `winget install Gyan.FFmpeg` · macOS: `brew install ffmpeg` · Ubuntu/Debian: `sudo apt install ffmpeg` |

> O HiAnoter roda **nativamente** em um único processo (FastAPI serve a API e o bundle estático do React compilado em `frontend/dist/`). Não requer Docker.

---

## 2. Execução Rápida (Scripts Prontos)

Os scripts verificam pré-requisitos, criam `.venv`, instalam dependências Python (com cache por hash de `backend/requirements.txt`), criam `backend/.env` se ausente, compilam `frontend/dist/` e iniciam o servidor em `http://localhost:8000`.

### Windows

```powershell
# Execucao padrao (tambem funciona com duplo clique em run.bat)
.\run.bat

# Execucao com opcoes avancadas via PowerShell
.\scripts\desktop\run.ps1 -Dev                   # Backend :8000 (--reload) + Vite :5173
.\scripts\desktop\run.ps1 -Gpu                   # Compila whisper.cpp Vulkan (AMD/Intel) na 1a vez
.\scripts\desktop\run.ps1 -Setup                 # Reinstala dependencias e recompila o frontend
.\scripts\desktop\run.ps1 -NoBrowser -Port 8080  # Sem abrir navegador, em porta customizada

# Apenas preparar dependencias sem iniciar o servidor
.\scripts\desktop\setup.bat
```

### Linux e macOS

```bash
chmod +x run.sh scripts/desktop/*.sh

./run.sh         # Producao local em http://0.0.0.0:8000
./run.sh dev     # Backend :8000 (--reload) + Vite :5173
./run.sh gpu     # Compila whisper.cpp Vulkan/GPU na 1a execucao
./run.sh setup   # Reinstala dependencias e recompila o frontend

# Apenas preparar dependencias sem iniciar o servidor
./scripts/desktop/setup.sh

# Porta/host customizados
HOST=127.0.0.1 PORT=8080 ./run.sh
```

---

## 3. Execução Manual (Passo a Passo)

Útil para depuração, CI ou servidores onde você prefere controlar cada etapa:

```bash
# 1. Criar e ativar o ambiente virtual Python
python -m venv .venv
# Windows PowerShell: .venv\Scripts\Activate.ps1
# Windows CMD:        .venv\Scripts\activate.bat
# Linux / macOS:      source .venv/bin/activate

# 2. Instalar dependencias do backend
pip install --upgrade pip
pip install -r backend/requirements.txt

# 3. Preparar arquivo de ambiente (opcional — tudo pode ser configurado pela interface)
cp backend/.env.example backend/.env

# 4. Instalar dependencias e compilar o frontend
cd frontend
npm ci
npm run build
cd ..

# 5. Iniciar o servidor unificado (execute a partir de backend/ para carregar backend/.env)
cd backend
uvicorn app.main:app --host 0.0.0.0 --port 8000
```

> **Modo desenvolvimento manual:** rode o backend com `--reload` no terminal 1 e `cd frontend && npm run dev` no terminal 2 (Vite abre em `http://localhost:5173` com proxy para `:8000`).

> ⚠️ **Importante sobre o CWD:** `backend/app/config.py` lê `.env` relativo ao diretório atual. Por isso, inicie o Uvicorn **dentro de `backend/`** (como fazem os scripts oficiais) ou exporte variáveis de ambiente diretamente no sistema.

---

## 4. Aceleração por GPU (Transcrição Local)

A detecção de hardware (`backend/app/device.py`) ocorre automaticamente no boot e fica visível em `GET /api/health`:

| Hardware | Motor selecionado | Ação necessária |
|---|---|---|
| **NVIDIA (CUDA)** | `faster-whisper` (`float16` se VRAM ≥ 8 GB, senão `int8_float16`) | Automático com driver NVIDIA/CUDA instalado. |
| **Apple Silicon (macOS)** | `pywhispercpp` (Metal) | Automático no wheel do macOS. |
| **AMD / Intel (Windows)** | `pywhispercpp` (Vulkan) | O wheel padrão do pip é CPU-only. Rode `.\scripts\desktop\build-whisper-cpp.ps1` (requer CMake, MSVC Build Tools e Vulkan SDK). |
| **AMD / Intel (Linux)** | `pywhispercpp` (Vulkan ou ROCm) | Rode `./scripts/desktop/build-whisper-cpp.sh vulkan` (ou `rocm` / `cuda`). |
| **Somente CPU** | `faster-whisper` (`cpu` / `int8`) | Automático. |

---

## 5. Acesso na Rede Local (Celulares, Tablets e Outros PCs)

O servidor escuta em `0.0.0.0:8000` por padrão e pode ser acessado por `http://<IP-DO-PC>:8000` em qualquer aparelho na mesma rede Wi-Fi.

- **Consultar biblioteca, importar arquivos, gerar resumos e mapas**: funciona via HTTP na rede local.
- **Gravar pelo microfone no navegador do celular**: navegadores bloqueiam `getUserMedia()` em HTTP fora de `localhost`. Para gravar direto do navegador mobile, publique o HiAnoter atrás de **HTTPS com certificado confiável** (Seção 6).
- **Conectar o App Android ao servidor do PC**: no app Android, abra **Configurações → Avançado → Servidor remoto** e informe `http://<IP-DO-PC>:8000` (ou a URL HTTPS). Nesse modo, o PC executa a transcrição com FFmpeg/GPU enquanto o app Android atua como cliente nativo.

---

## 6. Deploy em Produção (VPS / Servidor Linux)

Para rodar o HiAnoter de forma permanente em um servidor Linux acessível pela internet:

### 6.1 Segurança Antes de Expor na Internet

1. **Defina proteção de acesso**: configure uma **senha** (Onboarding ou Configurações → Segurança) e/ou um `AUTH_TOKEN` forte em `backend/.env`.
2. **Escute apenas em `127.0.0.1`** no Uvicorn e deixe o proxy reverso (Caddy ou Nginx) terminar TLS/HTTPS na porta 443.
3. **Mantenha `DATA_DIR` em volume persistente com backup**: por padrão tudo fica dentro de `DATA_DIR` (banco `hinoter.db`, `settings.json`, `uploads/`, `audio/`, `documents/`, `models/`).
4. **Esqueceu a senha?** Execute na raiz do repositório (não apaga gravações):
   ```bash
   .venv/bin/python3 backend/reset_auth.py
   # Windows: .venv\Scripts\python.exe backend\reset_auth.py
   ```

### 6.2 Serviço `systemd` (`/etc/systemd/system/hianoter.service`)

```ini
[Unit]
Description=HiAnoter FastAPI Server
After=network.target

[Service]
Type=simple
User=hianoter
WorkingDirectory=/opt/hianoter/backend
EnvironmentFile=-/opt/hianoter/backend/.env
ExecStart=/opt/hianoter/.venv/bin/python3 -m uvicorn app.main:app --host 127.0.0.1 --port 8000 --proxy-headers
Restart=on-failure
RestartSec=5

[Install]
WantedBy=multi-user.target
```

Ativação:

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now hianoter
sudo systemctl status hianoter
curl -fsS http://127.0.0.1:8000/api/health
```

> ⚠️ **Importante:** use **1 único worker** no Uvicorn (`--workers 1`, padrão), pois a fila `PipelineQueue` e o hub SSE (`EventHub`) são em memória no processo. Para processar múltiplos áudios simultaneamente, ajuste `PIPELINE_CONCURRENCY` (1 a 4) em `backend/.env` ou nas Configurações.

### 6.3 Proxy Reverso HTTPS (SSE + Uploads Grandes)

#### Opção A: Caddy (HTTPS automático via Let's Encrypt)

```caddyfile
hianoter.seudominio.com {
    reverse_proxy 127.0.0.1:8000 {
        flush_interval -1
    }
}
```

#### Opção B: Nginx

```nginx
server {
    listen 443 ssl http2;
    server_name hianoter.seudominio.com;

    # Certificado TLS (ex.: Certbot / Let's Encrypt)
    ssl_certificate     /etc/letsencrypt/live/hianoter.seudominio.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/hianoter.seudominio.com/privkey.pem;

    # Permitir uploads grandes de audio/video (alinhe com MAX_UPLOAD_MB)
    client_max_body_size 350M;

    location / {
        proxy_pass http://127.0.0.1:8000;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;

        # Essencial para SSE (/api/recordings/*/stream e /events/stream)
        proxy_buffering off;
        proxy_cache off;
        proxy_read_timeout 3600s;
        proxy_send_timeout 3600s;
    }
}
```

### 6.4 Checklist Pós-Deploy

- [ ] `GET https://hianoter.seudominio.com/api/health` retorna `{"status": "ok", ...}`.
- [ ] `GET https://hianoter.seudominio.com/api/auth/status` confirma autenticação ativa (`"enabled": true`).
- [ ] Upload de áudio + SSE em tempo real funcionando sem timeout/buffering.
- [ ] Botão **Configurações → Testar configuração** valida FFmpeg, transcrição e IA.
- [ ] Backup testado via **Configurações → Backup e Restauração** (ou cópia periódica de `DATA_DIR`).

---

## 7. Deploy do Gateway do Modo Patrocinado (`sponsored_gateway.py`)

O **Modo Patrocinado** permite oferecer transcrição (`openai/whisper-large-v3-turbo`) e resumos/chat (`~deepseek/deepseek-flash-latest`) sem exigir chave de API do usuário final, com controle diário de cotas por IP e global.

Na versão **web** (ou em APKs Android compilados sem chave embutida), execute `backend/sponsored_gateway.py` como um **serviço separado** do servidor principal do HiAnoter:

```bash
cd backend
export SPONSORED_OPENROUTER_API_KEY="sk-or-v1-sua-chave-com-limite-de-credito"
export SPONSORED_DAILY_REQUESTS=200
export SPONSORED_DAILY_REQUESTS_PER_IP=30
export SPONSORED_QUOTA_DB=/var/lib/hianoter/sponsored-quota.sqlite3

../.venv/bin/python3 -m uvicorn sponsored_gateway:app \
  --host 127.0.0.1 --port 8766 \
  --proxy-headers --forwarded-allow-ips="127.0.0.1"
```

### Variáveis do Gateway

| Variável | Padrão | Descrição |
|---|---|---|
| `SPONSORED_OPENROUTER_API_KEY` | *(obrigatória)* | Chave dedicada do OpenRouter. **Defina limite de crédito no painel do OpenRouter.** |
| `SPONSORED_DAILY_REQUESTS` | `200` | Limite global de chamadas por dia (UTC). |
| `SPONSORED_DAILY_REQUESTS_PER_IP` | `30` | Limite diário por IP (UTC). Cada trecho de áudio e cada resumo/chat conta como 1 chamada. |
| `SPONSORED_QUOTA_DB` | `sponsored-quota.sqlite3` | Banco SQLite persistente de contabilização de cotas. |

### Conectando o HiAnoter ao Gateway

1. Publique o gateway por **HTTPS** (ex.: `https://gateway.seudominio.com/v1`).
2. Configure `SPONSORED_API_URL=https://gateway.seudominio.com/v1`:
   - No servidor desktop/web: em `backend/.env` ou variável de ambiente.
   - No build Android: como variável de ambiente antes de rodar `android.cmd release` (alternativa à chave embutida em `frontend/android/sponsored.properties`).
3. Configure rate limiting no proxy reverso e garanta que o Uvicorn só confie em `X-Forwarded-For` vindo do seu proxy (`--forwarded-allow-ips`).

> Sem `SPONSORED_API_URL` (HTTPS) nem chave embutida no APK Android, o modo patrocinado aparece automaticamente como indisponível na interface.
