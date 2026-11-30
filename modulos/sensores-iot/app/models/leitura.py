from datetime import datetime, timezone

from sqlalchemy import Column, Integer, Float, DateTime, ForeignKey
from sqlalchemy.orm import relationship

from app.core.database import Base


class Leitura(Base):
    """
    Uma medição pontual enviada por um sensor. Sempre vinculada a um
    sensor existente (FK obrigatória) — não existe leitura órfã.
    """
    __tablename__ = "leituras"

    id = Column(Integer, primary_key=True, index=True)
    sensor_id = Column(Integer, ForeignKey("sensores.id"), nullable=False, index=True)
    temperatura = Column(Float, nullable=False)
    umidade = Column(Float, nullable=False)
    pressao = Column(Float, nullable=True)
    registrado_em = Column(DateTime, default=lambda: datetime.now(timezone.utc), index=True)

    sensor = relationship("Sensor", back_populates="leituras")
