FROM node:22-bookworm
WORKDIR /work
COPY package.json package-lock.json .npmrc ./
RUN npm ci
COPY . .
CMD ["sleep", "infinity"]
