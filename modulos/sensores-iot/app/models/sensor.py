from datetime import datetime, timezone

from sqlalchemy import Column, Integer, String, DateTime, Float
from sqlalchemy.orm import relationship

from app.core.database import Base


class Sensor(Base):
    """
    Representa um dispositivo físico (ex: ESP32 + DHT22) que envia leituras.
    O status "offline" não é armazenado diretamente — é calculado a partir de
    ultima_leitura_em (ver services/sensor_service.py), para nunca ficar
    dessincronizado da realidade.
    """
    __tablename__ = "sensores"

    id = Column(Integer, primary_key=True, index=True)
    nome = Column(String(100), nullable=False)
    localizacao = Column(String(150), nullable=True)
    latitude = Column(Float, nullable=True)
    longitude = Column(Float, nullable=True)
    criado_em = Column(DateTime, default=lambda: datetime.now(timezone.utc))
    ultima_leitura_em = Column(DateTime, nullable=True)

    leituras = relationship("Leitura", back_populates="sensor", cascade="all, delete-orphan")
    alertas = relationship("Alerta", back_populates="sensor", cascade="all, delete-orphan")
