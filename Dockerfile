FROM nginxinc/nginx-unprivileged:1.27-alpine

COPY index.html styles.css audio.js piano.js /usr/share/nginx/html/

EXPOSE 8080
