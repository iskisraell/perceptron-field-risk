from datetime import datetime
from typing import Optional

from pydantic import BaseModel, ConfigDict, Field


class LeituraCreate(BaseModel):
    temperatura: float = Field(..., ge=-50, le=80, examples=[27.4])
    umidade: float = Field(..., ge=0, le=100, examples=[62.0])
    pressao: Optional[float] = Field(None, ge=800, le=1100, examples=[1013.2])


class LeituraResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    sensor_id: int
    temperatura: float
    umidade: float
    pressao: Optional[float] = None
    registrado_em: datetime
