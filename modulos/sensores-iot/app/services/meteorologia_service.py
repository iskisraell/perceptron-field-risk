from datetime import datetime, timezone, timedelta
from typing import Optional

from sqlalchemy.orm import Session
from fastapi import HTTPException, status

from app.core.config import settings
from app.models.sensor import Sensor
from app.models.leitura import Leitura
from app.models.alerta import Alerta, TipoAlerta
from app.schemas.sensor import SensorCreate, SensorUpdate
from app.schemas.leitura import LeituraCreate


# ---------- Sensores ----------

def criar_sensor(db: Session, dados: SensorCreate) -> Sensor:
    sensor = Sensor(**dados.model_dump())
    db.add(sensor)
    db.commit()
    db.refresh(sensor)
    return sensor


def listar_sensores(db: Session) -> list[Sensor]:
    return db.query(Sensor).all()


def buscar_sensor(db: Session, sensor_id: int) -> Sensor:
    sensor = db.query(Sensor).filter(Sensor.id == sensor_id).first()
    if not sensor:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Sensor não encontrado")
    return sensor


def atualizar_sensor(db: Session, sensor_id: int, dados: SensorUpdate) -> Sensor:
    sensor = buscar_sensor(db, sensor_id)
    for campo, valor in dados.model_dump(exclude_unset=True).items():
        setattr(sensor, campo, valor)
    db.commit()
    db.refresh(sensor)
    return sensor


def remover_sensor(db: Session, sensor_id: int) -> None:
    sensor = buscar_sensor(db, sensor_id)
    db.delete(sensor)
    db.commit()


def status_sensor(sensor: Sensor) -> str:
    """
    Regra de negócio: um sensor é considerado 'offline' se nunca reportou
    ou se sua última leitura é mais antiga que o limiar configurado.
    Calculado sob demanda — nunca fica armazenado desatualizado no banco.
    """
    if not sensor.ultima_leitura_em:
        return "offline"
    limite = datetime.now(timezone.utc) - timedelta(minutes=settings.minutos_sensor_offline)
    ultima = sensor.ultima_leitura_em
    if ultima.tzinfo is None:
        ultima = ultima.replace(tzinfo=timezone.utc)
    return "online" if ultima >= limite else "offline"


# ---------- Leituras + regra de alerta automático ----------

def registrar_leitura(db: Session, sensor_id: int, dados: LeituraCreate) -> Leitura:
    sensor = buscar_sensor(db, sensor_id)

    leitura = Leitura(sensor_id=sensor.id, **dados.model_dump())
    db.add(leitura)

    sensor.ultima_leitura_em = leitura.registrado_em or datetime.now(timezone.utc)

    _avaliar_alertas(db, sensor, leitura)

    db.commit()
    db.refresh(leitura)
    return leitura


def listar_leituras(db: Session, sensor_id: Optional[int] = None) -> list[Leitura]:
    query = db.query(Leitura)
    if sensor_id is not None:
        query = query.filter(Leitura.sensor_id == sensor_id)
    return query.order_by(Leitura.registrado_em.desc()).all()


def estatisticas_sensor(db: Session, sensor_id: int, horas: int = 24) -> dict:
    """
    Regra de negócio: agrega as leituras de um sensor numa janela de tempo
    (padrão últimas 24h) e devolve mín/máx/média de temperatura e umidade,
    além da contagem de leituras no período. Útil para dashboards e para
    decidir se um sensor está com comportamento anômalo ao longo do tempo,
    não só numa leitura isolada.
    """
    buscar_sensor(db, sensor_id)  # garante 404 se sensor não existir

    desde = datetime.now(timezone.utc) - timedelta(hours=horas)
    leituras = (
        db.query(Leitura)
        .filter(Leitura.sensor_id == sensor_id, Leitura.registrado_em >= desde)
        .all()
    )

    if not leituras:
        return {
            "sensor_id": sensor_id,
            "periodo_horas": horas,
            "total_leituras": 0,
            "temperatura": None,
            "umidade": None,
        }

    temperaturas = [l.temperatura for l in leituras]
    umidades = [l.umidade for l in leituras]

    return {
        "sensor_id": sensor_id,
        "periodo_horas": horas,
        "total_leituras": len(leituras),
        "temperatura": {
            "min": round(min(temperaturas), 2),
            "max": round(max(temperaturas), 2),
            "media": round(sum(temperaturas) / len(temperaturas), 2),
        },
        "umidade": {
            "min": round(min(umidades), 2),
            "max": round(max(umidades), 2),
            "media": round(sum(umidades) / len(umidades), 2),
        },
    }


def _avaliar_alertas(db: Session, sensor: Sensor, leitura: Leitura) -> None:
    """
    Núcleo da regra de negócio do sistema: uma leitura fora dos limiares
    configurados dispara automaticamente um alerta ativo. Isso roda dentro
    do mesmo fluxo de criação de leitura — o cliente da API nunca cria
    um alerta manualmente.
    """
    if leitura.temperatura > settings.limiar_temperatura_max:
        db.add(Alerta(
            sensor_id=sensor.id,
            tipo=TipoAlerta.TEMPERATURA_ALTA,
            mensagem=(
                f"Temperatura de {leitura.temperatura}°C acima do limite "
                f"de {settings.limiar_temperatura_max}°C"
            ),
        ))

    if leitura.umidade < settings.limiar_umidade_min:
        db.add(Alerta(
            sensor_id=sensor.id,
            tipo=TipoAlerta.UMIDADE_BAIXA,
            mensagem=(
                f"Umidade de {leitura.umidade}% abaixo do limite "
                f"de {settings.limiar_umidade_min}%"
            ),
        ))


# ---------- Alertas ----------

def listar_alertas(db: Session, apenas_ativos: bool = True) -> list[Alerta]:
    query = db.query(Alerta)
    if apenas_ativos:
        query = query.filter(Alerta.ativo.is_(True))
    return query.order_by(Alerta.criado_em.desc()).all()


def resolver_alerta(db: Session, alerta_id: int) -> Alerta:
    alerta = db.query(Alerta).filter(Alerta.id == alerta_id).first()
    if not alerta:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Alerta não encontrado")
    if not alerta.ativo:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Alerta já está resolvido")

    alerta.ativo = False
    alerta.resolvido_em = datetime.now(timezone.utc)
    db.commit()
    db.refresh(alerta)
    return alerta
