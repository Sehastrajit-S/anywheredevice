FROM node:22-alpine
WORKDIR /app
COPY package.json package-lock.json* ./
RUN npm install --production
COPY src/ src/
COPY public/ public/
COPY devices.example.yaml .
# Inside a container the server must listen on all interfaces; publish it with -p 127.0.0.1:8895:8895
ENV HOST=0.0.0.0
EXPOSE 8895
CMD ["node", "src/server.js"]
