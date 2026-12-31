# syntax=docker/dockerfile:1
FROM node:22-bookworm-slim AS byg
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY tsconfig.json tsconfig.build.json ./
COPY src src
RUN npm run build && npm prune --omit=dev

# Ubuntu 24.04 har den version af Tesseract, som Barfoed-reglen er prøvet med.
FROM ubuntu:24.04
RUN apt-get update \
  && apt-get install -y --no-install-recommends ca-certificates poppler-utils tesseract-ocr tesseract-ocr-eng \
  && rm -rf /var/lib/apt/lists/* \
  && useradd --uid 10001 --user-group --no-create-home app \
  && mkdir -m 755 /opt/tessdata
COPY --from=byg /usr/local/bin/node /usr/local/bin/node
# Den danske model skal være fra tessdata_best. Den fra tesseract-ocr-dan læser "51" som "57" på Barfoeds billeder.
ADD --checksum=sha256:28901bf4b58a657b511fddafce4ce245a1f21c5ee075734b479d01ab8d4cb6a5 --chmod=644 \
  https://raw.githubusercontent.com/tesseract-ocr/tessdata_best/4.1.0/dan.traineddata /opt/tessdata/dan.traineddata
RUN ln -s /usr/share/tesseract-ocr/5/tessdata/eng.traineddata /opt/tessdata/eng.traineddata \
  && install -d -o app -g app -m 700 /data
WORKDIR /app
COPY --from=byg /app/package.json ./
COPY --from=byg /app/node_modules node_modules
COPY --from=byg /app/dist dist
COPY config config
# Tokens og eksempler skal overleve en ny version, så de ligger på et volume i /data.
ENV NODE_ENV=production TESSDATA_DIR=/opt/tessdata \
  MINUBA_TOKEN_FILE=/data/tokens/minuba-refresh-token M365_TOKEN_FILE=/data/tokens/m365-refresh-token EKSEMPEL_MAPPE=/data/eksempler
USER app
VOLUME /data
CMD ["node", "dist/worker/main.js"]
