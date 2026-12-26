FROM node:22-alpine
WORKDIR /app
COPY package.json package-lock.json* ./
RUN npm install --production
COPY src/ src/
COPY public/ public/
COPY devices.example.yaml .
EXPOSE 8895
CMD ["node", "src/server.js"]
