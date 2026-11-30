from datetime import datetime
from typing import Optional

from pydantic import BaseModel, ConfigDict, Field


class SensorBase(BaseModel):
    nome: str = Field(..., min_length=1, max_length=100, examples=["Estação Jardins"])
    localizacao: Optional[str] = Field(None, max_length=150, examples=["São Paulo, SP"])
    latitude: Optional[float] = Field(None, examples=[-23.5614])
    longitude: Optional[float] = Field(None, examples=[-46.6558])


class SensorCreate(SensorBase):
    pass


class SensorUpdate(BaseModel):
    nome: Optional[str] = Field(None, min_length=1, max_length=100)
    localizacao: Optional[str] = Field(None, max_length=150)
    latitude: Optional[float] = None
    longitude: Optional[float] = None


class SensorResponse(SensorBase):
    model_config = ConfigDict(from_attributes=True)

    id: int
    criado_em: datetime
    ultima_leitura_em: Optional[datetime] = None
    status: str = Field(..., description="'online' ou 'offline', calculado dinamicamente")
