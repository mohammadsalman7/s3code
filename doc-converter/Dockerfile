# Stage 1: build dependencies
FROM node:18-bookworm AS build

WORKDIR /function

COPY package*.json ./

# Install build tools (cmake, make, g++, etc.)
RUN apt-get update && \
    DEBIAN_FRONTEND=noninteractive apt-get install -y \
    cmake \
    build-essential \
    python3 \
    && rm -rf /var/lib/apt/lists/*

RUN npm install --production
RUN npm install aws-lambda-ric --no-audit --no-fund

# Stage 2: runtime
FROM node:18-bookworm-slim

WORKDIR /function

# Install conversion tools
RUN apt-get update && \
    DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends \
      libreoffice \
      poppler-utils \
      ghostscript \
      imagemagick \
      fonts-dejavu-core \
      zip \
      cmake \
      build-essential \
      python3 \
    && rm -rf /var/lib/apt/lists/*

COPY --from=build /function/node_modules ./node_modules
COPY --from=build /function/package.json ./package.json
COPY . .

ENTRYPOINT ["/usr/local/bin/npx", "aws-lambda-ric"]
CMD ["index.handler"]

