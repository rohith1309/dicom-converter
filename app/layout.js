export const metadata = {
  title: 'Echo Diastolic Function - AI (EDF-AI)',
  description: 'Doppler-Free 2D B-Mode Diastolic Dysfunction Grading & LAP Estimation',
};

export default function RootLayout({ children }) {
  return (
    <html lang="en">
      <body style={{ margin: 0, backgroundColor: '#f8fafc', color: '#0f172a', fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif' }}>
        {children}
      </body>
    </html>
  );
}
```[cite: 9]

#### `C:\echo-lvdd-ai\next.config.mjs`
```javascript
/** @type {import('next').NextConfig} */
const nextConfig = {
  output: 'standalone',
};

export default nextConfig;
```[cite: 9]

#### `C:\echo-lvdd-ai\package.json`
```json
{
  "name": "echo-lvdd-ai",
  "version": "1.0.0",
  "private": true,
  "scripts": {
    "dev": "next dev",
    "build": "next build",
    "start": "next start"
  },
  "dependencies": {
    "next": "^14.2.15",
    "react": "^18.3.1",
    "react-dom": "^18.3.1"
  }
}
```[cite: 9]

#### `C:\cardio-echo-ai\requirements.txt`
```text
fastapi
uvicorn[standard]
python-multipart
pydicom
pylibjpeg
pylibjpeg-libjpeg
opencv-python-headless
numpy
scipy
scikit-image
pandas
einops
pyyaml
requests
tqdm
timm
```[cite: 8]

#### `coolify/docker-compose.yml`
```yaml
services:
  frontend:
    build:
      context: ..
      dockerfile: coolify/Dockerfile.frontend
      args:
        NEXT_PUBLIC_ECHO_AI_URL: ${NEXT_PUBLIC_ECHO_AI_URL}
    environment:
      - NEXT_PUBLIC_ECHO_AI_URL=${NEXT_PUBLIC_ECHO_AI_URL}
    depends_on:
      backend:
        condition: service_healthy

  backend:
    build:
      context: ./backend
      dockerfile: Dockerfile
    environment:
      - ALLOWED_ORIGINS=${ALLOWED_ORIGINS:-*}
    volumes:
      - torch_cache:/root/.cache/torch/hub
    healthcheck:
      test: ["CMD", "curl", "-f", "http://localhost:8000/health"]
      interval: 30s
      timeout: 10s
      retries: 3
      start_period: 20s

volumes:
  torch_cache:
```[cite: 8]

#### `coolify/Dockerfile.frontend`
```dockerfile
FROM node:20-alpine AS builder
WORKDIR /app

COPY package*.json ./
RUN npm install

COPY . .

ARG NEXT_PUBLIC_ECHO_AI_URL
ENV NEXT_PUBLIC_ECHO_AI_URL=$NEXT_PUBLIC_ECHO_AI_URL
ENV NEXT_TELEMETRY_DISABLED=1

RUN npm run build

FROM node:20-alpine AS runner
WORKDIR /app

ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
ENV HOSTNAME="0.0.0.0"
ENV PORT=3000

COPY --from=builder /app/.next/standalone ./
COPY --from=builder /app/.next/static ./.next/static

EXPOSE 3000

CMD ["node", "server.js"]
```[cite: 8]

#### `coolify/backend/Dockerfile`
```dockerfile
FROM python:3.11-slim

WORKDIR /app

RUN apt-get update && apt-get install -y --no-install-recommends \
    libgl1 \
    libglib2.0-0 \
    git \
    curl \
    && rm -rf /var/lib/apt/lists/*

COPY requirements.txt .
RUN pip install --no-cache-dir torch torchvision --index-url https://download.pytorch.org/whl/cpu && \
    pip install --no-cache-dir -r requirements.txt

COPY server.py .

RUN python -c "import torch; torch.hub.load('CarDS-Yale/PanEcho', 'PanEcho', pretrained=True, activations=True, trust_repo=True)"

EXPOSE 8000

HEALTHCHECK --interval=30s --timeout=10s --start-period=20s --retries=3 \
  CMD curl -f http://localhost:8000/health || exit 1

CMD ["uvicorn", "server:app", "--host", "0.0.0.0", "--port", "8000"]
```[cite: 8]

#### `coolify/.env.coolify.example`
```env
NEXT_PUBLIC_ECHO_AI_URL=<your-coolify-backend-domain>/analyze-study
ALLOWED_ORIGINS=<your-coolify-frontend-domain>
```[cite: 8]
