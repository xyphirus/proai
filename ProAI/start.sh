docker stop proai
docker rm proai
docker build -t proai .
docker run -d --name proai -p 20128:20128 --env-file .env -v proai-data:/app/data proai