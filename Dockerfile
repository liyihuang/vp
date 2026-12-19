FROM nginxinc/nginx-unprivileged:1.27-alpine

COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY index.html /usr/share/nginx/html/
COPY piano/ /usr/share/nginx/html/piano/
COPY pitch/ /usr/share/nginx/html/pitch/
COPY jianpu/ /usr/share/nginx/html/jianpu/

EXPOSE 8080
