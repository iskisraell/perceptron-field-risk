from fastapi import APIRouter, Depends, status
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.schemas.sensor import SensorCreate, SensorUpdate, SensorResponse
from app.services import meteorologia_service as service

router = APIRouter(prefix="/sensores", tags=["Sensores"])


def _to_response(sensor) -> SensorResponse:
    return SensorResponse(
        id=sensor.id,
        nome=sensor.nome,
        localizacao=sensor.localizacao,
        latitude=sensor.latitude,
        longitude=sensor.longitude,
        criado_em=sensor.criado_em,
        ultima_leitura_em=sensor.ultima_leitura_em,
        status=service.status_sensor(sensor),
    )


@router.post("", response_model=SensorResponse, status_code=status.HTTP_201_CREATED,
             summary="Cadastrar um novo sensor")
def criar_sensor(dados: SensorCreate, db: Session = Depends(get_db)):
    sensor = service.criar_sensor(db, dados)
    return _to_response(sensor)


@router.get("", response_model=list[SensorResponse], summary="Listar todos os sensores")
def listar_sensores(db: Session = Depends(get_db)):
    sensores = service.listar_sensores(db)
    return [_to_response(s) for s in sensores]


@router.get("/{sensor_id}", response_model=SensorResponse, summary="Buscar um sensor por ID")
def buscar_sensor(sensor_id: int, db: Session = Depends(get_db)):
    sensor = service.buscar_sensor(db, sensor_id)
    return _to_response(sensor)


@router.patch("/{sensor_id}", response_model=SensorResponse, summary="Atualizar dados de um sensor")
def atualizar_sensor(sensor_id: int, dados: SensorUpdate, db: Session = Depends(get_db)):
    sensor = service.atualizar_sensor(db, sensor_id, dados)
    return _to_response(sensor)


@router.delete("/{sensor_id}", status_code=status.HTTP_204_NO_CONTENT, summary="Remover um sensor")
def remover_sensor(sensor_id: int, db: Session = Depends(get_db)):
    service.remover_sensor(db, sensor_id)
