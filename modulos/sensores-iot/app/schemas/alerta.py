from datetime import datetime
from typing import Optional

from pydantic import BaseModel, ConfigDict

from app.models.alerta import TipoAlerta


class AlertaResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    sensor_id: int
    tipo: TipoAlerta
    mensagem: str
    ativo: bool
    criado_em: datetime
    resolvido_em: Optional[datetime] = None
