# Sensores IoT (estação meteorológica)

Pasta `modulos/sensores-iot/` do repositório https://github.com/iskisraell/perceptron-field-risk. Firmware em `firmware/src/main.cpp`, API em `app/`, testes em `tests/`.

API para coleta de leituras de sensores meteorológicos, com alerta automático por limiar. Tema 10 da CP1 de AICSS + Python.

Feita em FastAPI, com SQLAlchemy e Alembic. A pasta `firmware/` tem um ESP32 com DHT22 que envia leituras reais.

## Integrantes

Perceptron, 1TIAPZ1.

| Nome | RM |
|---|---|
| Israel Carneiro de Toledo | 573854 |
| Arthur Zeferino | 570858 |
| Suellen Pereira da Silva | 573862 |
| Giovanni Henrique Pereira Hessel | 570574 |

## Como funciona

Cada leitura grava temperatura, umidade e pressão de um sensor. Se a temperatura passar de 35°C, ou a umidade cair de 20%, a API cria um alerta na hora. Os limiares ficam no `.env`.

O status de cada sensor, online ou offline, sai da última leitura recebida. Sensor que nunca enviou, ou que ficou mais de 30 minutos sem enviar, aparece como offline. Nada disso é salvo, o status é calculado a cada requisição.

## Endpoints

| Método | Rota | O que faz |
|---|---|---|
| POST | `/sensores` | cadastra um sensor |
| GET | `/sensores` | lista sensores com status |
| GET | `/sensores/{id}` | mostra um sensor |
| PATCH | `/sensores/{id}` | edita um sensor |
| DELETE | `/sensores/{id}` | remove um sensor |
| POST | `/sensores/{id}/leituras` | registra leitura e avalia alertas |
| GET | `/leituras` | lista leituras, filtra por sensor |
| GET | `/sensores/{id}/estatisticas` | mín, máx e média do período |
| GET | `/alertas` | lista alertas |
| PATCH | `/alertas/{id}/resolver` | resolve um alerta |

A documentação interativa fica em `/docs` quando a API está no ar.

## Rodando

```
python3 -m venv venv
source venv/bin/activate        # Windows: venv\Scripts\activate
pip install -r requirements.txt
cp .env.example .env
alembic upgrade head
uvicorn app.main:app --reload
```

Depois abra http://127.0.0.1:8000/docs. O banco é SQLite por padrão. Para usar Postgres ou MySQL, troque a `DATABASE_URL` no `.env`.

## Testes

```
pip install -r requirements-dev.txt
pytest tests/ -v
```

## Firmware

A pasta `firmware/` tem um ESP32 com DHT22 que envia leituras para a API e mostra o resultado em LCD e LEDs. Compila com PlatformIO e roda no simulador Wokwi. Pinagem e instruções em `firmware/README.md`.
