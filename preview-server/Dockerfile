FROM node:22-slim

RUN apt-get update && apt-get install -y git && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# Install preview server deps
COPY package.json package-lock.json* ./
RUN npm install

# Copy source
COPY tsconfig.json ./
COPY src/ ./src/

# Build TypeScript
RUN npx tsc

# Clone the repo (will be mounted as volume in production)
# The repo volume should be mounted at /app/repo

EXPOSE 3100
EXPOSE 4321

CMD ["node", "dist/index.js"]
