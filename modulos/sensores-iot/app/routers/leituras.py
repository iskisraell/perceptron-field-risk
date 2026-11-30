from typing import Optional

from fastapi import APIRouter, Depends, status
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.schemas.leitura import LeituraCreate, LeituraResponse
from app.schemas.estatisticas import EstatisticasResponse
from app.services import meteorologia_service as service

router = APIRouter(tags=["Leituras"])


@router.post(
    "/sensores/{sensor_id}/leituras",
    response_model=LeituraResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Registrar uma nova leitura de um sensor (dispara avaliação automática de alertas)",
)
def registrar_leitura(sensor_id: int, dados: LeituraCreate, db: Session = Depends(get_db)):
    return service.registrar_leitura(db, sensor_id, dados)


@router.get(
    "/leituras",
    response_model=list[LeituraResponse],
    summary="Listar leituras (opcionalmente filtradas por sensor)",
)
def listar_leituras(sensor_id: Optional[int] = None, db: Session = Depends(get_db)):
    return service.listar_leituras(db, sensor_id)


@router.get(
    "/sensores/{sensor_id}/estatisticas",
    response_model=EstatisticasResponse,
    summary="Estatísticas agregadas (mín/máx/média) das leituras de um sensor num período",
)
def estatisticas_sensor(sensor_id: int, horas: int = 24, db: Session = Depends(get_db)):
    return service.estatisticas_sensor(db, sensor_id, horas)
