FROM node:22-bookworm
WORKDIR /work
COPY package.json package-lock.json .npmrc ./
RUN npm ci
COPY . .
RUN npm run build
RUN npm run lint
RUN npx --no-install jest --selectProjects unit --runInBand --coverage=false --silent
CMD ["sleep", "infinity"]
