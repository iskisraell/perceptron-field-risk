import enum
from datetime import datetime, timezone

from sqlalchemy import Column, Integer, String, DateTime, ForeignKey, Enum, Boolean
from sqlalchemy.orm import relationship

from app.core.database import Base


class TipoAlerta(str, enum.Enum):
    TEMPERATURA_ALTA = "TEMPERATURA_ALTA"
    UMIDADE_BAIXA = "UMIDADE_BAIXA"
    SENSOR_OFFLINE = "SENSOR_OFFLINE"


class Alerta(Base):
    """
    Gerado automaticamente pela camada de serviço (nunca criado manualmente
    pelo cliente da API) quando uma leitura viola um limiar configurado,
    ou quando um sensor para de reportar. Essa é a regra de negócio
    central do sistema.
    """
    __tablename__ = "alertas"

    id = Column(Integer, primary_key=True, index=True)
    sensor_id = Column(Integer, ForeignKey("sensores.id"), nullable=False, index=True)
    tipo = Column(Enum(TipoAlerta), nullable=False)
    mensagem = Column(String(255), nullable=False)
    ativo = Column(Boolean, default=True, nullable=False)
    criado_em = Column(DateTime, default=lambda: datetime.now(timezone.utc))
    resolvido_em = Column(DateTime, nullable=True)

    sensor = relationship("Sensor", back_populates="alertas")
