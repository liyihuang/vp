FROM nginxinc/nginx-unprivileged:1.27-alpine

COPY index.html /usr/share/nginx/html/
COPY piano/ /usr/share/nginx/html/piano/
COPY pitch/ /usr/share/nginx/html/pitch/

EXPOSE 8080
