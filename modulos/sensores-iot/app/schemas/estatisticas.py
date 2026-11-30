from typing import Optional

from pydantic import BaseModel


class Agregado(BaseModel):
    min: float
    max: float
    media: float


class EstatisticasResponse(BaseModel):
    sensor_id: int
    periodo_horas: int
    total_leituras: int
    temperatura: Optional[Agregado] = None
    umidade: Optional[Agregado] = None
