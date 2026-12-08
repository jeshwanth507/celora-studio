FROM python:3.11-slim

ENV PYTHONDONTWRITEBYTECODE=1     PYTHONUNBUFFERED=1     PORT=10000

RUN apt-get update && apt-get install -y --no-install-recommends     ffmpeg libgl1 libglib2.0-0 libpq5     && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY requirements.txt /app/
RUN pip install --no-cache-dir -r requirements.txt

COPY . /app/

RUN python manage.py makemigrations userapp --noinput && python manage.py migrate --noinput || true

EXPOSE 10000

CMD ["sh", "-c", "python manage.py migrate --noinput && gunicorn cartoonify.wsgi:application --bind 0.0.0.0:${PORT:-10000} --workers 1 --threads 4 --timeout 180"]
