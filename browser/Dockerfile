FROM node:26.15.0-trixie-slim@sha256:d1bc497dd8ceb2b022365a924f667bca16d1cfe64079911ede70f426a8346818

# A screen for the headed browser, and noVNC to watch it or log in by hand.
RUN apt-get update \
 && apt-get install -y --no-install-recommends xvfb x11vnc novnc websockify iproute2 \
 && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY package.json package-lock.json ./
ENV PLAYWRIGHT_BROWSERS_PATH=/ms-playwright
# --ignore-scripts: no install script runs; Chromium comes from Playwright's own installer.
RUN npm ci --ignore-scripts --no-audit --no-fund \
 && npx --no-install playwright install --with-deps chromium \
 && rm -rf /var/lib/apt/lists/* /root/.npm

COPY start.sh shot.mjs ./
# Our own start page on /: the screen only, no noVNC menu.
COPY index.html /usr/share/novnc/index.html
RUN mkdir /home/node/profile && chown node:node /home/node/profile
USER node
EXPOSE 8931 6080 8932
CMD ["bash", "/app/start.sh"]
