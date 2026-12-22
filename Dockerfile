FROM node:26-alpine
WORKDIR /app
ENV HOST=0.0.0.0 PORT=8080
COPY --chown=node:node web/ ./web/
COPY --chown=node:node server.mjs ./
USER node
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s CMD ["node", "-e", "fetch('http://127.0.0.1:'+process.env.PORT+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"]
CMD ["node", "server.mjs"]
