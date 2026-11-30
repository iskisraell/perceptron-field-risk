import os

os.environ["DATABASE_URL"] = "sqlite:///./test.db"

import pytest
from fastapi.testclient import TestClient

from app.core.database import Base, engine
from app.main import app

client = TestClient(app)


@pytest.fixture(autouse=True)
def banco_limpo():
    Base.metadata.create_all(bind=engine)
    yield
    Base.metadata.drop_all(bind=engine)


def test_health_check():
    r = client.get("/")
    assert r.status_code == 200
    assert r.json()["status"] == "ok"


def test_criar_e_buscar_sensor():
    r = client.post("/sensores", json={"nome": "Estação A", "localizacao": "SP"})
    assert r.status_code == 201
    sensor_id = r.json()["id"]
    assert r.json()["status"] == "offline"  # nunca reportou ainda

    r = client.get(f"/sensores/{sensor_id}")
    assert r.status_code == 200


def test_sensor_inexistente_retorna_404():
    r = client.get("/sensores/999")
    assert r.status_code == 404


def test_leitura_critica_gera_alerta_automatico():
    sensor = client.post("/sensores", json={"nome": "Estação B"}).json()

    r = client.post(f"/sensores/{sensor['id']}/leituras", json={"temperatura": 42.0, "umidade": 5.0})
    assert r.status_code == 201

    r = client.get("/alertas")
    tipos = {a["tipo"] for a in r.json()}
    assert "TEMPERATURA_ALTA" in tipos
    assert "UMIDADE_BAIXA" in tipos


def test_leitura_normal_nao_gera_alerta():
    sensor = client.post("/sensores", json={"nome": "Estação C"}).json()
    client.post(f"/sensores/{sensor['id']}/leituras", json={"temperatura": 24.0, "umidade": 55.0})

    r = client.get("/alertas")
    assert all(a["sensor_id"] != sensor["id"] for a in r.json())


def test_payload_invalido_retorna_422():
    r = client.post("/sensores", json={"nome": ""})
    assert r.status_code == 422


def test_resolver_alerta():
    sensor = client.post("/sensores", json={"nome": "Estação D"}).json()
    client.post(f"/sensores/{sensor['id']}/leituras", json={"temperatura": 40.0, "umidade": 50.0})
    alerta_id = client.get("/alertas").json()[0]["id"]

    r = client.patch(f"/alertas/{alerta_id}/resolver")
    assert r.status_code == 200
    assert r.json()["ativo"] is False

    # resolver de novo deve falhar com 400 (já resolvido)
    r = client.patch(f"/alertas/{alerta_id}/resolver")
    assert r.status_code == 400


def test_estatisticas_sensor():
    sensor = client.post("/sensores", json={"nome": "Estação E"}).json()
    for temp, umid in [(20.0, 50.0), (25.0, 55.0), (30.0, 45.0)]:
        client.post(f"/sensores/{sensor['id']}/leituras", json={"temperatura": temp, "umidade": umid})

    r = client.get(f"/sensores/{sensor['id']}/estatisticas")
    assert r.status_code == 200
    dados = r.json()
    assert dados["total_leituras"] == 3
    assert dados["temperatura"]["media"] == 25.0
    assert dados["umidade"]["min"] == 45.0


def test_estatisticas_sensor_inexistente_retorna_404():
    r = client.get("/sensores/999/estatisticas")
    assert r.status_code == 404


def test_estatisticas_sem_leituras():
    sensor = client.post("/sensores", json={"nome": "Estação F"}).json()
    r = client.get(f"/sensores/{sensor['id']}/estatisticas")
    assert r.status_code == 200
    assert r.json()["total_leituras"] == 0
    assert r.json()["temperatura"] is None
